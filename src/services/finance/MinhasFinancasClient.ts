import axios from 'axios'
import { env } from '../../config/env'

const TIMEOUT_MS = 30_000

export type EntryType = 'expense' | 'income'

export interface AppCategory {
  id: string
  type: EntryType
  name: string
  archived: boolean
}

export interface NewAppCategory {
  type: EntryType
  name: string
  /** Formato #rrggbb. */
  color?: string
}

export interface SyncItem {
  externalId: string
  type: EntryType
  description: string
  /** Sempre positivo; o sinal é dado pelo tipo. */
  amountCents: number
  /** YYYY-MM-DD */
  date: string
  categoryId: string
}

export interface SyncResult {
  created: number
  updated: number
  unchanged: number
}

/** Falha cuja mensagem pode ser mostrada a quem executou o comando. */
export class MinhasFinancasError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'MinhasFinancasError'
  }
}

async function call<T>(method: 'GET' | 'POST' | 'PUT', path: string, data?: unknown): Promise<T> {
  const token = env.MINHAS_FINANCAS_API_TOKEN
  if (!token) {
    throw new MinhasFinancasError(
      'defina MINHAS_FINANCAS_API_TOKEN com um token criado na tela Integrações do minhas-finanças',
    )
  }
  try {
    const response = await axios.request<T>({
      method,
      url: `${env.MINHAS_FINANCAS_API_URL}/api/v1${path}`,
      data,
      timeout: TIMEOUT_MS,
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
    })
    return response.data
  } catch (err) {
    // O erro do axios carrega o token e os lançamentos; só o motivo segue adiante.
    throw new MinhasFinancasError(describeFailure(err))
  }
}

function describeFailure(err: unknown): string {
  const { response, code } = err as { response?: { status: number; data?: { error?: unknown } }; code?: string }
  if (response?.status === 401) {
    return 'token recusado; crie outro na tela Integrações do minhas-finanças e atualize MINHAS_FINANCAS_API_TOKEN'
  }
  if (response) {
    const reason = response.data?.error
    return `o minhas-finanças respondeu ${response.status}${typeof reason === 'string' ? `: ${reason}` : ''}`
  }
  return `sem resposta do minhas-finanças${code ? ` (${code})` : ''}`
}

export async function fetchAppCategories(): Promise<AppCategory[]> {
  return (await call<{ categories: AppCategory[] }>('GET', '/categories')).categories
}

/** Se já houver uma categoria de mesmo tipo e nome, a API devolve a existente. */
export async function createAppCategory(
  category: NewAppCategory,
): Promise<{ category: AppCategory; created: boolean }> {
  return call('POST', '/categories', category)
}

/** Cria ou atualiza pelo externalId; aceita até 500 itens por chamada. */
export async function pushAppTransactions(source: string, items: SyncItem[]): Promise<SyncResult> {
  return call('PUT', '/transactions', { source, items })
}
