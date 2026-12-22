/**
 * Mensagens do grupo público de arbitragem (Telegram em HTML, Discord em Markdown).
 * Funções puras: recebem os dados do crypto-core e devolvem o texto pronto para cada canal.
 */

export interface GroupMessage {
  telegramHtml: string
  discordMd: string
}

export interface OportunidadeCiclo {
  id?: string
  ticker: string
  quote?: string
  compra: string
  venda: string
  spread_bruto?: number
  spread_liquido: number
  executavel: boolean
  motivo_inviavel?: string
}

export interface CicloPayload {
  criado_em?: string
  total: number
  oportunidades: OportunidadeCiclo[]
}

export const APP_LINK =
  'https://www.arbitragem-crypto.cloud/?utm_source=telegram&utm_medium=grupo&utm_campaign=oportunidades'
export const MAX_ROTAS_POR_MENSAGEM = 3

export function escapeHtml(text: unknown): string {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

function escapeMd(text: unknown): string {
  return String(text ?? '').replace(/([*_`~|\\])/g, '\\$1')
}

export function formatPercent(value: number): string {
  const n = Number.isFinite(value) ? value : 0
  const abs = Math.abs(n).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  return `${n < 0 ? '-' : '+'}${abs}%`
}

export function formatHora(iso?: string, now: Date = new Date()): string {
  const d = iso ? new Date(iso) : now
  const data = Number.isNaN(d.getTime()) ? now : d
  return data.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' })
}

function ativo(o: { ticker: string; quote?: string }): string {
  return o.quote ? `${o.ticker}/${o.quote}` : o.ticker
}

/** Executáveis com spread líquido positivo, do maior para o menor. */
export function rotasRelevantes(oportunidades: OportunidadeCiclo[] | undefined): OportunidadeCiclo[] {
  return (oportunidades ?? [])
    .filter(o => o && o.executavel && Number.isFinite(o.spread_liquido) && o.spread_liquido > 0)
    .sort((a, b) => b.spread_liquido - a.spread_liquido)
}

/**
 * Mensagem consolidada de um ciclo. Devolve null quando não há rota para mostrar,
 * para o grupo não receber aviso sem conteúdo.
 */
export function formatCiclo(rotas: OportunidadeCiclo[], criadoEm?: string): GroupMessage | null {
  const top = rotas.slice(0, MAX_ROTAS_POR_MENSAGEM)
  if (top.length === 0) return null

  const titulo = top.length === 1 ? '1 oportunidade agora' : `${top.length} oportunidades agora`
  const hora = formatHora(criadoEm)

  const html = [`🟢 <b>${titulo}</b> · ${hora}`, '']
  const md = [`🟢 **${titulo}** · ${hora}`, '']
  top.forEach((o, i) => {
    const pct = formatPercent(o.spread_liquido)
    html.push(`${i + 1}. <b>${escapeHtml(ativo(o))}</b> ${escapeHtml(o.compra)} → ${escapeHtml(o.venda)} · <b>${pct}</b> líquido`)
    md.push(`${i + 1}. **${escapeMd(ativo(o))}** ${escapeMd(o.compra)} → ${escapeMd(o.venda)} · **${pct}** líquido`)
  })
  if (rotas.length > top.length) {
    const resto = rotas.length - top.length
    const txt = `+${resto} ${resto === 1 ? 'outra rota' : 'outras rotas'} no painel`
    html.push(txt)
    md.push(txt)
  }
  const rodape = 'Spread líquido = já descontadas as taxas de negociação e saque.'
  html.push('', `<i>${rodape}</i>`, `<a href="${escapeHtml(APP_LINK)}">Ver todas no painel</a>`)
  md.push('', `*${rodape}*`, `Ver todas no painel: <${APP_LINK}>`)

  return { telegramHtml: html.join('\n'), discordMd: md.join('\n') }
}

function linhaOperacao(
  tipo: string,
  nome: string,
  rota: string,
  pct: number | null,
  status: string | null,
): GroupMessage {
  const pctTxt = pct === null ? '' : ` · <b>${formatPercent(pct)}</b> líquido`
  const pctMd = pct === null ? '' : ` · **${formatPercent(pct)}** líquido`
  const statusLinha = status ? `\n${status}` : ''
  return {
    telegramHtml: `${tipo} <b>${escapeHtml(nome)}</b> ${escapeHtml(rota)}${pctTxt}${statusLinha}`,
    discordMd: `${tipo} **${escapeMd(nome)}** ${escapeMd(rota)}${pctMd}${statusLinha}`,
  }
}

function numeroOuNull(...values: unknown[]): number | null {
  for (const v of values) {
    if (typeof v === 'number' && Number.isFinite(v)) return v
  }
  return null
}

function statusExecutavel(op: { executable?: boolean; infeasibleReason?: string }): string | null {
  if (op.executable === undefined) return null
  if (op.executable) return '✅ Executável agora'
  return op.infeasibleReason ? `⚠️ Não executável: ${escapeHtml(op.infeasibleReason)}` : '⚠️ Não executável agora'
}

/** Formato curto para uma operação de GET /v1/arbitrage/:id (caminho legado NOVA_ARBITRAGEM). */
export function formatOperacao(data: any): GroupMessage | null {
  if (!data) return null
  const { type, operation, future_operation: future, top_crypto_operation: top } = data

  if (type === 'future' && future) {
    const pct = numeroOuNull(future.spreadPercentage)
    return linhaOperacao('📊 Spot x Futuro', future.ticker, `em ${future.exchange} (${future.strategy ?? 'estratégia n/d'})`, pct, null)
  }
  if (type === 'top_crypto' && top) {
    const nome = top.quote ? `${top.crypto}/${top.quote}` : top.crypto
    const pct = numeroOuNull(top.netSpread, top.profit_percent)
    return linhaOperacao('🟢', nome, `${top.buy_exchange_name} → ${top.sell_exchange_name}`, pct, statusExecutavel(top))
  }
  if (operation) {
    const pct = numeroOuNull(operation.netSpread, operation.profit_percent_ask_bid)
    return linhaOperacao('🟢', operation.ticker, `${operation.best_buy_exchange_name} → ${operation.best_sell_exchange_name}`, pct, statusExecutavel(operation))
  }
  return null
}

export function formatWhale(text: unknown): GroupMessage | null {
  const t = String(text ?? '').trim()
  if (!t) return null
  return { telegramHtml: `🐋 ${escapeHtml(t)}`, discordMd: `🐋 ${t}` }
}

export function formatTextoSimples(text: unknown): GroupMessage | null {
  const t = String(text ?? '').trim()
  if (!t) return null
  return { telegramHtml: escapeHtml(t), discordMd: t }
}

export interface EstatisticasHighYield {
  period?: string
  total_operations?: number
  crypto_stats?: { ticker: string; count: number; average_spread: number }[]
  top_3_exchanges?: { exchange_name: string; count: number }[]
}

export interface RankingExchange {
  exchange_name: string
  count: number
  type: 'buy' | 'sell' | string
}

function topRanking(ranking: RankingExchange[], tipo: string, n = 3): string {
  return ranking
    .filter(r => r.type === tipo)
    .sort((a, b) => b.count - a.count)
    .slice(0, n)
    .map(r => r.exchange_name)
    .join(', ')
}

/**
 * Resumo diário único: junta a média de spread, as estatísticas por cripto e o
 * ranking de exchanges. Devolve null quando nenhum dado chegou.
 */
export function formatResumoDiario(input: {
  stats?: EstatisticasHighYield | null
  mediaSpread?: number | null
  ranking?: RankingExchange[] | null
}): GroupMessage | null {
  const { stats, mediaSpread, ranking } = input
  const linhas: string[] = []

  const periodo = stats?.period ? ` (${stats.period})` : ''
  linhas.push(`📈 <b>Resumo do dia${escapeHtml(periodo)}</b>`, '')

  let temDado = false
  if (typeof stats?.total_operations === 'number') {
    linhas.push(`Oportunidades encontradas: <b>${stats.total_operations.toLocaleString('pt-BR')}</b>`)
    temDado = true
  }
  if (typeof mediaSpread === 'number' && Number.isFinite(mediaSpread)) {
    linhas.push(`Spread médio: <b>${formatPercent(mediaSpread)}</b>`)
    temDado = true
  }

  const cryptos = [...(stats?.crypto_stats ?? [])].sort((a, b) => b.count - a.count).slice(0, 3)
  if (cryptos.length > 0) {
    linhas.push('', '<b>Criptos mais ativas</b>')
    cryptos.forEach((c, i) => {
      linhas.push(`${i + 1}. ${escapeHtml(c.ticker)} · ${c.count} oportunidades · spread médio ${formatPercent(c.average_spread)}`)
    })
    temDado = true
  }

  const exchanges = stats?.top_3_exchanges ?? []
  if (exchanges.length > 0) {
    linhas.push('', `<b>Exchanges com mais oportunidades:</b> ${escapeHtml(exchanges.map(e => e.exchange_name).join(', '))}`)
    temDado = true
  }

  if (ranking && ranking.length > 0) {
    const compra = topRanking(ranking, 'buy')
    const venda = topRanking(ranking, 'sell')
    if (compra) linhas.push(`<b>Melhores para comprar:</b> ${escapeHtml(compra)}`)
    if (venda) linhas.push(`<b>Melhores para vender:</b> ${escapeHtml(venda)}`)
    temDado = temDado || Boolean(compra || venda)
  }

  if (!temDado) return null
  linhas.push('', `<a href="${escapeHtml(APP_LINK)}">Abrir o painel</a>`)

  const telegramHtml = linhas.join('\n')
  const discordMd = telegramHtml
    .replace(/<a href="([^"]+)">([^<]+)<\/a>/g, '$2: <$1>')
    .replace(/<\/?b>/g, '**')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
  return { telegramHtml, discordMd }
}
