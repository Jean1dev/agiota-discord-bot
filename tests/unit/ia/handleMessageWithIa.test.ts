const mockTextCompletion = jest.fn()

jest.mock('../../../src/ia/open-ai-api', () => ({
  textCompletion: (...args: unknown[]) => mockTextCompletion(...args),
}))

import { handleMessageWithIa } from '../../../src/ia/index'

function fakeMessage(content: string) {
  const send = jest.fn().mockResolvedValue(undefined)
  return { message: { content, channel: { send } } as never, send }
}

describe('handleMessageWithIa', () => {
  beforeEach(() => mockTextCompletion.mockReset())

  it('envia a mensagem ao LLM e responde no canal', async () => {
    mockTextCompletion.mockResolvedValue({ choices: [{ message: { content: '  oi, tudo bem?  ' } }] })
    const { message, send } = fakeMessage('olá bot')

    await handleMessageWithIa(message)

    expect(mockTextCompletion).toHaveBeenCalledWith([{ role: 'user', content: 'olá bot' }])
    expect(send).toHaveBeenCalledWith('oi, tudo bem?')
  })

  it('não envia nada quando o LLM devolve resposta vazia', async () => {
    mockTextCompletion.mockResolvedValue({ choices: [{ message: { content: '   ' } }] })
    const { message, send } = fakeMessage('olá')

    await handleMessageWithIa(message)

    expect(send).not.toHaveBeenCalled()
  })

  it('não envia nada quando não há choices', async () => {
    mockTextCompletion.mockResolvedValue({ choices: [] })
    const { message, send } = fakeMessage('olá')

    await handleMessageWithIa(message)

    expect(send).not.toHaveBeenCalled()
  })

  it('avisa no canal quando o LLM falha', async () => {
    mockTextCompletion.mockRejectedValue(new Error('LiteLLM fora'))
    const { message, send } = fakeMessage('olá')

    await handleMessageWithIa(message)

    expect(send).toHaveBeenCalledWith('Não consegui processar sua mensagem.')
  })

  it('não propaga erro se o aviso no canal também falhar', async () => {
    mockTextCompletion.mockRejectedValue(new Error('LiteLLM fora'))
    const { message, send } = fakeMessage('olá')
    send.mockRejectedValue(new Error('sem permissão'))

    await expect(handleMessageWithIa(message)).resolves.toBeUndefined()
  })
})
