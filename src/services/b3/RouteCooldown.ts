/**
 * Evita repetir a mesma rota no grupo a cada ciclo do crypto-core (~19s).
 * Uma rota (ativo + compra + venda) só volta depois do cooldown, ou antes
 * se o spread líquido subir o bastante desde o último envio.
 */

export const COOLDOWN_MS = 30 * 60 * 1000
export const MELHORA_MINIMA_PP = 0.5

export interface RotaCooldown {
  ticker: string
  quote?: string
  compra: string
  venda: string
  spread_liquido: number
}

interface UltimoEnvio {
  enviadoEm: number
  spreadLiquido: number
}

export class RouteCooldown {
  private readonly enviados = new Map<string, UltimoEnvio>()

  constructor(
    private readonly cooldownMs = COOLDOWN_MS,
    private readonly melhoraMinimaPp = MELHORA_MINIMA_PP,
  ) {}

  static chave(r: RotaCooldown): string {
    return [r.ticker, r.quote ?? '', r.compra, r.venda].join('|').toUpperCase()
  }

  /** Rotas que podem ir ao grupo agora (sem registrar o envio). */
  filtrar<T extends RotaCooldown>(rotas: T[], now = Date.now()): T[] {
    this.limpar(now)
    return rotas.filter(r => {
      const ultimo = this.enviados.get(RouteCooldown.chave(r))
      if (!ultimo) return true
      if (now - ultimo.enviadoEm >= this.cooldownMs) return true
      return r.spread_liquido - ultimo.spreadLiquido >= this.melhoraMinimaPp
    })
  }

  registrar(rotas: RotaCooldown[], now = Date.now()): void {
    for (const r of rotas) {
      this.enviados.set(RouteCooldown.chave(r), { enviadoEm: now, spreadLiquido: r.spread_liquido })
    }
  }

  private limpar(now: number): void {
    for (const [k, v] of this.enviados) {
      if (now - v.enviadoEm >= this.cooldownMs) this.enviados.delete(k)
    }
  }
}
