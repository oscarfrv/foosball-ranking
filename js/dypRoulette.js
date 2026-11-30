import { renderAvatarBadge } from "./avatarRenderer.js";

/* =========================================================
   DYP · Draw Your Partner
   - Pase de lista (solo jugadores presentes en la mesa)
   - Ruleta en <canvas> con desaceleración física y "clic" de aguja
   - Sorteo secuencial: compañero del Retador → compañero del Rival
   - Sorteo de rondas completas para torneos Monster DYP
   ========================================================= */

export const DYP_MIN_PLAYERS = 4;

const WHEEL_COLORS = ["#0B192C", "#2563EB", "#1E293B", "#0284C7", "#334155", "#1D4ED8", "#0F172A", "#0369A1"];

function escapeHTML(value) {
  return String(value ?? "").replace(/[&<>"']/g, (c) => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]
  ));
}

const shortName = (p) => p?.nickname || String(p?.full_name || "").split(/\s+/)[0] || `@${p?.username ?? "?"}`;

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
 * Lista de presentes con chips táctiles.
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
          <button class="ci-chip${on ? " is-on" : ""}${isLocked ? " is-locked" : ""}" type="button" data-checkin="${p.id}" aria-pressed="${on}" ${isLocked ? "aria-disabled=\"true\"" : ""}>
            ${renderAvatarBadge(p, 34)}
            <span class="ci-name">${escapeHTML(shortName(p))}${isLocked ? `<small>${escapeHTML(lockedLabel[p.id] || "Capitán")}</small>` : ""}</span>
            <span class="ci-tick" aria-hidden="true">${on ? "✓" : "+"}</span>
          </button>`;
      }).join("")
    : `<p class="muted">Ningún jugador coincide.</p>`;
}

/* =========================================================
   RULETA
   ========================================================= */

export class DypRoulette {
  /** @param {HTMLCanvasElement} canvas */
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.players = [];
    this.rotation = -Math.PI / 2;
    this.spinning = false;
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
    this.players = players.slice();
    this.highlight = -1;
    this.draw();
  }

  segmentAngle() {
    return (Math.PI * 2) / Math.max(1, this.players.length);
  }

  /** Índice del segmento bajo la aguja (arriba). */
  indexAtPointer(rotation = this.rotation) {
    const n = this.players.length;
    if (!n) return -1;
    const seg = this.segmentAngle();
    const a = ((-Math.PI / 2 - rotation) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2);
    return Math.floor(a / seg) % n;
  }

  draw() {
    const { ctx } = this;
    const s = this.size;
    const c = s / 2;
    const r = c - 8;
    ctx.clearRect(0, 0, s, s);

    // Aro exterior
    ctx.beginPath();
    ctx.arc(c, c, r + 6, 0, Math.PI * 2);
    ctx.fillStyle = "#0B192C";
    ctx.fill();

    const n = this.players.length;
    if (!n) {
      ctx.beginPath();
      ctx.arc(c, c, r, 0, Math.PI * 2);
      ctx.fillStyle = "#E2E8F0";
      ctx.fill();
      return;
    }
    const seg = this.segmentAngle();

    this.players.forEach((p, i) => {
      const start = this.rotation + i * seg;
      ctx.beginPath();
      ctx.moveTo(c, c);
      ctx.arc(c, c, r, start, start + seg);
      ctx.closePath();
      ctx.fillStyle = i === this.highlight ? "#16A34A" : WHEEL_COLORS[i % WHEEL_COLORS.length];
      ctx.fill();
      ctx.strokeStyle = "rgba(255,255,255,.18)";
      ctx.lineWidth = 1;
      ctx.stroke();

      // Nombre a lo largo del radio
      ctx.save();
      ctx.translate(c, c);
      ctx.rotate(start + seg / 2);
      ctx.textAlign = "right";
      ctx.textBaseline = "middle";
      ctx.fillStyle = "#FFFFFF";
      const fontSize = Math.max(11, Math.min(17, (r * seg) / 3.2));
      ctx.font = `800 ${fontSize}px "Barlow Condensed", "Arial Narrow", sans-serif`;
      const label = p.label.length > 14 ? `${p.label.slice(0, 13)}…` : p.label;
      ctx.fillText(label.toUpperCase(), r - 14, 0);
      ctx.restore();
    });

    // Marcas de división en el aro
    for (let i = 0; i < n; i++) {
      const a = this.rotation + i * seg;
      ctx.beginPath();
      ctx.moveTo(c + Math.cos(a) * (r - 2), c + Math.sin(a) * (r - 2));
      ctx.lineTo(c + Math.cos(a) * (r + 5), c + Math.sin(a) * (r + 5));
      ctx.strokeStyle = "#E5E7EB";
      ctx.lineWidth = 2;
      ctx.stroke();
    }

    // Buje central
    ctx.beginPath();
    ctx.arc(c, c, r * 0.17, 0, Math.PI * 2);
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
   * Física: desaceleración cúbica de salida (rápido → lento).
   * @returns {Promise<number>} índice ganador
   */
  spin(targetIndex = secureRandomInt(this.players.length), { duration = 4600, sound = true } = {}) {
    if (this.spinning || !this.players.length) return Promise.resolve(-1);
    this.spinning = true;
    this.highlight = -1;

    const seg = this.segmentAngle();
    const jitter = (secureRandomInt(1000) / 1000 - 0.5) * seg * 0.7; // no siempre en el centro exacto
    const base = -Math.PI / 2 - (targetIndex + 0.5) * seg + jitter;
    const turns = 5 + secureRandomInt(3);
    let final = base;
    while (final < this.rotation + turns * Math.PI * 2) final += Math.PI * 2;

    const start = this.rotation;
    const t0 = performance.now();
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const total = reduced ? 400 : duration;
    let lastIdx = this.indexAtPointer();

    return new Promise((resolve) => {
      const frame = (now) => {
        const t = Math.min(1, (now - t0) / total);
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
          this.rotation = final % (Math.PI * 2);
          this.highlight = this.indexAtPointer();
          this.draw();
          this.spinning = false;
          resolve(this.highlight);
        }
      };
      requestAnimationFrame(frame);
    });
  }
}

/* =========================================================
   ALINEACIONES
   ========================================================= */

/** Alineación lista para el marcador 2v2 (matchEngine/startMatch). */
export function exportLineup({ captainA, partnerA, captainB, partnerB }) {
  return {
    modality: "2v2",
    isDyp: true,
    teamA: [captainA, partnerA],
    teamB: [captainB, partnerB],
  };
}

/**
 * Ronda de torneo Monster DYP: parejas al azar entre los presentes.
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
