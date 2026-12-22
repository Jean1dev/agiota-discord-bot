import axios from 'axios'
import { contextInstance } from '../../context'
import { enviarAlertaParaUsuario } from '../../telegram/handlers/PublicHandler'
import { sendEmail } from '../email/EmailService'
import { createLogger } from '../../shared/logger/Logger'
import {
    type CicloPayload,
    type EstatisticasHighYield,
    type GroupMessage,
    type RankingExchange,
    formatCiclo,
    formatOperacao,
    formatResumoDiario,
    formatTextoSimples,
    formatWhale,
    rotasRelevantes,
} from './CryptoGroupMessages'
import { RouteCooldown } from './RouteCooldown'

const log = createLogger('CryptoArbitrageService')

const URLS = {
    primary: 'https://crypto-svc-eur-0e4c4365b070.herokuapp.com',
    backup: 'https://crypto-svc-e108728a6a2f.herokuapp.com'
}

let currentUrl = URLS.primary
const GROUP_ID = -1002156828677

async function makeRequest(
    method: string,
    endpoint: string,
    data: any = null,
    options: Record<string, any> = {}
): Promise<any> {
    log.debug({ method, url: `${currentUrl}${endpoint}` }, 'HTTP request')

    const config: Record<string, any> = {
        method,
        url: `${currentUrl}${endpoint}`,
        timeout: options.timeout || 10000,
        ...options
    }

    if (data) {
        config.data = data
    }

    try {
        const response = await axios(config)
        return response
    } catch (error: any) {
        if (error.response?.status === 503 && currentUrl === URLS.primary) {
            log.warn('Erro 503 detectado, trocando para URL reserva')
            currentUrl = URLS.backup
            return makeRequest(method, endpoint, data, options)
        }
        throw error
    }
}

function forceFutureArbitrage(): void {
    setTimeout(async () => {
        try {
            const response = await makeRequest('POST', '/v1/arbitrage/future')
            log.debug({ data: response.data }, 'Future arbitrage response')
        } catch (error) {
            log.error({ err: error }, 'Erro no future arbitrage')
        }
    }, 7000)
}

export async function futureCrossingCounts(data: any = null): Promise<any> {
    const response = await makeRequest('POST', '/v1/arbitrage/future/crossing-counts', data)
    return response
}

let pendingArbitrageCount = 0
let arbitrageIntervalId: ReturnType<typeof setInterval> | null = null
let lastArbitrageCallback: ((msg: string) => void) | null = null
let lastArbitrageThreshold = 0
let finalCallback: ((msg: string) => void) | null = null

function finishArbitrageQueue(): void {
    if (arbitrageIntervalId !== null) {
        clearInterval(arbitrageIntervalId)
        arbitrageIntervalId = null
    }
    if (lastArbitrageCallback && finalCallback) {
        finalCallback(`Arbitragem concluida ultimo treshhold ${lastArbitrageThreshold}`)
        lastArbitrageCallback = null
    }
    futureCrossingCounts().catch(error => {
        log.error({ err: error }, 'Erro ao executar crossing-counts apos arbitragem concluida')
    })
    enviarResumoDoDia({ incluirRanking: false }).catch(err => {
        log.error({ err }, 'Erro ao enviar resumo após arbitragem')
    })
}

async function executeSingleArbitrage(): Promise<void> {
    try {
        const response = await makeRequest('POST', '/v1/arbitrage')
        const threshold = response.data?.threshold
        lastArbitrageThreshold = threshold ?? lastArbitrageThreshold
        if (threshold && lastArbitrageCallback) {
            lastArbitrageCallback(`Arbitrage executed successfully. Threshold: ${threshold}`)
        }
        forceFutureArbitrage()
    } catch (error: any) {
        log.error({ err: error }, 'Error during arbitrage execution')
    }
}

async function runArbitrageTick(): Promise<void> {
    if (pendingArbitrageCount <= 0) {
        finishArbitrageQueue()
        return
    }

    log.info({ pendingArbitrageCount }, 'Executando arbitragem')
    await executeSingleArbitrage()
    pendingArbitrageCount--

    if (pendingArbitrageCount <= 0) {
        finishArbitrageQueue()
    }
}

export function forceArbitrage(
    quantities: number,
    callback: (msg: string) => void,
    finalCallbackFn: (msg: string) => void = () => {}
): void {
    if (quantities <= 0) return

    pendingArbitrageCount += quantities
    lastArbitrageCallback = callback
    finalCallback = finalCallbackFn

    if (arbitrageIntervalId === null) {
        runArbitrageTick()
        arbitrageIntervalId = setInterval(runArbitrageTick, 28000)
    }
}

export async function getHighYieldStatistics(): Promise<EstatisticasHighYield | null> {
    try {
        const response = await makeRequest('GET', '/v1/statistics/high-yield-report')
        const data = response.data
        if (!data || !data.crypto_stats || !data.top_3_exchanges) {
            log.warn({ data }, 'high-yield-report: dados inválidos ou nulos, ignorando')
            return null
        }
        return data
    } catch (error: any) {
        log.error({ err: error }, 'Erro ao buscar high yield statistics')
        return null
    }
}

export async function getMediaSpread(): Promise<number | null> {
    try {
        const response = await makeRequest('GET', '/v1/statistics/avarage-spread')
        const media = response.data?.average_spread
        return typeof media === 'number' ? media : null
    } catch (error: any) {
        log.error({ err: error }, 'Erro ao buscar media spread')
        return null
    }
}

