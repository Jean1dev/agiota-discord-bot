import axios from 'axios'
import appConfig from '../../config'
import { contextInstance } from '../../context'
import { getKeycloakToken } from '../auth/KeycloakService'
import { sendEmail } from '../email/EmailService'
import captureException from '../../observability/Sentry'
import { LIXO_CHANNEL } from '../../discord/DiscordConstants'
import { forceArbitrage } from '../b3/CryptoArbitrageService'
import { createLogger } from '../../shared/logger/Logger'

const log = createLogger('SubscriptionService')

async function migrateCollections(token: string): Promise<{ message: string; total: number }> {
    const config = {
        method: 'post',
        url: 'https://o-auth-managment-server-6d5834301f7a.herokuapp.com/migration/user-confirmations',
        headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${token}`
        }
    }

    const { data } = await axios.request(config)
    return {
        message: data.message,
        total: data.migratedDocuments
    }
}

async function createSubscriptionPlan(email: string, token: string): Promise<any> {
    const config = {
        method: 'post',
        url: 'https://o-auth-managment-server-6d5834301f7a.herokuapp.com/plano',
        headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${token}`
        },
        data: {
            email,
            periodoPlano: 'MENSAL'
        }
    }

    return axios.request(config)
}

export function notifySms(fone: string): Promise<any> {
    const body = {
        desc: 'Assinatura ativa no software de arbitragem',
        recipients: [fone],
    }

    return axios.post(`${appConfig.COMMUNICATION_SERVER_URL}/notificacao/sms`, body)
}

export function notifySuccessWithEmail(email: string): void {
    sendEmail({
        subject: 'Assinatura ativa',
        message: `Ola! este email confirma que sua assinatura esta ativa, se tiver alguma duvida pode entrar em contato comigo
        *Informações*
                    • [Documentação](https://docs.arbitragem-crypto.cloud/introduction)
                    • [Site](https://market.arbitragem-crypto.cloud/)
                    • [Plataforma](https://arbitragem-crypto.cloud/)
                    • [Comunidade](https://comunidade.arbitragem-crypto.cloud/)
        `,
        to: email
    })
}

export function sendEmailBoasVindas(email: string): void {
    sendEmail({
        subject: 'Acesso software de arbitragem',
        message: `Fala mestre tudo bem, liberei o acesso ao software de arbitragem, estamos liberando novas features

                    Se tiver alguma opinião/comentário pode me acionar, o link do nosso grupo do WhatsApp https://chat.whatsapp.com/Fyd8t4sXknGHgxlPaaYzKB o grupo do Telegram tem o link na plataforma


                    Abraço e bons investimentos `,
        to: email
    })
}

export async function createSubscription(
    email: string,
    fone: string | null,
    options: { sendWelcome?: boolean } = {}
): Promise<{ success: boolean; status: number }> {
    const { sendWelcome = true } = options
    try {
        const token = await getKeycloakToken()
        const response = await createSubscriptionPlan(email, token)

        notifySuccessWithEmail(email)

        if (fone) {
            await notifySms(fone)
        }

        if (sendWelcome) {
            setTimeout(() => {
                sendEmailBoasVindas(email)
            }, 1000 * 60 * 15)
        }

        return { success: true, status: response.status }
    } catch (error: any) {
        if (error.isAxiosError) {
            throw new Error(error.response.data.message)
        }
        captureException(error)
        throw error
    }
}

async function fetchPlans(token: string): Promise<any[]> {
    const config = {
        method: 'get',
        url: 'https://o-auth-managment-server-6d5834301f7a.herokuapp.com/plano',
        headers: {
            'Authorization': `Bearer ${token}`
        }
    }

    const response = await axios.request(config)
    return Array.isArray(response.data) ? response.data : []
}

