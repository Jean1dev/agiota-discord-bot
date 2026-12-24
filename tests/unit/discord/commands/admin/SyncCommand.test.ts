import { SyncCommand } from '../../../../../src/discord/commands/admin/SyncCommand'
import { AdminGuard } from '../../../../../src/discord/guards/AdminGuard'
import { ConfigAuthorizationService } from '../../../../../src/discord/guards/AuthorizationService'
import { globalRateLimiter } from '../../../../../src/discord/guards/RateLimitGuard'
import { MinhasFinancasError } from '../../../../../src/services/finance/MinhasFinancasClient'
import { syncCurrentMonth, SyncError } from '../../../../../src/services/finance/OrganizzeSyncService'

jest.mock('../../../../../src/config/env', () => ({ env: {} }))
jest.mock('../../../../../src/observability/Sentry', () => ({ __esModule: true, default: jest.fn() }))
jest.mock('../../../../../src/shared/logger/Logger', () => ({
  createLogger: () => ({ error: jest.fn(), info: jest.fn(), warn: jest.fn(), debug: jest.fn() }),
}))
jest.mock('../../../../../src/services/finance/OrganizzeSyncService', () => ({
  ...jest.requireActual('../../../../../src/services/finance/OrganizzeSyncService'),
  syncCurrentMonth: jest.fn(),
}))

const sync = syncCurrentMonth as jest.Mock

async function run(userId: string): Promise<string[]> {
  const replies: string[] = []
  const command = new AdminGuard(new ConfigAuthorizationService('admin')).protect(new SyncCommand())
  await command.asNoArgsHandler()({
    author: { id: userId, username: 'x', send: async () => undefined },
    channel: { send: async () => undefined },
    reply: async (text: string) => { replies.push(text) },
  })
  return replies
}

describe('SyncCommand', () => {
  beforeEach(() => {
    sync.mockReset()
    jest.spyOn(globalRateLimiter, 'check').mockReturnValue({ allowed: true, retryAfterMs: 0 })
  })

  it('nega quem não é admin sem sincronizar nada', async () => {
    expect(await run('outra-pessoa')).toEqual(['Você não tem permissão para executar esse comando.'])
    expect(sync).not.toHaveBeenCalled()
  })

  it('responde só com contagens', async () => {
    sync.mockResolvedValue({
      year: 2026, month: 12, categoriesCreated: ['Mecanica'], skipped: 0,
      income: { created: 2, updated: 0, unchanged: 1 },
      expense: { created: 10, updated: 3, unchanged: 0 },
    })
    const reply = (await run('admin'))[1]
    expect(reply).toContain('12/2026')
    expect(reply).toContain('Categorias: 1 criadas')
    expect(reply).toContain('Receitas: 2 criadas, 0 atualizadas, 1 sem mudança')
    expect(reply).toContain('Despesas: 10 criadas, 3 atualizadas, 0 sem mudança')
    expect(reply).not.toContain('Mecanica')
    expect(reply).not.toContain('Ignorados')
  })

  it('mostra a etapa e o motivo conhecidos, e esconde detalhes inesperados', async () => {
    sync.mockRejectedValueOnce(new SyncError('receitas', new MinhasFinancasError('token recusado')))
    expect((await run('admin'))[1]).toContain('etapa "receitas": token recusado')
    sync.mockRejectedValueOnce(new SyncError('despesas', new Error('senha=123')))
    const reply = (await run('admin'))[1]
    expect(reply).toContain('etapa "despesas"')
    expect(reply).not.toContain('senha')
  })
})
