import { z } from 'zod'
import { BaseCommand, DiscordMessage } from '../BaseCommand'
import { createLogger } from '../../../shared/logger/Logger'
import captureException from '../../../observability/Sentry'
import { MinhasFinancasError, SyncResult } from '../../../services/finance/MinhasFinancasClient'
import { MissingOrganizzeCredentialsError } from '../../../services/finance/OrganizzeOfficialClient'
import { syncCurrentMonth, SyncError, SyncSummary } from '../../../services/finance/OrganizzeSyncService'

const log = createLogger('SyncCommand')
const schema = z.tuple([]).rest(z.string())

const countLine = (label: string, r: SyncResult) =>
  `${label}: ${r.created} criadas, ${r.updated} atualizadas, ${r.unchanged} sem mudança`

/** Só contagens: o canal pode ter outras pessoas, então nada de valores ou descrições. */
function formatSummary({ year, month, categoriesCreated, income, expense, skipped }: SyncSummary): string {
  return [
    `Sincronização de ${String(month).padStart(2, '0')}/${year} concluída.`,
    `- Categorias: ${categoriesCreated.length} criadas`,
    `- ${countLine('Receitas', income)}`,
    `- ${countLine('Despesas', expense)}`,
    ...(skipped > 0 ? [`- Ignorados: ${skipped} (transferências, pagamentos de fatura ou valor zero)`] : []),
  ].join('\n')
}

/**
 * $sync
 * Leva as categorias que faltam e os lançamentos do mês do Organizze para o minhas-finanças.
 */
export class SyncCommand extends BaseCommand<typeof schema> {
  readonly name = 'sync'
  readonly description = 'Leva categorias, receitas e despesas do mês do Organizze para o minhas-finanças'
  protected readonly schema = schema

  protected async handle(message: DiscordMessage): Promise<void> {
    await message.reply('Sincronizando o Organizze com o minhas-finanças...')

    let summary: SyncSummary
    try {
      summary = await syncCurrentMonth()
    } catch (err) {
      if (!(err instanceof SyncError)) throw err
      const { step, reason } = err
      // Não passa o erro original: captureException registraria a requisição com as credenciais.
      captureException(err)
      log.error({ err: reason, step }, 'Falha na sincronização')
      const known = reason instanceof MinhasFinancasError || reason instanceof MissingOrganizzeCredentialsError
      await message.reply(
        `A sincronização parou na etapa "${step}": ${known ? reason.message : 'erro inesperado, detalhes nos logs'}.\n` +
          'Pode rodar de novo sem risco de duplicar.',
      )
      return
    }
    await message.reply(formatSummary(summary))
  }

  protected getUsage() { return '`$sync`' }
}
