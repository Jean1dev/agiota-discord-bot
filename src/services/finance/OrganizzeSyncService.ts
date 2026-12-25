import { createLogger } from '../../shared/logger/Logger'
import {
  AppCategory,
  createAppCategory,
  EntryType,
  fetchAppCategories,
  NewAppCategory,
  pushAppTransactions,
  SyncItem,
  SyncResult,
} from './MinhasFinancasClient'
import {
  fetchOfficialCategories,
  fetchOfficialTransactions,
  OfficialCategory,
  OfficialTransaction,
} from './OrganizzeOfficialClient'
import { saoPauloMonthRange } from './saoPauloCalendar'

const log = createLogger('OrganizzeSyncService')

const SOURCE = 'organizze'
// Limites da API do minhas-finanças.
const BATCH_SIZE = 500
const MAX_CATEGORY_NAME = 40
const MAX_DESCRIPTION = 120

const FALLBACK_CATEGORY: Record<EntryType, string> = { expense: 'Outros', income: 'Outras receitas' }

export type SyncStep = 'leitura dos dados' | 'categorias' | 'receitas' | 'despesas'

/** Indica a etapa em que a sincronização parou; as anteriores já foram gravadas. */
export class SyncError extends Error {
  constructor(readonly step: SyncStep, readonly reason: unknown) {
    super(`Falha na etapa: ${step}`)
    this.name = 'SyncError'
  }
}

export interface SyncSummary {
  year: number
  month: number
  categoriesCreated: string[]
  income: SyncResult
  expense: SyncResult
  /** Transferências, pagamentos de fatura e lançamentos de valor zero. */
  skipped: number
}

async function step<T>(name: SyncStep, work: () => Promise<T>): Promise<T> {
  try {
    return await work()
  } catch (err) {
    throw new SyncError(name, err)
  }
}

/** Corta sem partir emojis ao meio. */
function truncate(text: string, max: number): string {
  if (text.length <= max) return text
  let result = ''
  for (const char of text) {
    if (result.length + char.length > max) break
    result += char
  }
  return result.trim()
}

const categoryName = (name: string) => truncate(name.trim(), MAX_CATEGORY_NAME)
const categoryKey = (type: EntryType, name: string) => `${type}:${categoryName(name).toLowerCase()}`

function categoryType(category: OfficialCategory): EntryType | null {
  if (category.kind === 'expenses') return 'expense'
  if (category.kind === 'earnings') return 'income'
  return null
}

/** Transferência e pagamento de fatura não são gasto nem receita: contariam em dobro. */
function shouldSkip(tx: OfficialTransaction): boolean {
  return tx.amount_cents === 0 || tx.oposite_transaction_id != null || tx.paid_credit_card_id != null
}

const transactionType = (tx: OfficialTransaction): EntryType => (tx.amount_cents < 0 ? 'expense' : 'income')

/**
 * Categorias do Organizze que faltam no app, mais as de reserva ("Outros" e "Outras receitas").
 */
export function missingCategories(official: OfficialCategory[], existing: AppCategory[]): NewAppCategory[] {
  const known = new Set(existing.map(c => categoryKey(c.type, c.name)))
  const missing: NewAppCategory[] = []
  const add = (type: EntryType, name: string, color?: string) => {
    const key = categoryKey(type, name)
    if (!categoryName(name) || known.has(key)) return
    known.add(key)
    const hex = color?.replace(/^#/, '') ?? ''
    missing.push({
      type,
      name: categoryName(name),
      ...(/^[0-9a-f]{6}$/i.test(hex) ? { color: `#${hex}` } : {}),
    })
  }
  for (const category of official) {
    const type = categoryType(category)
    if (type) add(type, category.name, category.color)
  }
  add('expense', FALLBACK_CATEGORY.expense)
  add('income', FALLBACK_CATEGORY.income)
  return missing
}

export function toSyncItems(
  transactions: OfficialTransaction[],
  official: OfficialCategory[],
  appCategories: AppCategory[],
): SyncItem[] {
  const officialById = new Map(official.map(c => [c.id, c]))
  const appIdByKey = new Map<string, string>()
  // Havendo nomes repetidos no app, a categoria ativa tem preferência sobre a arquivada.
  for (const c of [...appCategories].sort((a, b) => Number(b.archived) - Number(a.archived))) {
    appIdByKey.set(categoryKey(c.type, c.name), c.id)
  }

  return transactions.map(tx => {
    const type = transactionType(tx)
    const category = officialById.get(tx.category_id)
    // Um estorno, por exemplo, é receita em categoria de despesa, o que o app não aceita.
    const matches = category !== undefined && categoryType(category) === type
    const categoryId =
      (matches ? appIdByKey.get(categoryKey(type, category.name)) : undefined) ??
      appIdByKey.get(categoryKey(type, FALLBACK_CATEGORY[type]))
    if (!categoryId) throw new Error(`Categoria de reserva ausente para ${type}`)
    return {
      externalId: String(tx.id),
      type,
      description: truncate((tx.description ?? '').trim(), MAX_DESCRIPTION) || 'Sem descrição',
      amountCents: Math.abs(tx.amount_cents),
      date: tx.date.slice(0, 10),
      categoryId,
    }
  })
}

async function push(items: SyncItem[]): Promise<SyncResult> {
  const total: SyncResult = { created: 0, updated: 0, unchanged: 0 }
  for (let i = 0; i < items.length; i += BATCH_SIZE) {
    const result = await pushAppTransactions(SOURCE, items.slice(i, i + BATCH_SIZE))
    total.created += result.created
    total.updated += result.updated
    total.unchanged += result.unchanged
  }
  return total
}

/**
 * Leva do Organizze para o minhas-finanças as categorias que faltam e, em seguida,
 * as receitas e despesas do mês vigente (São Paulo). Pode ser repetida: não duplica nem exclui.
 */
export async function syncCurrentMonth(now: Date = new Date()): Promise<SyncSummary> {
  const { year, month, startDate, endDate } = saoPauloMonthRange(now)
  const [official, fetched, existing] = await step('leitura dos dados', () =>
    Promise.all([
      fetchOfficialCategories(),
      fetchOfficialTransactions(startDate, endDate),
      fetchAppCategories(),
    ]),
  )

  const categoriesCreated: string[] = []
  const appCategories = [...existing]
  await step('categorias', async () => {
    for (const missing of missingCategories(official, existing)) {
      const { category, created } = await createAppCategory(missing)
      appCategories.push(category)
      if (created) categoriesCreated.push(category.name)
    }
  })

  const inMonth = fetched.filter(tx => tx.date >= startDate && tx.date.slice(0, 10) <= endDate)
  const eligible = inMonth.filter(tx => !shouldSkip(tx))
  const items = toSyncItems(eligible, official, appCategories)
  const income = await step('receitas', () => push(items.filter(i => i.type === 'income')))
  const expense = await step('despesas', () => push(items.filter(i => i.type === 'expense')))

  const summary = {
    year,
    month,
    categoriesCreated,
    income,
    expense,
    skipped: inMonth.length - eligible.length,
  }
  log.info({ ...summary, categoriesCreated: categoriesCreated.length }, 'Sincronização concluída')
  return summary
}
