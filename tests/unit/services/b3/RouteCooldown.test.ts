import { RouteCooldown } from '../../../../src/services/b3/RouteCooldown'

const r = (spread: number) => ({ ticker: 'SOL', compra: 'Binance', venda: 'OKX', spread_liquido: spread })
const MIN = 60 * 1000

describe('RouteCooldown', () => {
  it('libera rota nova e bloqueia a repetição dentro do cooldown', () => {
    const c = new RouteCooldown()
    expect(c.filtrar([r(1)], 0)).toHaveLength(1)
    c.registrar([r(1)], 0)
    expect(c.filtrar([r(1.2)], 10 * MIN)).toHaveLength(0)
  })

  it('libera antes do cooldown quando o spread líquido sobe 0,5 p.p. ou mais', () => {
    const c = new RouteCooldown()
    c.registrar([r(1)], 0)
    expect(c.filtrar([r(1.5)], 5 * MIN)).toHaveLength(1)
  })

  it('libera de novo depois de 30 minutos', () => {
    const c = new RouteCooldown()
    c.registrar([r(1)], 0)
    expect(c.filtrar([r(1)], 30 * MIN)).toHaveLength(1)
  })

  it('trata rotas diferentes de forma independente', () => {
    const c = new RouteCooldown()
    c.registrar([r(1)], 0)
    expect(c.filtrar([{ ...r(1), venda: 'Gate' }], MIN)).toHaveLength(1)
  })
})
