import { AddBudgetCommand } from '../../../../../src/discord/commands/finance/AddBudgetCommand'
import { addMoneyToDailyBudget } from '../../../../../src/services/finance/DailyBudgetService'
import { createIncome } from '../../../../../src/services/finance/OrganizzeService'

jest.mock('../../../../../src/services/finance/DailyBudgetService', () => ({
  addMoneyToDailyBudget: jest.fn(),
}))
jest.mock('../../../../../src/services/finance/OrganizzeService', () => ({
  createIncome: jest.fn(),
}))
jest.mock('../../../../../src/observability/Sentry', () => ({ __esModule: true, default: jest.fn() }))

describe('AddBudgetCommand', () => {
  const reply = jest.fn()
  let uid = 0
  const run = (args: string[]) =>
    new AddBudgetCommand().execute({
      message: { reply, author: { id: `user-${uid++}` } } as never,
      args,
    })

  beforeEach(() => jest.clearAllMocks())

  it('registra receita no Organizze e atualiza o saldo', async () => {
    jest.mocked(addMoneyToDailyBudget).mockReturnValue(150)
    jest.mocked(createIncome).mockResolvedValue({})
    await run(['100'])
    expect(createIncome).toHaveBeenCalledWith(100)
    expect(reply).toHaveBeenCalledWith('Novo saldo: R$150.00')
  })

  it('avisa quando falha ao registrar no Organizze, mantendo o saldo', async () => {
    jest.mocked(addMoneyToDailyBudget).mockReturnValue(150)
    jest.mocked(createIncome).mockRejectedValue(new Error('x'))
    await run(['100'])
    expect(reply).toHaveBeenCalledWith(expect.stringContaining('Novo saldo: R$150.00'))
    expect(reply).toHaveBeenCalledWith(expect.stringContaining('Organizze'))
  })

  it('não registra receita se o valor for inválido', async () => {
    jest.mocked(addMoneyToDailyBudget).mockReturnValue(undefined)
    await run(['100'])
    expect(createIncome).not.toHaveBeenCalled()
  })
})
