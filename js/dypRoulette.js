import { renderAvatarBadge } from "./avatarRenderer.js?v=7.0";

/* =========================================================
   DYP · Draw Your Partner — sorteo TOTAL, sin capitanes
   - Pase de lista: todos los presentes entran al pozo como iguales
   - Ruleta en <canvas> con desaceleración física y "clic" de aguja
   - 4 giros sucesivos: A1 → B1 → A2 → B2; cada elegido sale de la ruleta
     (su segmento se encoge hasta desaparecer y el resto se reparte el círculo)
   - Sorteo de rondas completas para torneos Monster DYP
   ========================================================= */

export const DYP_MIN_PLAYERS = 4;

const WHEEL_COLORS = ["#0B192C", "#2563EB", "#1E293B", "#0284C7", "#334155", "#1D4ED8", "#0F172A", "#0369A1"];
const TAU = Math.PI * 2;

function escapeHTML(value) {
  return String(value ?? "").replace(/[&<>"']/g, (c) => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]
  ));
}

const shortName = (p) => p?.nickname || String(p?.full_name || "").split(/\s+/)[0] || `@${p?.username ?? "?"}`;
const reducedMotion = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/* ---------- Azar justo (crypto, sin sesgo de módulo) ---------- */
export function secureRandomInt(n) {
  if (n <= 1) return 0;
  const max = Math.floor(0xffffffff / n) * n;
  const buf = new Uint32Array(1);
  do { crypto.getRandomValues(buf); } while (buf[0] >= max);
  return buf[0] % n;
}

