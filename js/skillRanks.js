/* =========================================================
   Rangos competitivos por percentiles · Foosball 24-7
   10 divisiones dinámicas según la distribución de ELO de los
   jugadores con al menos 1 partido. Sin partidos → "Unranked".
   ========================================================= */

/** Divisiones ordenadas de menor a mayor. `min` = percentil mínimo (incluido). */
export const RANK_TIERS = Object.freeze([
  { id: 1, key: "beginner", name: "Beginner", color: "#64748B", min: 0 },
  { id: 2, key: "rookie", name: "Rookie", color: "#475569", min: 15 },
  { id: 3, key: "amateur", name: "Amateur", color: "#16A34A", min: 30 },
  { id: 4, key: "intermediate", name: "Intermediate", color: "#0D9488", min: 45 },
  { id: 5, key: "advanced", name: "Advanced", color: "#0284C7", min: 60 },
  { id: 6, key: "expert", name: "Expert", color: "#2563EB", min: 72 },
  { id: 7, key: "semi-pro", name: "Semi-Pro", color: "#7C3AED", min: 82 },
  { id: 8, key: "professional", name: "Professional", color: "#EA580C", min: 90 },
  { id: 9, key: "elite", name: "Elite", color: "#DC2626", min: 96 },
  { id: 10, key: "world-class", name: "World-Class", color: "#CA8A04", min: 99 },
]);

export const UNRANKED = Object.freeze({ id: 0, key: "unranked", name: "Unranked", color: "#94A3B8", min: null });

/** División correspondiente a un percentil 0–100. */
export function tierForPercentile(percentile) {
  let tier = RANK_TIERS[0];
  for (const t of RANK_TIERS) if (percentile >= t.min) tier = t;
  return tier;
}

/**
 * Calcula percentil y división de cada jugador.
 * Percentil = % de jugadores clasificados con ELO estrictamente menor
 * (el mejor = 100, el peor = 0; empates comparten percentil).
 *
 * @param {Array<{ id:string, elo:number, played:number }>} players
 * @returns {Map<string, { tier:object, percentile:number|null, ranked:boolean }>}
 */
export function computeRanks(players) {
  const result = new Map();
  const ranked = players.filter((p) => (Number(p.played) || 0) > 0);
  const elos = ranked.map((p) => Number(p.elo) || 0).sort((a, b) => a - b);
  const n = elos.length;

  // Cuántos tienen ELO estrictamente menor (búsqueda binaria sobre el array ordenado)
  const countBelow = (elo) => {
    let lo = 0;
    let hi = n;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (elos[mid] < elo) lo = mid + 1; else hi = mid;
    }
    return lo;
  };

  players.forEach((p) => {
    if (!((Number(p.played) || 0) > 0)) {
      result.set(p.id, { tier: UNRANKED, percentile: null, ranked: false });
      return;
    }
    const percentile = n <= 1 ? 50 : (countBelow(Number(p.elo) || 0) / (n - 1)) * 100;
    result.set(p.id, { tier: tierForPercentile(percentile), percentile, ranked: true });
  });
  return result;
}

/** Atajo: añade `rank` a cada fila ({ id, elo, played, ... }). */
export function attachRanks(rows) {
  const ranks = computeRanks(rows);
  return rows.map((r) => ({ ...r, rank: ranks.get(r.id) }));
}

/** Insignia SVG del rango (chevrón con número de división). */
function tierIcon(tier, size) {
  if (tier.id === 0) {
    return `<svg viewBox="0 0 20 20" width="${size}" height="${size}" aria-hidden="true" focusable="false"><path d="M10 2 17 6v8l-7 4-7-4V6z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-dasharray="2.5 2"/></svg>`;
  }
  // Cuantas más divisiones, más "chevrones" (1–3) dentro del escudo
  const chevrons = tier.id >= 8 ? 3 : tier.id >= 4 ? 2 : 1;
  const lines = Array.from({ length: chevrons }, (_, i) => {
    const y = 12.5 - i * 3.2;
    return `<path d="M6 ${y} 10 ${y - 2.6} 14 ${y}" fill="none" stroke="#fff" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>`;
  }).join("");
  return `<svg viewBox="0 0 20 20" width="${size}" height="${size}" aria-hidden="true" focusable="false"><path d="M10 1.5 17.5 5.5v8.2L10 18.5l-7.5-4.8V5.5z" fill="currentColor"/>${lines}</svg>`;
}

/**
 * Badge de rango.
 * @param {{ tier:object, percentile:number|null }|null} rank
 * @param {{ size?: 'sm'|'md'|'lg', showPercentile?: boolean }} [opts]
 */
export function renderRankBadge(rank, { size = "sm", showPercentile = false } = {}) {
  const tier = rank?.tier || UNRANKED;
  const icon = { sm: 14, md: 18, lg: 24 }[size] || 14;
  const pct = showPercentile && rank?.percentile != null
    ? `<span class="rank-pct">Top ${Math.max(1, Math.round(100 - rank.percentile))}%</span>`
    : "";
  const title = tier.id
    ? `${tier.name} · División ${tier.id} de 10${rank?.percentile != null ? ` · percentil ${Math.round(rank.percentile)}` : ""}`
    : "Unranked · juega al menos 1 partido";
  return `<span class="rank-badge rank-badge--${size} rank-${tier.key}" style="--rank-color:${tier.color}" title="${title}">${tierIcon(tier, icon)}<span class="rank-name">${tier.name}</span>${pct}</span>`;
}