export async function getRankingExchanges(): Promise<RankingExchange[] | null> {
    try {
        const response = await makeRequest('GET', '/v1/statistics/ranking')
        return Array.isArray(response.data) ? response.data : null
    } catch (error: any) {
        log.error({ err: error }, 'Erro ao buscar ranking exchanges')
        return null
    }
}

export async function gerarRankingExchanges(): Promise<void> {
    try {
        await makeRequest('POST', '/v1/statistics/top3')
        log.info('Ranking gerado com sucesso')
    } catch (error: any) {
        log.error({ err: error }, 'Erro ao gerar ranking exchanges')
    }
}

/** Busca estatísticas, média e (opcionalmente) ranking e envia um único resumo ao grupo. */
export async function enviarResumoDoDia(opts: { incluirRanking: boolean }): Promise<void> {
    const [stats, mediaSpread, ranking] = await Promise.all([
        getHighYieldStatistics(),
        getMediaSpread(),
        opts.incluirRanking ? getRankingExchanges() : Promise.resolve(null),
    ])
    const message = formatResumoDiario({ stats, mediaSpread, ranking })
    if (!message) {
        log.warn('Resumo do dia sem dados, nada enviado')
        return
    }
    enviarMensagemAvisoCrypto(message)
}

async function consultar(id: string): Promise<void> {
    try {
        const response = await makeRequest('GET', `/v1/arbitrage/${id}`, null, { timeout: 2000 })
        enviarMensagemAvisoCrypto(formatOperacao(response.data))
    } catch (error: any) {
        if (error.code === 'ECONNABORTED') {
            log.warn({ id }, 'A requisição foi abortada por exceder o tempo limite')
        } else {
            log.error({ err: error, id }, 'Erro ao consultar arbitragem')
        }
    }
}

function enviarMensagemDiscord(message: string): void {
    const ctx = contextInstance()
    if (!ctx) {
        log.warn('Context Discord ainda não inicializado, mensagem ignorada')
        return
    }
    ctx.emitEvent('enviar-mensagem-discord', { message })
}

function enviarMensagemTelegram(message: string): void {
    const ctx = contextInstance()
    if (!ctx) {
        log.warn('Context Telegram ainda não inicializado, mensagem ignorada')
        return
    }
    ctx.emitEvent('enviar-mensagem-telegram', { message, chatId: GROUP_ID })
}

export function enviarMensagemAvisoCrypto(message: GroupMessage | null): void {
    if (!message) return
    enviarMensagemDiscord(message.discordMd)
    enviarMensagemTelegram(message.telegramHtml)
}

// Um ciclo do crypto-core chega a cada ~19s; o cooldown impede a mesma rota de repetir.
const cooldownRotas = new RouteCooldown()
// Enquanto o crypto-core publica OPORTUNIDADES_CICLO, o NOVA_ARBITRAGEM do mesmo ciclo é redundante.
const JANELA_CICLO_MS = 10 * 60 * 1000
let ultimoCicloRecebidoEm = 0

export function processarCiclo(payload: CicloPayload | null | undefined, now = Date.now()): GroupMessage | null {
    ultimoCicloRecebidoEm = now
    const novas = cooldownRotas.filtrar(rotasRelevantes(payload?.oportunidades), now)
    const message = formatCiclo(novas, payload?.criado_em)
    if (!message) return null
    cooldownRotas.registrar(novas.slice(0, 3), now)
    return message
}

function parseConteudo(message: any, routingKey: string): any {
    try {
        return JSON.parse(message.content.toString())
    } catch (err) {
        log.error({ err, routingKey }, 'Mensagem AMQP com JSON inválido, ignorada')
        return null
    }
}

export function processAMQPMessage(message: any, routingKey: string): void {
    const jsonContent = parseConteudo(message, routingKey)
    if (!jsonContent) return

    switch (routingKey) {
        case 'OPORTUNIDADES_CICLO':
            enviarMensagemAvisoCrypto(processarCiclo(jsonContent))
            break
        case 'NOVA_ARBITRAGEM':
            if (Date.now() - ultimoCicloRecebidoEm < JANELA_CICLO_MS) break
            consultar(jsonContent?.id)
            break
        case 'WHALE_ALERT':
            enviarMensagemAvisoCrypto(formatWhale(jsonContent?.alert))
            break
        case 'SIMPLE_MESSAGE':
            enviarMensagemAvisoCrypto(formatTextoSimples(jsonContent?.message))
            break
        case 'ALERT_TELEGRAM_PRIVATE_USER':
            enviarAlertaParaUsuario(jsonContent?.content)
            break
        case 'ALERT_EMAIL_PRIVATE_USER': {
            const { email, message: emailMessage } = jsonContent?.content ?? {}
            sendEmail({
                to: email,
                subject: 'Alerta de arbitragem',
                message: emailMessage
            })
            break
        }
        case 'ALERT_SMS_PRIVATE_USER':
            log.info({ content: jsonContent?.content }, 'ALERT_SMS_PRIVATE_USER recebido')
            break
    }
}

export function rotinaDiariaCrypto(): void {
    gerarRankingExchanges()
    // O ranking é gerado de forma assíncrona no crypto-core; espera antes de ler.
    setTimeout(() => {
        enviarResumoDoDia({ incluirRanking: true }).catch(err => {
            log.error({ err }, 'Erro ao enviar resumo do dia')
        })
    }, 15000)
}