export function secureShuffle(list) {
  const a = list.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = secureRandomInt(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/* =========================================================
   PASE DE LISTA
   ========================================================= */

/**
 * Lista de presentes con casillas táctiles.
 * @param {HTMLElement} container
 * @param {Array} players     perfiles
 * @param {Set<string>} selected ids marcados
 * @param {{ locked?: string[], query?: string, lockedLabel?: object }} opts
 */
export function renderCheckinList(container, players, selected, { locked = [], query = "", lockedLabel = {} } = {}) {
  const q = query.trim().toLowerCase();
  const list = players.filter((p) => !q || [p.full_name, p.nickname, p.username].some((v) => String(v || "").toLowerCase().includes(q)));
  container.innerHTML = list.length
    ? list.map((p) => {
        const on = selected.has(p.id);
        const isLocked = locked.includes(p.id);
        return `
          <button class="ci-chip${on ? " is-on" : ""}${isLocked ? " is-locked" : ""}" type="button" data-checkin="${p.id}" aria-pressed="${on}" title="${escapeHTML(p.full_name)}" ${isLocked ? "aria-disabled=\"true\"" : ""}>
            ${renderAvatarBadge(p, 34)}
            <span class="ci-name">${escapeHTML(shortName(p))}${isLocked && lockedLabel[p.id] ? `<small>${escapeHTML(lockedLabel[p.id])}</small>` : ""}</span>
            <span class="ci-tick" aria-hidden="true">${on ? "✓" : "+"}</span>
          </button>`;
      }).join("")
    : `<p class="muted">Ningún jugador coincide.</p>`;
}

/* =========================================================
   MOTOR DEL SORTEO 1 A 1 (A1 → B1 → A2 → B2)
   ========================================================= */

/** Orden oficial de los 4 giros: se alternan los equipos para que nadie arranque con ventaja. */
export const DYP_DRAW_ORDER = Object.freeze([
  { key: "a1", team: "A", slot: 0, label: "Equipo A · Jugador 1" },
  { key: "b1", team: "B", slot: 0, label: "Equipo B · Jugador 1" },
  { key: "a2", team: "A", slot: 1, label: "Equipo A · Jugador 2" },
  { key: "b2", team: "B", slot: 1, label: "Equipo B · Jugador 2" },
]);

/** Sorteo nuevo: todos los presentes en el pozo, ningún cupo asignado. */
export function createDypDraw(pool) {
  return { pool: pool.slice(), picks: [] };
}

/** Siguiente cupo a sortear (o null si ya están los 4). */
export const nextDrawStep = (draw) => DYP_DRAW_ORDER[draw.picks.length] || null;

/** Jugadores que siguen en la ruleta. */
export function remainingPool(draw) {
  const taken = new Set(draw.picks.map((p) => p.id));
  return draw.pool.filter((p) => !taken.has(p.id));
}

/** Jugador asignado a un cupo ("a1", "b1", "a2", "b2"). */
export function pickFor(draw, key) {
  const i = DYP_DRAW_ORDER.findIndex((s) => s.key === key);
  return draw.picks[i] || null;
}

export const isDrawComplete = (draw) => draw.picks.length === DYP_DRAW_ORDER.length;

/** Registra al elegido en el cupo que toca. */
export function assignNext(draw, player) {
  if (isDrawComplete(draw) || !player) return null;
  draw.picks.push(player);
  return DYP_DRAW_ORDER[draw.picks.length - 1];
}

/**
 * Alineación lista para el marcador 2v2 (matchEngine/startMatch).
 * Con `orientFor`, si ese jugador cayó en el Equipo B se invierten los lados
 * (los retos exigen que quien registra sea el Retador · Equipo A). El sorteo no cambia:
 * las duplas son las mismas, solo se intercambia el color de la camiseta.
 */
export function exportLineup(draw, { orientFor = null } = {}) {
  const teamA = [pickFor(draw, "a1"), pickFor(draw, "a2")];
  const teamB = [pickFor(draw, "b1"), pickFor(draw, "b2")];
  const swapped = Boolean(orientFor) && teamB.some((p) => p?.id === orientFor);
  return {
    modality: "2v2",
    isDyp: true,
    teamA: swapped ? teamB : teamA,
    teamB: swapped ? teamA : teamB,
    swapped,
  };
}

/* =========================================================
   RULETA (canvas)
   ========================================================= */

export class DypRoulette {
  /** @param {HTMLCanvasElement} canvas */
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.players = []; // [{ id, label, weight }]
    this.rotation = -Math.PI / 2;
    this.spinning = false;
    this.animating = false;
    this.highlight = -1;
    this.audio = null;
    this.resize();
  }

  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const size = Math.max(220, Math.round(this.canvas.clientWidth || 320));
    this.size = size;
    this.canvas.width = size * dpr;
    this.canvas.height = size * dpr;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.draw();
  }

  /** @param {Array<{id:string, label:string}>} players */
  setPlayers(players) {
    this.players = players.map((p) => ({ ...p, weight: 1 }));
    this.highlight = -1;
    this.draw();
  }

  get busy() {
    return this.spinning || this.animating;
  }

  totalWeight() {
    return this.players.reduce((s, p) => s + p.weight, 0) || 1;
  }

  /** Ángulos [inicio, fin] de cada segmento, proporcionales a su peso. */
  segments(rotation = this.rotation) {
    const total = this.totalWeight();
    let acc = rotation;
    return this.players.map((p) => {
      const span = (p.weight / total) * TAU;
      const seg = [acc, acc + span];
      acc += span;
      return seg;
    });
  }

  /** Índice del segmento bajo la aguja (arriba). */
  indexAtPointer(rotation = this.rotation) {
    if (!this.players.length) return -1;
    const total = this.totalWeight();
    const a = ((-Math.PI / 2 - rotation) % TAU + TAU) % TAU;
    let acc = 0;
    for (let i = 0; i < this.players.length; i++) {
      acc += (this.players[i].weight / total) * TAU;
      if (a < acc) return i;
    }
    return this.players.length - 1;
  }

  draw() {
    const { ctx } = this;
    const s = this.size;
    const c = s / 2;
    const r = c - 8;
    ctx.clearRect(0, 0, s, s);

    // Aro exterior
    ctx.beginPath();
    ctx.arc(c, c, r + 6, 0, TAU);
    ctx.fillStyle = "#0B192C";
    ctx.fill();

    const n = this.players.length;
    if (!n) {
      ctx.beginPath();
      ctx.arc(c, c, r, 0, TAU);
      ctx.fillStyle = "#E2E8F0";
      ctx.fill();
      return;
    }
    const segs = this.segments();

    this.players.forEach((p, i) => {
      const [start, end] = segs[i];
      const span = end - start;
      if (span <= 0.0005) return;
      ctx.beginPath();
      ctx.moveTo(c, c);
      ctx.arc(c, c, r, start, end);
      ctx.closePath();
      ctx.fillStyle = i === this.highlight ? "#16A34A" : WHEEL_COLORS[(p.color ?? i) % WHEEL_COLORS.length];
      ctx.fill();
      if (n > 1) {
        ctx.strokeStyle = "rgba(255,255,255,.18)";
        ctx.lineWidth = 1;
        ctx.stroke();
      }

      // Nombre a lo largo del radio (se oculta cuando el segmento ya es demasiado fino)
      if (span < 0.16) return;
      ctx.save();
      ctx.translate(c, c);
      ctx.rotate(start + span / 2);
      ctx.textAlign = "right";
      ctx.textBaseline = "middle";
      ctx.fillStyle = "#FFFFFF";
      ctx.globalAlpha = Math.min(1, p.weight * 1.6);
      const fontSize = Math.max(11, Math.min(17, (r * Math.min(span, 1.2)) / 3.2));
      ctx.font = `800 ${fontSize}px "Barlow Condensed", "Arial Narrow", sans-serif`;
      const label = p.label.length > 14 ? `${p.label.slice(0, 13)}…` : p.label;
      ctx.fillText(label.toUpperCase(), r - 14, 0);
      ctx.restore();
    });

    // Marcas de división en el aro
    if (n > 1) {
      segs.forEach(([a]) => {
        ctx.beginPath();
        ctx.moveTo(c + Math.cos(a) * (r - 2), c + Math.sin(a) * (r - 2));
        ctx.lineTo(c + Math.cos(a) * (r + 5), c + Math.sin(a) * (r + 5));
        ctx.strokeStyle = "#E5E7EB";
        ctx.lineWidth = 2;
        ctx.stroke();
      });
    }

    // Buje central
    ctx.beginPath();
    ctx.arc(c, c, r * 0.17, 0, TAU);
    ctx.fillStyle = "#FFFFFF";
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = "#0B192C";
    ctx.stroke();
    ctx.fillStyle = "#0B192C";
    ctx.font = `800 ${Math.round(r * 0.11)}px "Barlow Condensed", sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("DYP", c, c + 1);
  }

  /** Sonido corto de "clic" (Web Audio; se crea tras un gesto del usuario). */
  tick() {
    try {
      this.audio ||= new (window.AudioContext || window.webkitAudioContext)();
      const t = this.audio.currentTime;
      const osc = this.audio.createOscillator();
      const gain = this.audio.createGain();
      osc.type = "square";
      osc.frequency.setValueAtTime(1400, t);
      gain.gain.setValueAtTime(0.05, t);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.03);
      osc.connect(gain).connect(this.audio.destination);
      osc.start(t);
      osc.stop(t + 0.035);
    } catch { /* sin audio */ }
  }

  /**
   * Gira y se detiene en un índice elegido al azar (o en `targetIndex`).
   * Física: desaceleración de salida (rápido → lento), aguja con clic por segmento.
   * @returns {Promise<number>} índice ganador
   */
  spin(targetIndex = secureRandomInt(this.players.length), { duration = 4600, sound = true } = {}) {
    if (this.busy || !this.players.length) return Promise.resolve(-1);
    this.spinning = true;
    this.highlight = -1;

    const total = this.totalWeight();
    const before = this.players.slice(0, targetIndex).reduce((s, p) => s + p.weight, 0);
    const span = (this.players[targetIndex].weight / total) * TAU;
    const jitter = (secureRandomInt(1000) / 1000 - 0.5) * span * 0.7; // no siempre en el centro exacto
    const base = -Math.PI / 2 - ((before / total) * TAU + span / 2) + jitter;
    const turns = 5 + secureRandomInt(3);
    let final = base;
    while (final < this.rotation + turns * TAU) final += TAU;

    const start = this.rotation;
    const t0 = performance.now();
    const reduced = reducedMotion();
    const time = reduced ? 400 : duration;
    let lastIdx = this.indexAtPointer();

    return new Promise((resolve) => {
      const frame = (now) => {
        const t = Math.min(1, (now - t0) / time);
        const eased = 1 - Math.pow(1 - t, 4); // easeOutQuart
        this.rotation = start + (final - start) * eased;
        const idx = this.indexAtPointer();
        if (idx !== lastIdx) {
          lastIdx = idx;
          if (sound && !reduced) this.tick();
          this.canvas.dispatchEvent(new CustomEvent("roulette:tick"));
        }
        this.draw();
        if (t < 1) {
          requestAnimationFrame(frame);
        } else {
          this.rotation = final % TAU;
          this.highlight = this.indexAtPointer();
          this.draw();
          this.spinning = false;
          resolve(this.highlight);
        }
      };
      requestAnimationFrame(frame);
    });
  }

  /**
   * Retira a un jugador de la ruleta: su segmento se encoge hasta 0 y los demás
   * se reparten el círculo (ease-out, ~520 ms; instantáneo con movimiento reducido).
   */
  removePlayer(id, { duration = 520 } = {}) {
    const idx = this.players.findIndex((p) => p.id === id);
    if (idx < 0) return Promise.resolve();
    // Colores estables: cada jugador conserva el suyo mientras la ruleta se reconfigura
    this.players.forEach((p, i) => { p.color ??= i; });
    const finish = () => {
      this.players.splice(this.players.findIndex((p) => p.id === id), 1);
      this.highlight = -1;
      this.animating = false;
      this.draw();
    };
    if (reducedMotion() || this.players.length === 1) {
      finish();
      return Promise.resolve();
    }
    this.animating = true;
    const target = this.players[idx];
    // Se mantiene fijo el centro del segmento que se va (bajo la aguja): los vecinos se cierran sobre él
    const centerOffset = () => {
      const total = this.totalWeight();
      const before = this.players.slice(0, idx).reduce((s, p) => s + p.weight, 0);
      return (before / total) * TAU + ((target.weight / total) * TAU) / 2;
    };
    const anchor = this.rotation + centerOffset();
    const t0 = performance.now();
    return new Promise((resolve) => {
      const frame = (now) => {
        const t = Math.min(1, (now - t0) / duration);
        target.weight = Math.pow(1 - t, 3); // 1 → 0 con salida rápida (easeOutCubic)
        this.rotation = anchor - centerOffset();
        this.highlight = idx;
        this.draw();
        if (t < 1) requestAnimationFrame(frame);
        else {
          finish();
          resolve();
        }
      };
      requestAnimationFrame(frame);
    });
  }
}

/* =========================================================
   ROTACIÓN COMPLETA (todos con todos)
   Cada pareja posible de presentes juega JUNTA al menos una vez, rotando
   compañeros y rivales. Con 4 jugadores: 3 partidos (AB–CD, AC–BD, AD–BC).
   Los descansos se reparten: en cada ronda juegan primero quienes menos han jugado.
   ========================================================= */
const pairKey = (x, y) => (x < y ? `${x}|${y}` : `${y}|${x}`);

/**
 * @param {string[]} ids  jugadores presentes (≥ 4)
 * @param {{ firstMatch?: {a:string[], b:string[]} }} opts  partido ya sorteado con la ruleta (va primero)
 * @returns {Array<Array<{a:string[], b:string[]}>>} rondas con sus partidos
 */
export function buildFullRotation(ids, { firstMatch = null } = {}) {
  const players = [...new Set(ids)];
  if (players.length < DYP_MIN_PLAYERS) return [];
  const left = new Set();
  for (let i = 0; i < players.length; i++) for (let j = i + 1; j < players.length; j++) left.add(pairKey(players[i], players[j]));
  const played = Object.fromEntries(players.map((p) => [p, 0]));
  const rounds = [];
  const take = (pair) => { left.delete(pairKey(pair[0], pair[1])); pair.forEach((p) => (played[p] += 1)); };

  if (firstMatch) {
    take(firstMatch.a);
    take(firstMatch.b);
    rounds.push([{ a: firstMatch.a.slice(), b: firstMatch.b.slice() }]);
  }

  let guard = 0;
  while (left.size && guard++ < 500) {
    const used = new Set();
    const round = [];
    const load = (pair) => played[pair[0]] + played[pair[1]];
    const candidates = secureShuffle([...left].map((k) => k.split("|"))).sort((x, y) => load(x) - load(y));
    const free = (pair) => !pair.some((p) => used.has(p));
    const disjoint = (p, q) => !p.some((x) => q.includes(x));

    for (const pair of candidates) {
      if (!free(pair) || !left.has(pairKey(pair[0], pair[1]))) continue;
      let other = candidates.find((q) => q !== pair && free(q) && disjoint(q, pair) && left.has(pairKey(q[0], q[1])));
      // Quedan parejas sueltas que no encajan entre sí: se completan con quienes menos jugaron
      if (!other && !round.length) {
        const rest = players.filter((p) => !used.has(p) && !pair.includes(p)).sort((x, y) => played[x] - played[y]);
        if (rest.length >= 2) other = [rest[0], rest[1]];
      }
      if (!other) continue;
      used.add(pair[0]); used.add(pair[1]); used.add(other[0]); used.add(other[1]);
      take(pair);
      take(other);
      // Lado A/B al azar: nadie es siempre "Equipo A"
      round.push(secureRandomInt(2) ? { a: pair, b: other } : { a: other, b: pair });
    }
    if (!round.length) break;
    rounds.push(round);
  }
  return rounds;
}

/** Total de partidos de una rotación completa (para avisar antes de empezar). */
export const rotationMatchCount = (rounds) => rounds.reduce((n, r) => n + r.length, 0);

/**
 * Clasificación individual de una sesión DYP: victorias > diferencia > goles a favor.
 * @param {Array<{a,b,result?:{winner:'A'|'B', scoreA, scoreB, goalsA, goalsB}}>} matches
 * @returns {{ table: Array<{id, played, won, gf, ga, gd}>, tie: string[]|null }}
 */
export function rotationStandings(ids, matches) {
  const rows = Object.fromEntries(ids.map((id) => [id, { id, played: 0, won: 0, gf: 0, ga: 0, gd: 0 }]));
  matches.filter((m) => m.result).forEach((m) => {
    const { winner, goalsA = 0, goalsB = 0 } = m.result;
    [["a", "A", goalsA, goalsB], ["b", "B", goalsB, goalsA]].forEach(([side, team, gf, ga]) => {
      m[side].forEach((id) => {
        const r = rows[id];
        if (!r) return;
        r.played += 1; r.gf += gf; r.ga += ga; r.gd = r.gf - r.ga;
        if (winner === team) r.won += 1;
      });
    });
  });
  const table = Object.values(rows).sort((x, y) => y.won - x.won || y.gd - x.gd || y.gf - x.gf);
  const [first, second] = table;
  const tie = first && second && first.won === second.won && first.gd === second.gd && first.gf === second.gf
    ? [first.id, second.id] : null;
  return { table, tie };
}

/* =========================================================
   TORNEO MONSTER DYP
   ========================================================= */

/**
 * Ronda de torneo Monster DYP: parejas al azar entre los presentes (sin capitanes).
 * Si sobran jugadores (n no múltiplo de 4), descansan quienes más han jugado.
 * @param {string[]} presentIds
 * @param {Object<string, number>} playedCount  partidos jugados por id (para rotar descansos)
 * @returns {{ matches: Array<{a:string[], b:string[]}>, resting: string[] }}
 */
export function buildDypRound(presentIds, playedCount = {}) {
  const shuffled = secureShuffle(presentIds);
  // Orden estable por partidos jugados (menos jugados primero); el barajado decide los empates
  const ordered = shuffled
    .map((id, i) => ({ id, i, played: playedCount[id] || 0 }))
    .sort((x, y) => x.played - y.played || x.i - y.i)
    .map((x) => x.id);
  const playable = Math.floor(ordered.length / 4) * 4;
  const playing = secureShuffle(ordered.slice(0, playable));
  const resting = ordered.slice(playable);

  const matches = [];
  for (let i = 0; i < playing.length; i += 4) {
    matches.push({ a: [playing[i], playing[i + 1]], b: [playing[i + 2], playing[i + 3]] });
  }
  return { matches, resting };
}
