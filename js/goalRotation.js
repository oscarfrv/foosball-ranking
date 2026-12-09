import { renderAvatarBadge } from "./avatarRenderer.js?v=7.0";

/* =========================================================
   ROTACIÓN POR GOL (1v1 y 2v2)
   - Fila ordenada de jugadores (1v1) o duplas (2v2); mínimo 3.
   - Cada gol suma +1 al jugador/dupla que anotó.
   - REGLA CLAVE: quien ANOTA sale de la mesa al final de la fila y entra el
     siguiente en turno por ese lado; quien RECIBE el gol se queda.
   - Gana el primero en llegar a la meta de goles acumulados.
   El estado es inmutable (cada gol devuelve uno nuevo) → deshacer es exacto.
   ========================================================= */

export const ROTATION_MIN = 3;
const STORE_KEY = (uid) => `f247.rotation.${uid || "anon"}`;

function escapeHTML(value) {
  return String(value ?? "").replace(/[&<>"']/g, (c) => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]
  ));
}
const shortName = (p) => p?.nickname || String(p?.full_name || "").split(/\s+/)[0] || `@${p?.username ?? "?"}`;
export const entryLabel = (e) => e.players.map(shortName).join(" & ");

/**
 * @param {{ entries: Array<{ players: Array }>, target: number, mode: "1v1"|"2v2" }} cfg
 *        entries en el orden de entrada a la mesa (los 2 primeros abren)
 */
export function createRotation({ entries, target, mode }) {
  if (entries.length < ROTATION_MIN) throw new Error(`La Rotación por Gol necesita al menos ${ROTATION_MIN} ${mode === "2v2" ? "duplas" : "jugadores"}.`);
  const list = entries.map((e, i) => ({ id: `e${i}`, players: e.players, points: 0 }));
  return {
    mode,
    target,
    entries: list,
    table: { A: list[0].id, B: list[1].id },
    queue: list.slice(2).map((e) => e.id),
    goals: [], // { side, scorer, receiver, at }
    winner: null,
    startedAt: new Date().toISOString(),
    toss: null,
  };
}

export const entryById = (rot, id) => rot.entries.find((e) => e.id === id);

/** Gol del lado `side` ("A" | "B"). Devuelve el NUEVO estado. */
export function scoreGoal(rot, side) {
  if (rot.winner) return rot;
  const next = structuredClone(rot);
  const other = side === "A" ? "B" : "A";
  const scorerId = next.table[side];
  const scorer = entryById(next, scorerId);
  scorer.points += 1;
  next.goals.push({ side, scorer: scorerId, receiver: next.table[other], at: new Date().toISOString() });
  if (scorer.points >= next.target) {
    next.winner = scorerId; // se acabó: el ganador no rota
    return next;
  }
  // Quien anotó cede su lugar y va al final de la fila; entra el siguiente por su lado
  next.queue.push(scorerId);
  next.table[side] = next.queue.shift();
  return next;
}

/** Clasificación en vivo: puntos desc; empate → quien llegó antes a ese puntaje. */
export function rotationTable(rot) {
  const reachedAt = (id, pts) => {
    let n = 0;
    for (let i = 0; i < rot.goals.length; i++) if (rot.goals[i].scorer === id && ++n === pts) return i;
    return Infinity;
  };
  return rot.entries
    .map((e) => ({ ...e, onTable: rot.table.A === e.id || rot.table.B === e.id, queuePos: rot.queue.indexOf(e.id) }))
    .sort((a, b) => b.points - a.points || reachedAt(a.id, a.points) - reachedAt(b.id, b.points));
}

/* ---------- Persistencia local (sobrevive a recargas) ---------- */
export function saveRotation(uid, data) {
  try { localStorage.setItem(STORE_KEY(uid), JSON.stringify(data)); } catch { /* sin espacio */ }
}
export function loadRotation(uid) {
  try { return JSON.parse(localStorage.getItem(STORE_KEY(uid)) || "null"); } catch { return null; }
}
export function clearRotation(uid) {
  try { localStorage.removeItem(STORE_KEY(uid)); } catch { /* nada */ }
}

/* ---------- Render ---------- */
function side(rot, s) {
  const e = entryById(rot, rot.table[s]);
  return `
    <section class="rot-side rot-side--${s.toLowerCase()}" aria-label="Lado ${s}">
      <p class="rot-side-tag">Lado ${s}</p>
      <div class="rot-figs">${e.players.map((p) => renderAvatarBadge(p, 44)).join("")}</div>
      <h3 class="rot-name" title="${escapeHTML(entryLabel(e))}">${escapeHTML(entryLabel(e))}</h3>
      <output class="rot-points" aria-label="Goles acumulados">${e.points}</output>
      <button class="rot-goal-btn press" type="button" data-rot-goal="${s}" ${rot.winner ? "disabled" : ""} aria-label="Gol de ${escapeHTML(entryLabel(e))}">+1 Gol</button>
    </section>`;
}

export function renderRotation(container, rot) {
  const nextUp = rot.queue.length ? entryById(rot, rot.queue[0]) : null;
  const rows = rotationTable(rot).map((e, i) => `
    <li class="rot-row${e.onTable ? " is-on" : ""}${rot.winner === e.id ? " is-winner" : ""}">
      <span class="rot-pos">${i + 1}</span>
      <span class="rot-row-name">${e.players.map((p) => renderAvatarBadge(p, 28)).join("")}<b title="${escapeHTML(entryLabel(e))}">${escapeHTML(entryLabel(e))}</b></span>
      <span class="rot-state">${rot.winner === e.id ? "🏆" : e.onTable ? "En mesa" : `Fila #${e.queuePos + 1}`}</span>
      <span class="rot-row-pts"><b>${e.points}</b>/${rot.target}</span>
    </li>`).join("");
  container.innerHTML = `
    <div class="rot-table">${side(rot, "A")}<span class="rot-vs" aria-hidden="true">VS</span>${side(rot, "B")}</div>
    <p class="rot-next" aria-live="polite">${rot.winner ? "Rotación terminada" : nextUp ? `Siguiente en entrar: <b>${escapeHTML(entryLabel(nextUp))}</b>` : ""}</p>
    <p class="rot-rule">Quien anota sale de la mesa al final de la fila · quien recibe el gol se queda.</p>
    <h3 class="rule-title">Tabla de la rotación</h3>
    <ol class="rot-standings">${rows}</ol>`;
}