export async function getActiveSubscriptions(): Promise<{
    totalActive: number
    expiringSoon: Array<{ email: string; expiresAt: string; expiresIn: string }>
}> {
    try {
        const token = await getKeycloakToken()
        const plans = await fetchPlans(token)

        const today = new Date()
        const sixDaysFromNow = new Date()
        sixDaysFromNow.setDate(today.getDate() + 6)

        const activePlans = plans.filter((plan: any) => {
            const vigenciaAte = new Date(plan.vigenteAte)
            return vigenciaAte >= today
        })

        const expiringSoon = activePlans.filter((plan: any) => {
            const vigenciaAte = new Date(plan.vigenteAte)
            return vigenciaAte <= sixDaysFromNow
        })

        return {
            totalActive: activePlans.length,
            expiringSoon: expiringSoon.map((plan: any) => {
                const expiresAt = new Date(plan.vigenteAte)
                const diffTime = expiresAt.getTime() - today.getTime()
                const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24))
                return {
                    email: plan.email.split('@')[0],
                    expiresAt: plan.vigenteAte,
                    expiresIn: `Vence em ${diffDays} dias`
                }
            })
        }
    } catch (error: any) {
        if (error.isAxiosError) {
            throw new Error(error.response.data.message)
        }
        captureException(error)
        throw error
    }
}

/**
 * Primeiro acesso ao clube. O plano normalmente já foi criado na primeira cobrança
 * (ver renewSubscriptionByEvent), então só cria se não houver um plano vigente.
 */
export async function addSubcriptionByEvent(event: any): Promise<void> {
    const { name, email, product, status } = event || {}

    try {
        const token = await getKeycloakToken()
        const latestPlan = findLatestPlanByEmail(await fetchPlans(token), email)

        if (latestPlan && !shouldRenewPlan(latestPlan.vigenteAte)) {
            log.info({ email, vigenteAte: latestPlan.vigenteAte }, 'Primeiro acesso com plano já vigente, criação não necessária')
            sendToLixoChannel(`ℹ️ Primeiro acesso de ${name} (${email}) a ${product}; plano já vigente até ${formatDate(latestPlan.vigenteAte)}`)
        } else {
            await createSubscription(email, null)
            sendToLixoChannel(`Novo plano de assinatura: ${product} - ${status} - ${name} - ${email}`)
        }

        forceArbitrage(155, (message: string) => {
            log.info({ message }, 'Arbitragem forçada após nova assinatura')
        })
        sendToLixoChannel('Iniciando arbitragem após nova assinatura')
    } catch (error: any) {
        log.error({ err: error, email }, 'Erro ao criar assinatura no primeiro acesso')
        captureException(error)
        sendToLixoChannel(`❌ Erro ao criar assinatura de ${email}: ${error?.message ?? error}`)
    }
}

export const RENEWAL_WINDOW_DAYS = 3

export function findLatestPlanByEmail(plans: any[], email: string): any | null {
    const target = (email || '').trim().toLowerCase()
    const matching = plans.filter(
        (plan: any) => typeof plan?.email === 'string' && plan.email.trim().toLowerCase() === target,
    )
    if (matching.length === 0) return null

    return matching.reduce((latest: any, plan: any) =>
        new Date(plan.vigenteAte).getTime() > new Date(latest.vigenteAte).getTime() ? plan : latest,
    )
}

/**
 * Renova se o plano já expirou (hoje ou antes) ou vence nos próximos `windowDays` dias.
 */
export function shouldRenewPlan(
    vigenteAte: string | Date,
    today: Date = new Date(),
    windowDays: number = RENEWAL_WINDOW_DAYS,
): boolean {
    const expiresAt = new Date(vigenteAte)
    if (Number.isNaN(expiresAt.getTime())) return true

    const limit = new Date(today)
    limit.setDate(limit.getDate() + windowDays)
    limit.setHours(23, 59, 59, 999)

    return expiresAt.getTime() <= limit.getTime()
}

function sendToLixoChannel(message: string): void {
    const channel: any = contextInstance().client.channels.cache.find(
        (ch: any) => ch.name === LIXO_CHANNEL,
    )
    if (channel) channel.send(message)
}

function formatDate(value: string | Date): string {
    const date = new Date(value)
    return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleDateString('pt-BR')
}

/**
 * Cobrança paga na Hotmart. A recorrência 1 é uma assinatura nova (ou refeita após
 * cancelamento) e ativa o plano mesmo que o email ainda não tenha nenhum.
 */
