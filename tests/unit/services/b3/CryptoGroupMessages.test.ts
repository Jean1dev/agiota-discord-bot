import {
  escapeHtml,
  formatCiclo,
  formatOperacao,
  formatPercent,
  formatResumoDiario,
  formatWhale,
  rotasRelevantes,
  type OportunidadeCiclo,
} from '../../../../src/services/b3/CryptoGroupMessages'

const rota = (over: Partial<OportunidadeCiclo> = {}): OportunidadeCiclo => ({
  ticker: 'SOL',
  compra: 'Binance',
  venda: 'OKX',
  spread_liquido: 1.12,
  executavel: true,
  ...over,
})

describe('CryptoGroupMessages', () => {
  it('escapa caracteres especiais do HTML do Telegram', () => {
    expect(escapeHtml('a < b & c > d')).toBe('a &lt; b &amp; c &gt; d')
  })

  it('formata percentual em pt-BR com sinal', () => {
    expect(formatPercent(1.125)).toBe('+1,13%')
    expect(formatPercent(-0.5)).toBe('-0,50%')
  })

  it('mantém só rotas executáveis com spread líquido positivo, da maior para a menor', () => {
    const rotas = rotasRelevantes([
      rota({ ticker: 'A', spread_liquido: 0.3 }),
      rota({ ticker: 'B', executavel: false, spread_liquido: 5 }),
      rota({ ticker: 'C', spread_liquido: -0.2 }),
      rota({ ticker: 'D', spread_liquido: 0.9 }),
    ])
    expect(rotas.map(r => r.ticker)).toEqual(['D', 'A'])
  })

  it('não gera mensagem sem rotas', () => {
    expect(formatCiclo([])).toBeNull()
  })

  it('consolida até 3 rotas numa mensagem e cita as restantes', () => {
    const rotas = ['A', 'B', 'C', 'D', 'E'].map((t, i) => rota({ ticker: t, spread_liquido: 2 - i * 0.1 }))
    const msg = formatCiclo(rotas, '2026-12-20T17:32:00Z')!
    expect(msg.telegramHtml).toContain('🟢 <b>3 oportunidades agora</b> · 14:32')
    expect(msg.telegramHtml).toContain('1. <b>A</b> Binance → OKX · <b>+2,00%</b> líquido')
    expect(msg.telegramHtml).toContain('+2 outras rotas no painel')
    expect(msg.telegramHtml).not.toContain('*')
    expect(msg.telegramHtml).not.toContain('4.')
    expect(msg.discordMd).toContain('**A**')
  })

  it('escapa nomes vindos do payload', () => {
    const msg = formatCiclo([rota({ compra: '<x>&' })])!
    expect(msg.telegramHtml).toContain('&lt;x&gt;&amp;')
  })

  it('usa spread líquido e status na operação legada de top crypto', () => {
    const msg = formatOperacao({
      type: 'top_crypto',
      top_crypto_operation: {
        crypto: 'BTC', quote: 'BRL', buy_exchange_name: 'Foxbit', sell_exchange_name: 'Binance',
        profit_percent: 3, netSpread: 0.8, executable: false, infeasibleReason: 'saque suspenso',
      },
    })!
    expect(msg.telegramHtml).toBe('🟢 <b>BTC/BRL</b> Foxbit → Binance · <b>+0,80%</b> líquido\n⚠️ Não executável: saque suspenso')
  })

  it('cai no spread bruto quando a operação spot não tem líquido', () => {
    const msg = formatOperacao({
      operation: { ticker: 'ETH', best_buy_exchange_name: 'Bybit', best_sell_exchange_name: 'Gate', profit_percent_ask_bid: 1.5 },
    })!
    expect(msg.telegramHtml).toBe('🟢 <b>ETH</b> Bybit → Gate · <b>+1,50%</b> líquido')
  })

  it('escapa o texto do whale alert e ignora texto vazio', () => {
    expect(formatWhale('1,000 BTC <transferred> & more')!.telegramHtml).toBe('🐋 1,000 BTC &lt;transferred&gt; &amp; more')
    expect(formatWhale('  ')).toBeNull()
  })

  it('junta estatísticas, média e ranking num único resumo', () => {
    const msg = formatResumoDiario({
      stats: {
        period: '24h',
        total_operations: 1234,
        crypto_stats: [
          { ticker: 'SOL', count: 10, average_spread: 0.5 },
          { ticker: 'BTC', count: 30, average_spread: 0.2 },
        ],
        top_3_exchanges: [{ exchange_name: 'Binance', count: 40 }],
      },
      mediaSpread: 0.42,
      ranking: [
        { exchange_name: 'OKX', count: 5, type: 'buy' },
        { exchange_name: 'Bybit', count: 9, type: 'buy' },
        { exchange_name: 'Gate', count: 3, type: 'sell' },
      ],
    })!
    const html = msg.telegramHtml
    expect(html).toContain('<b>Resumo do dia (24h)</b>')
    expect(html).toContain('Oportunidades encontradas: <b>1.234</b>')
    expect(html).toContain('Spread médio: <b>+0,42%</b>')
    expect(html.indexOf('1. BTC')).toBeLessThan(html.indexOf('2. SOL'))
    expect(html).toContain('<b>Melhores para comprar:</b> Bybit, OKX')
    expect(html).toContain('<b>Melhores para vender:</b> Gate')
    expect(msg.discordMd).not.toContain('<b>')
  })

  it('não envia resumo sem dados', () => {
    expect(formatResumoDiario({ stats: null, mediaSpread: null, ranking: null })).toBeNull()
  })
})
