import { supabase } from "./supabaseClient.js?v=7.0";

/* =========================================================
   ADN Ofensivo · radar del estilo de tiro (SVG) + desglose
   Pautas de dataviz: una sola serie (sin leyenda: el título la nombra),
   un solo tono, rejilla discreta, trazo 2px, vértices ≥ 8px con objetivo
   de toque más grande, texto en tinta (no en el color de la serie)
   y tabla accesible equivalente.
   V6: los ejes salen del catálogo de tiros ACTIVOS (incluye Pull Kick,
   Push Kick, 5-Bar Shot y 💩). Los Own Goals no cuentan.
   ========================================================= */

/** Ejes del radar: nombre completo + etiqueta corta para el gráfico. */
export const SHOT_AXES = Object.freeze([
  { key: "snake", label: "Snake Shot", short: "Snake" },
  { key: "pull", label: "Pull Shot", short: "Pull" },
  { key: "push", label: "Push Shot", short: "Push" },
  { key: "bank", label: "Bank Shot", short: "Bank" },
  { key: "pin", label: "Pin Shot", short: "Pin" },
  { key: "pull_kick", label: "Pull Kick", short: "Pull Kick" },
  { key: "push_kick", label: "Push Kick", short: "Push Kick" },
  { key: "five_bar", label: "5-Bar Shot", short: "5-Bar" },
  { key: "clearance", label: "Gol de Portería", short: "Portería" },
  { key: "poop", label: "💩", short: "💩" },
  { key: "own_goal", label: "Autogol Rival", short: "Autogol" },
]);

/**
 * Tiros históricos que ya no existen → categoría válida (0 goles fuera del conteo):
 * "normal" (tiro regular sin técnica) y cualquier valor vacío o desconocido cuentan
 * como Push Shot, el tiro frontal básico. "goalie" es sinónimo de Gol de Portería.
 */
const VALID = new Set(SHOT_AXES.map((a) => a.key));
export function canonicalShot(type) {
  if (type === "goalie") return "clearance";
  return VALID.has(type) ? type : "push";
}

/**
 * Método del Resto Mayor (Hamilton): porcentajes enteros que SIEMPRE suman 100.
 * Se reparte el piso de cada valor y los puntos sobrantes van a los restos mayores.
 */
export function largestRemainder(counts, total = counts.reduce((s, n) => s + n, 0)) {
  if (!total) return counts.map(() => 0);
  const raw = counts.map((n) => (n * 100) / total);
  const out = raw.map(Math.floor);
  let left = 100 - out.reduce((s, n) => s + n, 0);
  raw.map((v, i) => [v - Math.floor(v), i])
    .sort((x, y) => y[0] - x[0] || counts[y[1]] - counts[x[1]] || x[1] - y[1])
    .forEach(([, i]) => { if (left > 0 && counts[i] > 0) { out[i] += 1; left -= 1; } });
  return out;
}

function escapeHTML(value) {
  return String(value ?? "").replace(/[&<>"']/g, (c) => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]
  ));
}

async function pagedSelect(build) {
  const out = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await build().range(from, from + 999);
    if (error) throw error;
    out.push(...(data || []));
    if (!data || data.length < 1000) return out;
  }
}

/**
 * Todos los goles confirmados A FAVOR del jugador, sin excluir ninguno:
 *  · los que anotó él (cada tipo de tiro), y
 *  · los autogoles del rival que sumaron para su equipo ("Autogol Rival").
 * El 100% del desglose = la totalidad de esos goles.
 */
export async function fetchShotDNA(userId) {
  if (!userId) return null;
  try {
    const [own, parts] = await Promise.all([
      pagedSelect(() => supabase.from("match_goals").select("shot_type").eq("scored_by", userId).neq("shot_type", "own_goal")),
      pagedSelect(() => supabase.from("match_participants").select("match_id, team").eq("player_id", userId)),
    ]);
    // Autogoles del rival que beneficiaron a su equipo (match_goals.team = equipo favorecido)
    const teamOf = Object.fromEntries(parts.map((p) => [p.match_id, p.team]));
    const ids = Object.keys(teamOf);
    let rivalOwnGoals = 0;
    for (let i = 0; i < ids.length; i += 150) {
      const chunk = ids.slice(i, i + 150);
      const rows = await pagedSelect(() => supabase.from("match_goals").select("match_id, team").eq("shot_type", "own_goal").in("match_id", chunk));
      rivalOwnGoals += rows.filter((g) => g.team === teamOf[g.match_id]).length;
    }
    const counts = Object.fromEntries(SHOT_AXES.map((a) => [a.key, 0]));
    own.forEach((g) => { counts[canonicalShot(g.shot_type)] += 1; });
    counts.own_goal += rivalOwnGoals;
    const values = SHOT_AXES.map((a) => counts[a.key]);
    const total = values.reduce((s, n) => s + n, 0);
    const pcts = largestRemainder(values, total);
    return { total, axes: SHOT_AXES.map((a, i) => ({ ...a, count: values[i], pct: pcts[i] })) };
  } catch {
    return null;
  }
}
/** Escala "bonita": 25 / 50 / 75 / 100 según el valor máximo. */
function niceMax(maxPct) {
  return [25, 50, 75, 100].find((v) => maxPct <= v) || 100;
}

