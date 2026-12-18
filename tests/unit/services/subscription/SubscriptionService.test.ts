const mockAxiosRequest = jest.fn()
jest.mock('axios', () => ({
  __esModule: true,
  default: { request: (...args: unknown[]) => mockAxiosRequest(...args), post: jest.fn() },
}))

jest.mock('../../../../src/config', () => ({ __esModule: true, default: {} }))

const mockGetKeycloakToken = jest.fn()
jest.mock('../../../../src/services/auth/KeycloakService', () => ({
  getKeycloakToken: (...args: unknown[]) => mockGetKeycloakToken(...args),
}))

const mockSendEmail = jest.fn()
jest.mock('../../../../src/services/email/EmailService', () => ({
  sendEmail: (...args: unknown[]) => mockSendEmail(...args),
}))

const mockCaptureException = jest.fn()
jest.mock('../../../../src/observability/Sentry', () => ({
  __esModule: true,
  default: (...args: unknown[]) => mockCaptureException(...args),
}))

jest.mock('../../../../src/services/b3/CryptoArbitrageService', () => ({ forceArbitrage: jest.fn() }))

jest.mock('../../../../src/discord/DiscordConstants', () => ({ LIXO_CHANNEL: 'lixo' }))

jest.mock('../../../../src/shared/logger/Logger', () => ({
  createLogger: () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }),
}))

const mockChannelSend = jest.fn()
jest.mock('../../../../src/context', () => ({
  contextInstance: () => ({
    client: {
      channels: {
        cache: { find: (fn: (ch: any) => boolean) => [{ name: 'lixo', send: mockChannelSend }].find(fn) },
      },
    },
  }),
}))

import {
  shouldRenewPlan,
  findLatestPlanByEmail,
  renewSubscriptionByEvent,
} from '../../../../src/services/subscription/SubscriptionService'

const daysFrom = (base: Date, days: number): string => {
  const d = new Date(base)
  d.setDate(d.getDate() + days)
  return d.toISOString()
}

describe('shouldRenewPlan', () => {
  const today = new Date('2026-12-18T13:40:00')

  it.each([
    ['expirou há 10 dias', -10, true],
    ['expirou ontem', -1, true],
    ['vence hoje', 0, true],
    ['vence em 3 dias', 3, true],
    ['vence em 4 dias', 4, false],
    ['vence em 5 dias', 5, false],
  ])('%s → %s', (_label, offset, expected) => {
    expect(shouldRenewPlan(daysFrom(today, offset as number), today)).toBe(expected)
  })

  it('renova quando a data é inválida', () => {
    expect(shouldRenewPlan('invalid', today)).toBe(true)
  })
})

describe('findLatestPlanByEmail', () => {
  it('retorna o plano com maior vigenteAte para o email, ignorando caixa', () => {
    const plans = [
      { email: 'a@x.com', vigenteAte: '2026-10-01' },
      { email: 'A@X.com', vigenteAte: '2026-12-01' },
      { email: 'b@x.com', vigenteAte: '2027-01-01' },
    ]
    expect(findLatestPlanByEmail(plans, 'a@x.com')).toEqual(plans[1])
  })

  it('retorna null quando não há plano', () => {
    expect(findLatestPlanByEmail([{ email: 'b@x.com', vigenteAte: '2026-12-01' }], 'a@x.com')).toBeNull()
  })
})

describe('renewSubscriptionByEvent', () => {
  const event = { name: 'Cliente', email: 'cliente@x.com', product: 'Arbitragem', recurrenceNumber: 4 }

  beforeEach(() => {
    jest.clearAllMocks()
    jest.useFakeTimers()
    mockGetKeycloakToken.mockResolvedValue('token')
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  const mockPlans = (plans: any[]) => {
    mockAxiosRequest.mockImplementation(async (config: any) => {
      if (config.method === 'get') return { data: plans }
      return { status: 201 }
    })
  }

  const createCalls = () => mockAxiosRequest.mock.calls.filter(([c]) => c.method === 'post')

  it('cria novo plano quando o plano expirou', async () => {
    mockPlans([{ email: 'cliente@x.com', vigenteAte: daysFrom(new Date(), -2) }])

    await renewSubscriptionByEvent(event)

    expect(createCalls()).toHaveLength(1)
    expect(createCalls()[0][0].data).toEqual({ email: 'cliente@x.com', periodoPlano: 'MENSAL' })
    expect(mockChannelSend).toHaveBeenCalledWith(expect.stringContaining('🔁 Assinatura renovada (recorrência 4)'))
    jest.runAllTimers()
    expect(mockSendEmail).toHaveBeenCalledTimes(1) // só confirmação, sem boas-vindas
  })

  it('cria novo plano quando vence em até 3 dias', async () => {
    mockPlans([{ email: 'cliente@x.com', vigenteAte: daysFrom(new Date(), 2) }])

    await renewSubscriptionByEvent(event)

    expect(createCalls()).toHaveLength(1)
  })

  it('não renova quando o plano ainda está vigente além da janela', async () => {
    mockPlans([{ email: 'cliente@x.com', vigenteAte: daysFrom(new Date(), 20) }])

    await renewSubscriptionByEvent(event)

    expect(createCalls()).toHaveLength(0)
    expect(mockChannelSend).toHaveBeenCalledWith(expect.stringContaining('plano ainda vigente'))
  })

  it('não cria plano e avisa quando não há plano para o email', async () => {
    mockPlans([{ email: 'outro@x.com', vigenteAte: daysFrom(new Date(), -2) }])

    await renewSubscriptionByEvent(event)

    expect(createCalls()).toHaveLength(0)
    expect(mockChannelSend).toHaveBeenCalledWith(expect.stringContaining('nenhum plano foi encontrado'))
  })

  it('captura erro e avisa no canal', async () => {
    mockGetKeycloakToken.mockRejectedValue(new Error('keycloak fora'))

    await renewSubscriptionByEvent(event)

    expect(mockCaptureException).toHaveBeenCalled()
    expect(mockChannelSend).toHaveBeenCalledWith(expect.stringContaining('keycloak fora'))
  })
})
