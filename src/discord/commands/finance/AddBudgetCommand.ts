import { z } from 'zod'
import { addMoneyToDailyBudget } from '../../../services/finance/DailyBudgetService'
import { createIncome } from '../../../services/finance/OrganizzeService'
import { createLogger } from '../../../shared/logger/Logger'
import captureException from '../../../observability/Sentry'
import { BaseCommand, DiscordMessage } from '../BaseCommand'

const log = createLogger('AddBudgetCommand')

const schema = z.tuple([
  z.string()
    .regex(/^\d+(\.\d{1,2})?$/, 'Valor inválido — use números (ex: 50 ou 12.50)')
    .transform(Number),
]).rest(z.string())

/**
 * $budget <valor>
 * Adiciona um valor ao orçamento diário.
 */
export class AddBudgetCommand extends BaseCommand<typeof schema> {
  readonly name = 'budget'
  readonly description = 'Adiciona um valor no orçamento diário :: $budget <valor>'
  protected readonly schema = schema

  protected async handle(message: DiscordMessage, [value]: z.infer<typeof schema>): Promise<void> {
    const balance = addMoneyToDailyBudget(value)
    if (balance === undefined) {
      await message.reply('Valor inválido.')
      return
    }
    let organizzeNote = ''
    try {
      await createIncome(value)
    } catch (err) {
      captureException(err)
      log.error({ err, value }, 'Falha ao registrar receita no Organizze')
      organizzeNote = '\n⚠️ Não foi possível registrar a receita no Organizze.'
    }
    await message.reply(`Novo saldo: R$${balance.toFixed(2)}${organizzeNote}`)
  }

  protected getUsage() { return '`$budget <valor>`' }
}