export function renderShotRadar(container, dna) {
  if (!dna || !dna.total) {
    container.innerHTML = `
      <div class="radar-empty">
        <span class="status-badge">Pretemporada</span>
        <p class="muted">Tu ADN ofensivo aparece cuando tengas goles confirmados.</p>
      </div>`;
    return;
  }

  const size = 260;
  const c = size / 2;
  const r = 84;
  const n = dna.axes.length;
  const max = niceMax(Math.max(...dna.axes.map((a) => a.pct), 1));
  const angle = (i) => -Math.PI / 2 + (i * 2 * Math.PI) / n;
  const point = (i, value) => {
    const k = (value / max) * r;
    return [c + Math.cos(angle(i)) * k, c + Math.sin(angle(i)) * k];
  };

  const rings = [0.25, 0.5, 0.75, 1].map((f) => {
    const pts = dna.axes.map((_, i) => point(i, max * f).map((v) => v.toFixed(1)).join(",")).join(" ");
    return `<polygon points="${pts}" class="radar-ring"/>`;
  }).join("");
  const spokes = dna.axes.map((_, i) => {
    const [x, y] = point(i, max);
    return `<line x1="${c}" y1="${c}" x2="${x.toFixed(1)}" y2="${y.toFixed(1)}" class="radar-spoke"/>`;
  }).join("");
  const shape = dna.axes.map((a, i) => point(i, a.pct).map((v) => v.toFixed(1)).join(",")).join(" ");

  const labels = dna.axes.map((a, i) => {
    const [x, y] = point(i, max * 1.22);
    const anchor = Math.abs(x - c) < 6 ? "middle" : x > c ? "start" : "end";
    const dy = y < c - r * 0.9 ? -6 : y > c + r * 0.9 ? 6 : 0; // separa un poco arriba/abajo
    return `<text x="${x.toFixed(1)}" y="${(y + dy).toFixed(1)}" text-anchor="${anchor}" class="radar-label${a.count ? "" : " is-zero"}">
              <tspan class="radar-label-name">${escapeHTML(a.short)}</tspan>
              <tspan x="${x.toFixed(1)}" dy="12" class="radar-label-val">${a.pct}%</tspan>
            </text>`;
  }).join("");

  // Vértices: marcador visible de 8px + objetivo invisible de 28px para tocar o pasar el cursor
  const dots = dna.axes.map((a, i) => {
    const [x, y] = point(i, a.pct);
    return `<g class="radar-vertex" tabindex="0" role="img" aria-label="${escapeHTML(a.label)}: ${a.count} goles (${a.pct}%)">
              <title>${escapeHTML(a.label)}: ${a.count} goles · ${a.pct}%</title>
              <circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="14" class="radar-hit"/>
              <circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="4" class="radar-dot"/>
            </g>`;
  }).join("");

  // Desglose ordenado: barras horizontales (lectura exacta de cada tiro)
  const ranked = dna.axes.slice().sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
  const top = Math.max(...ranked.map((a) => a.count), 1);
  const breakdown = ranked.map((a) => `
    <li class="shot-bar${a.count ? "" : " is-zero"}">
      <span class="shot-bar-name">${escapeHTML(a.label)}</span>
      <span class="shot-bar-track" aria-hidden="true"><span class="shot-bar-fill" style="transform: scaleX(${(a.count / top).toFixed(3)})"></span></span>
      <span class="shot-bar-val">${a.count} <small>${a.pct}%</small></span>
    </li>`).join("");

  container.innerHTML = `
    <figure class="radar">
      <svg viewBox="-82 -20 ${size + 164} ${size + 40}" class="radar-svg" role="group" aria-label="Radar de estilo de tiro">
        <g class="radar-grid">${rings}${spokes}</g>
        <polygon points="${shape}" class="radar-shape"/>
        ${labels}
        ${dots}
        <text x="${c + 5}" y="${c - r + 11}" text-anchor="start" class="radar-scale">${max}%</text>
      </svg>
      <figcaption class="radar-caption">${dna.total} goles confirmados a favor · el desglose suma exactamente 100%</figcaption>
      <ol class="shot-breakdown" aria-label="Desglose de goles por tipo de tiro">${breakdown}</ol>
    </figure>`;
}
