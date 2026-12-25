import * as app from '../../../../src/services/finance/MinhasFinancasClient'
import * as organizze from '../../../../src/services/finance/OrganizzeOfficialClient'
import {
  missingCategories,
  syncCurrentMonth,
  toSyncItems,
} from '../../../../src/services/finance/OrganizzeSyncService'

jest.mock('../../../../src/config/env', () => ({ env: {} }))
jest.mock('../../../../src/services/finance/MinhasFinancasClient')
jest.mock('../../../../src/services/finance/OrganizzeOfficialClient')
jest.mock('../../../../src/shared/logger/Logger', () => ({
  createLogger: () => ({ error: jest.fn(), info: jest.fn(), warn: jest.fn(), debug: jest.fn() }),
}))

const mockedApp = app as jest.Mocked<typeof app>
const mockedOrganizze = organizze as jest.Mocked<typeof organizze>

const official = [
  { id: 1, name: 'Mercado', kind: 'expenses', color: 'ff8a72' },
  { id: 2, name: 'Mecanica', kind: 'expenses', color: '79A9E1' },
  { id: 3, name: 'Salário', kind: 'earnings', color: '2EE8B3' },
]
const existing: app.AppCategory[] = [
  { id: 'mercado', type: 'expense', name: ' mercado', archived: false },
  { id: 'outros', type: 'expense', name: 'Outros', archived: false },
  { id: 'salario', type: 'income', name: 'Salário', archived: false },
  { id: 'outras', type: 'income', name: 'Outras receitas', archived: false },
]
const tx = (id: number, amount_cents: number, category_id: number, extra = {}) => ({
  id, amount_cents, category_id, description: 'Teste ' + id, date: '2026-12-10', ...extra,
})
const NOW = new Date('2026-12-24T12:00:00Z')

beforeEach(() => {
  jest.resetAllMocks()
  mockedOrganizze.fetchOfficialCategories.mockResolvedValue(official)
  mockedApp.fetchAppCategories.mockResolvedValue(existing)
  mockedApp.createAppCategory.mockImplementation(async c => ({
    category: { id: 'nova-' + c.name, type: c.type, name: c.name, archived: false },
    created: true,
  }))
  mockedApp.pushAppTransactions.mockImplementation(async (_source, items) => ({
    created: items.length, updated: 0, unchanged: 0,
  }))
})

describe('missingCategories', () => {
  it('compara por tipo e nome, sem diferenciar maiúsculas e espaços', () => {
    expect(missingCategories(official, existing)).toEqual([{ type: 'expense', name: 'Mecanica', color: '#79A9E1' }])
  })

  it('não confunde despesa com receita e garante as categorias de reserva', () => {
    const investimentos = [
      { id: 1, name: 'Investimentos', kind: 'expenses' },
      { id: 2, name: 'Investimentos', kind: 'earnings', color: 'inválida' },
      { id: 3, name: 'INVESTIMENTOS', kind: 'earnings' },
      { id: 4, name: 'Transferências', kind: 'none' },
    ]
    expect(missingCategories(investimentos, [])).toEqual([
      { type: 'expense', name: 'Investimentos' },
      { type: 'income', name: 'Investimentos' },
      { type: 'expense', name: 'Outros' },
      { type: 'income', name: 'Outras receitas' },
    ])
  })
})

describe('toSyncItems', () => {
  it('converte sinal em tipo e mantém centavos positivos', () => {
    expect(toSyncItems([tx(10, -1250, 1), tx(11, 300000, 3)], official, existing)).toEqual([
      { externalId: '10', type: 'expense', description: 'Teste 10', amountCents: 1250, date: '2026-12-10', categoryId: 'mercado' },
      { externalId: '11', type: 'income', description: 'Teste 11', amountCents: 300000, date: '2026-12-10', categoryId: 'salario' },
    ])
  })

  it('usa a categoria de reserva em estornos e categorias desconhecidas', () => {
    const items = toSyncItems([tx(1, 500, 1), tx(2, -500, 999)], official, existing)
    expect(items.map(i => i.categoryId)).toEqual(['outras', 'outros'])
  })

  it('respeita os limites de texto do app', () => {
    const items = toSyncItems(
      [tx(1, -1, 1, { description: 'a'.repeat(119) + '😀' }), tx(2, -1, 1, { description: '  ' })],
      official,
      existing,
    )
    expect(items.map(i => i.description)).toEqual(['a'.repeat(119), 'Sem descrição'])
  })

  it('prefere a categoria ativa à arquivada de mesmo nome', () => {
    const archived = { id: 'velha', type: 'expense' as const, name: 'Mercado', archived: true }
    for (const list of [[archived, ...existing], [...existing, archived]]) {
      expect(toSyncItems([tx(1, -1, 1)], official, list)[0]?.categoryId).toBe('mercado')
    }
  })
})

describe('syncCurrentMonth', () => {
  it('cria as categorias antes, envia receitas e depois despesas', async () => {
    mockedOrganizze.fetchOfficialTransactions.mockResolvedValue([tx(1, -100, 2), tx(2, 200, 3)])
    const summary = await syncCurrentMonth(NOW)

    expect(mockedOrganizze.fetchOfficialTransactions).toHaveBeenCalledWith('2026-12-01', '2026-12-31')
    const [income, expense] = mockedApp.pushAppTransactions.mock.calls
    expect(income).toEqual(['organizze', [expect.objectContaining({ externalId: '2', type: 'income' })]])
    expect(expense).toEqual(['organizze', [expect.objectContaining({ externalId: '1', categoryId: 'nova-Mecanica' })]])
    expect(summary).toMatchObject({ year: 2026, month: 12, categoriesCreated: ['Mecanica'], skipped: 0 })
  })

  it('ignora transferência, pagamento de fatura, valor zero e outros meses', async () => {
    mockedOrganizze.fetchOfficialTransactions.mockResolvedValue([
      tx(1, -100, 1, { oposite_transaction_id: 2 }),
      tx(2, 100, 1, { oposite_transaction_id: 1 }),
      tx(3, -100, 1, { paid_credit_card_id: 9 }),
      tx(4, 0, 1),
      tx(5, -100, 1, { date: '2027-01-01' }),
      tx(6, -100, 1, { date: '2026-12-31', oposite_transaction_id: null, paid_credit_card_id: null }),
    ])
    const summary = await syncCurrentMonth(NOW)
    expect(mockedApp.pushAppTransactions.mock.calls.flatMap(([, items]) => items.map(i => i.externalId))).toEqual(['6'])
    expect(summary.skipped).toBe(4)
  })

  it('divide em lotes de 500 e soma os resultados', async () => {
    mockedOrganizze.fetchOfficialTransactions.mockResolvedValue(
      Array.from({ length: 501 }, (_, i) => tx(i + 1, -100, 1)),
    )
    const summary = await syncCurrentMonth(NOW)
    expect(mockedApp.pushAppTransactions.mock.calls.map(([, items]) => items.length)).toEqual([500, 1])
    expect(summary.expense.created).toBe(501)
  })

  it('informa a etapa que falhou e não segue adiante', async () => {
    mockedOrganizze.fetchOfficialTransactions.mockResolvedValue([tx(1, -100, 2)])
    const reason = new Error('fora do ar')
    mockedApp.createAppCategory.mockRejectedValue(reason)
    await expect(syncCurrentMonth(NOW)).rejects.toMatchObject({ step: 'categorias', reason })
    expect(mockedApp.pushAppTransactions).not.toHaveBeenCalled()
  })
})
