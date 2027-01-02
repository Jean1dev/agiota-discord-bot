import type { Message } from 'discord.js'
import { textCompletion } from './open-ai-api'
import { createLogger } from '../shared/logger/Logger'

const log = createLogger('IA')

/**
 * Responde, com o LLM padrão via LiteLLM, as mensagens sem prefixo de
 * comando enquanto o modo IA estiver ligado.
 */
export async function handleMessageWithIa(message: Pick<Message, 'content' | 'channel'>): Promise<void> {
  const channel = message.channel as { send: (text: string) => Promise<unknown> }
  try {
    const response = await textCompletion([{ role: 'user', content: message.content }])
    const reply = response.choices[0]?.message.content?.trim()
    if (!reply) {
      log.warn('LLM devolveu resposta vazia')
      return
    }
    await channel.send(reply)
  } catch (err) {
    log.error({ err }, 'Falha ao responder mensagem com IA')
    await channel.send('Não consegui processar sua mensagem.').catch(sendErr => log.warn({ err: sendErr }, 'Falha ao avisar erro no canal'))
  }
}