export async function renewSubscriptionByEvent(event: any): Promise<void> {
    const { name, email, product, recurrenceNumber } = event || {}
    const recorrencia = recurrenceNumber ?? '-'
    const isFirstCharge = Number(recurrenceNumber) === 1

    try {
        if (!email || email === '-') {
            sendToLixoChannel(`⚠️ Recorrência ${recorrencia} de ${product} paga, mas o evento veio sem email — verificar manualmente`)
            return
        }

        const token = await getKeycloakToken()
        const plans = await fetchPlans(token)
        const latestPlan = findLatestPlanByEmail(plans, email)

        if (!latestPlan && isFirstCharge) {
            await createSubscription(email, null)
            log.info({ email, recurrenceNumber }, 'Assinatura ativada na primeira cobrança')
            sendToLixoChannel(`✅ Assinatura ativada na primeira cobrança de ${product} para ${name} (${email})`)
            return
        }

        if (!latestPlan) {
            log.warn({ email, recurrenceNumber }, 'Recorrência paga sem plano encontrado')
            sendToLixoChannel(`⚠️ Recorrência ${recorrencia} de ${product} paga por ${name} (${email}), mas nenhum plano foi encontrado — verificar manualmente`)
            return
        }

        if (!shouldRenewPlan(latestPlan.vigenteAte)) {
            log.info({ email, vigenteAte: latestPlan.vigenteAte }, 'Recorrência paga com plano ainda vigente, renovação não necessária')
            sendToLixoChannel(`ℹ️ Recorrência ${recorrencia} de ${product} paga por ${name} (${email}); plano ainda vigente até ${formatDate(latestPlan.vigenteAte)}, nada a fazer`)
            return
        }

        await createSubscription(email, null, { sendWelcome: false })
        log.info({ email, recurrenceNumber, vigenteAte: latestPlan.vigenteAte }, 'Assinatura renovada por recorrência')
        sendToLixoChannel(`🔁 Assinatura renovada (recorrência ${recorrencia}) de ${product} para ${name} (${email}); plano anterior vencia em ${formatDate(latestPlan.vigenteAte)}`)
    } catch (error: any) {
        log.error({ err: error, email, recurrenceNumber }, 'Erro ao renovar assinatura por recorrência')
        captureException(error)
        sendToLixoChannel(`❌ Erro ao renovar assinatura (recorrência ${recorrencia}) de ${email}: ${error?.message ?? error}`)
    }
}

function getCancellationEmailTemplate(name: string): string {
    return `
    Olá ${name}, tudo bem?

    Notamos que você cancelou sua assinatura recentemente. Estamos constantemente trabalhando para oferecer o melhor produto do mercado e sua opinião é muito importante para nós.

    Se puder, gostaríamos de saber o que motivou essa decisão e como podemos melhorar. Fique à vontade para responder a este e-mail, caso queira compartilhar sua experiência.

    Agradecemos desde já pelo seu tempo!

    Atenciosamente,

    Equipe Arbitragem Crypto
    `
}

async function cancelSubscription(email: string): Promise<void> {
    const token = await getKeycloakToken()
    const config = {
        method: 'post',
        url: `https://o-auth-managment-server-6d5834301f7a.herokuapp.com/plano/reembolso?email=${encodeURIComponent(email)}`,
        headers: {
            'Authorization': `Bearer ${token}`
        }
    }

    await axios.request(config)
    log.info({ email }, 'Assinatura cancelada com sucesso')
}

function sendCancellationEmail(name: string, email: string): void {
    const message = getCancellationEmailTemplate(name)
    sendEmail({ subject: 'Assinatura cancelada', message, to: email })
}

function notifyDiscordCancellation(name: string, email: string): void {
    const channel: any = contextInstance().client.channels.cache.find(
        (ch: any) => ch.name === LIXO_CHANNEL,
    )
    if (channel) {
        channel.send(`🚫 Protesto registrado e assinatura cancelada para: ${name} (${email})`)
    }
}

export async function addProtestByEvent(event: any): Promise<void> {
    const { name, email } = event

    try {
        sendCancellationEmail(name, email)
        await cancelSubscription(email)
        notifyDiscordCancellation(name, email)
    } catch (error: any) {
        log.error({ err: error, email }, 'Erro ao cancelar assinatura')
        captureException(error)
    }
}

export async function expireOverduePlans(): Promise<void> {
    const token = await getKeycloakToken()
    const config = {
        method: 'post',
        url: 'https://o-auth-managment-server-6d5834301f7a.herokuapp.com/plano/expirar-planos-vencidos',
        headers: {
            'Authorization': `Bearer ${token}`
        }
    }

    await axios.request(config)
    log.info('Planos vencidos expirados com sucesso')
}

export { migrateCollections }
