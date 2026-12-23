const mockEmitEvent = jest.fn()
jest.mock('../../../../src/context', () => ({ contextInstance: () => ({ emitEvent: mockEmitEvent }) }))
jest.mock('../../../../src/telegram/handlers/PublicHandler', () => ({ enviarAlertaParaUsuario: jest.fn() }))
jest.mock('../../../../src/services/email/EmailService', () => ({ sendEmail: jest.fn() }))
jest.mock('../../../../src/shared/logger/Logger', () => ({
  createLogger: () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }),
}))
jest.mock('axios', () => jest.fn())

import axios from 'axios'
import { processAMQPMessage } from '../../../../src/services/b3/CryptoArbitrageService'

const amqpMsg = (body: unknown) => ({ content: Buffer.from(typeof body === 'string' ? body : JSON.stringify(body)) })

const ciclo = {
  criado_em: '2026-12-20T17:32:00Z',
  total: 2,
  oportunidades: [
    { ticker: 'SOL', compra: 'Binance', venda: 'OKX', spread_liquido: 1.1, executavel: true },
    { ticker: 'XRP', compra: 'Bybit', venda: 'Gate', spread_liquido: 0.8, executavel: false },
  ],
}

describe('processAMQPMessage (grupo público)', () => {
  beforeEach(() => jest.clearAllMocks())

  it('envia o ciclo uma vez ao Telegram e ao Discord e ignora a repetição', () => {
    processAMQPMessage(amqpMsg(ciclo), 'OPORTUNIDADES_CICLO')
    const telegram = mockEmitEvent.mock.calls.filter(c => c[0] === 'enviar-mensagem-telegram')
    const discord = mockEmitEvent.mock.calls.filter(c => c[0] === 'enviar-mensagem-discord')
    expect(telegram).toHaveLength(1)
    expect(discord).toHaveLength(1)
    expect(telegram[0][1].message).toContain('<b>SOL</b> Binance → OKX')
    expect(telegram[0][1].message).not.toContain('XRP')

    mockEmitEvent.mockClear()
    processAMQPMessage(amqpMsg(ciclo), 'OPORTUNIDADES_CICLO')
    expect(mockEmitEvent).not.toHaveBeenCalled()
  })

  it('não consulta a API para routing keys desconhecidas, como o antigo NOVA_ARBITRAGEM', () => {
    processAMQPMessage(amqpMsg({ id: 'abc' }), 'NOVA_ARBITRAGEM')
    expect(axios).not.toHaveBeenCalled()
    expect(mockEmitEvent).not.toHaveBeenCalled()
  })

  it('não quebra com JSON inválido', () => {
    expect(() => processAMQPMessage(amqpMsg('{nao json'), 'SIMPLE_MESSAGE')).not.toThrow()
    expect(mockEmitEvent).not.toHaveBeenCalled()
  })

  it('escapa o SIMPLE_MESSAGE antes de mandar em HTML', () => {
    processAMQPMessage(amqpMsg({ message: 'a < b' }), 'SIMPLE_MESSAGE')
    const telegram = mockEmitEvent.mock.calls.find(c => c[0] === 'enviar-mensagem-telegram')!
    expect(telegram[1].message).toBe('a &lt; b')
  })
})
