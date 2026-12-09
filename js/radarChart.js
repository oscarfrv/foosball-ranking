import { supabase } from "./supabaseClient.js?v=6.0";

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
  { key: "pin", label: "Pin Shot", short: "Pin" },
  { key: "bank", label: "Bank Shot", short: "Bank" },
  { key: "clearance", label: "Gol de Portería", short: "Portería" },
  { key: "pull_kick", label: "Pull Kick", short: "Pull Kick" },
  { key: "push_kick", label: "Push Kick", short: "Push Kick" },
  { key: "five_bar", label: "5-Bar Shot", short: "5-Bar" },
  { key: "poop", label: "💩", short: "💩" },
]);

function escapeHTML(value) {
  return String(value ?? "").replace(/[&<>"']/g, (c) => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]
  ));
}

/** Goles confirmados del jugador por tipo de tiro (los Own Goals no cuentan). */
export async function fetchShotDNA(userId) {
  if (!userId) return null;
  const { data, error } = await supabase
    .from("match_goals")
    .select("shot_type")
    .eq("scored_by", userId);
  if (error) return null;
  const goals = (data || []).filter((g) => g.shot_type !== "own_goal");
  const total = goals.length;
  const counts = Object.fromEntries(SHOT_AXES.map((a) => [a.key, goals.filter((g) => g.shot_type === a.key).length]));
  return {
    total,
    // Tiros que ya no existen (p. ej. el "Regular" histórico): cuentan en el total, no en el radar
    others: total - Object.values(counts).reduce((s, n) => s + n, 0),
    axes: SHOT_AXES.map((a) => ({ ...a, count: counts[a.key], pct: total ? Math.round((counts[a.key] / total) * 100) : 0 })),
  };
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
      <figcaption class="radar-caption">${dna.total} goles confirmados${dna.others ? ` · ${dna.others} de tiros históricos fuera del radar` : ""}</figcaption>
      <ol class="shot-breakdown" aria-label="Desglose de goles por tipo de tiro">${breakdown}</ol>
    </figure>`;
}
