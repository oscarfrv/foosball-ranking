import { supabase } from "./supabaseClient.js?v=8.2";
import { fetchProfilesMap } from "./rankings.js?v=8.2";
import { renderAvatarBadge } from "./avatarRenderer.js?v=8.2";
import { renderTitle } from "./economy.js?v=8.2";
import { renderReigningMotes } from "./trophies.js?v=8.2";
import { formatRemaining } from "./matchEngine.js?v=8.2";
import { isNetworkFailure } from "./offlineCache.js?v=8.2";

/* =========================================================
   GRAND MASTERS · circuito de élite privado
   - Gating total: quien no es miembro admitido NO recibe filas, nombres,
     puntos ni estructura de tabla (la RLS del servidor tampoco se los da).
   - Ranking por ELO GM (todos arrancan en 0), Fichas Moradas y Boosts VIP.
   - Cooldown anti-farming de 24 h validado en el servidor.
   ========================================================= */

export const GM_BOOSTS = Object.freeze([
  { id: "tier_leap", name: "Salto de Peldaño", en: "Tier Leap", cost: 50, icon: "⤴",
    desc: "Del #2 al #10: subes al puesto de arriba igualando su ELO GM. No aplica si ya eres #1." },
  { id: "elo_shield", name: "Blindaje de Honor", en: "ELO Shield", cost: 30, icon: "⛨",
    desc: "Tu siguiente derrota en serie GM no te quita ELO (no cubre abandonos)." },
  { id: "win_surge", name: "Furia del Gran Maestro", en: "Win Surge", cost: 40, icon: "✶",
    desc: "Duplica el ELO GM que ganes en tu siguiente victoria oficial." },
  { id: "clean_sweep", name: "Póker Inmaculado", en: "Clean Sweep", cost: 35, icon: "♠",
    desc: "Si ganas tu siguiente serie sin ceder sets (2–0 / 3–0): +20 ELO GM y recuperas 10 fichas." },
]);

/* ---------- Emblema legendario (SVG original) ----------
   Escudo-corona angulado en oro forjado, núcleo obsidiana, punta de lanza dorada
   y jugador de futbolito en acero pulido atravesado por su barra. */
let crestSeq = 0;
export function renderGrandMastersCrest(size = 40, { title = "Grand Masters" } = {}) {
  const id = `gmc${++crestSeq}`;
  const w = Math.round((size * 64) / 72);
  const a11y = title ? `role="img" aria-label="${title}"` : `aria-hidden="true"`;
  return `<svg class="gm-crest" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 72" width="${w}" height="${size}" ${a11y} focusable="false">
    <defs>
      <linearGradient id="${id}g" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stop-color="#FFF6B7"/><stop offset=".45" stop-color="#F59E0B"/><stop offset="1" stop-color="#92400E"/>
      </linearGradient>
      <linearGradient id="${id}e" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="#F8FAFC"/><stop offset="1" stop-color="#94A3B8"/>
      </linearGradient>
      <radialGradient id="${id}o" cx=".5" cy=".35" r=".7">
        <stop offset="0" stop-color="#1B2436"/><stop offset="1" stop-color="#090D16"/>
      </radialGradient>
    </defs>
    <path d="M32 4 L38 13 L50 9 L48 21 L60 25 L56 41 Q52 58 32 70 Q12 58 8 41 L4 25 L16 21 L14 9 L26 13 Z" fill="url(#${id}g)"/>
    <path d="M32 4 L26 13 L14 9 L16 21 L4 25 L8 41 Q9.5 47 13 52 L32 14 Z" fill="#FFF6B7" opacity=".28"/>
    <path d="M32 16 L47 23 L45.5 40 Q43 53 32 61 Q21 53 18.5 40 L17 23 Z" fill="url(#${id}o)" stroke="#92400E" stroke-width="1.2"/>
    <path d="M32 0 L36.5 10 L32 17 L27.5 10 Z" fill="url(#${id}g)" stroke="#92400E" stroke-width=".8"/>
    <rect x="9" y="37" width="46" height="3.6" rx="1.8" fill="url(#${id}e)"/>
    <circle cx="32" cy="27" r="4.6" fill="url(#${id}e)"/>
    <path d="M27.2 32.4 H36.8 Q39.5 32.4 39.5 35.2 V46 Q39.5 49.4 36.6 50.4 L35.6 56.5 H28.4 L27.4 50.4 Q24.5 49.4 24.5 46 V35.2 Q24.5 32.4 27.2 32.4 Z" fill="url(#${id}e)"/>
    <path d="M28.4 56.5 H35.6" stroke="#F59E0B" stroke-width="1.4" stroke-linecap="round"/>
  </svg>`;
}

function escapeHTML(value) {
  return String(value ?? "").replace(/[&<>"']/g, (c) => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]
  ));
}
const fmt = (n) => Number(n || 0).toLocaleString("es");
const shortName = (p) => p?.nickname || String(p?.full_name || "").split(/\s+/)[0] || `@${p?.username ?? "?"}`;

function friendlyGmError(error, fallback) {
  const msg = error?.message || "";
  const retry = msg.match(/gm_retry_later:(\d+)/);
  if (retry) {
    const date = new Date(Number(retry[1]) * 1000).toLocaleDateString("es", { day: "numeric", month: "long" });
    return new Error(`Tu solicitud no fue admitida. Podrás volver a enviarla a partir del ${date}.`);
  }
  const map = {
    gm_not_member: "Solo los miembros admitidos de Grand Masters pueden hacer esto.",
    insufficient_purple: "No tienes Fichas Moradas suficientes.",
    already_first: "Ya eres el #1: el Salto de Peldaño no aplica.",
    leap_top10_only: "El Salto de Peldaño solo funciona del puesto #2 al #10.",
    boost_already_active: "Ese boost ya está activo en tu inventario.",
    unknown_boost: "Ese boost no existe.",
    not_admin: "Solo el administrador puede gestionar Grand Masters.",
    unknown_player: "Ese jugador ya no existe.",
    not_authenticated: "Tu sesión expiró. Vuelve a iniciar sesión.",
  };
  const key = Object.keys(map).find((k) => msg.includes(k));
  if (key) return new Error(map[key]);
  if (["PGRST202", "PGRST205", "42P01", "42883"].includes(error?.code)) return new Error("Falta ejecutar supabase/update_v5.sql en Supabase.");
  if (isNetworkFailure(error)) return new Error("Sin conexión. Inténtalo cuando vuelva la señal.");
  return new Error(fallback);
}

/* ---------- Datos ---------- */

/**
 * Estado del usuario en el circuito.
 * @returns {Promise<{available:boolean, row:object|null}>}
 */
export async function fetchMyGm(userId) {
  if (!userId) return { available: false, row: null };
  const { data, error } = await supabase
    .from("grand_masters_members")
    .select("user_id, status, gm_elo, purple_coins, active_boosts, gm_wins, gm_losses, requested_at, decided_at, joined_at")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) {
    if (isNetworkFailure(error)) throw error;
    return { available: false, row: null }; // migración no instalada
  }
  return { available: true, row: data || null };
}

export const gmApproved = (gm) => gm?.row?.status === "approved";

export async function requestGmEntry() {
  const { data, error } = await supabase.rpc("request_gm_entry");
  if (error) throw friendlyGmError(error, "No se pudo enviar la solicitud.");
  return data;
}

/** Orden oficial (idéntico al del servidor para el Salto de Peldaño). */
function rankOrder(a, b) {
  return (b.gm_elo - a.gm_elo)
    || (Date.parse(b.rank_boost_at || 0) - Date.parse(a.rank_boost_at || 0))
    || (Date.parse(a.joined_at || 0) - Date.parse(b.joined_at || 0))
    || String(a.user_id).localeCompare(String(b.user_id));
}

/** Ranking del circuito (la RLS solo lo entrega a miembros admitidos). */
export async function fetchGmRanking() {
  const [profiles, { data, error }] = await Promise.all([
    fetchProfilesMap(),
    supabase
      .from("grand_masters_members")
      .select("user_id, gm_elo, gm_wins, gm_losses, rank_boost_at, joined_at")
      .eq("status", "approved"),
  ]);
  if (error) throw friendlyGmError(error, "No se pudo cargar el ranking de Grand Masters.");
  return (data || [])
    .filter((r) => profiles[r.user_id])
    .sort(rankOrder)
    .map((r, i) => ({ ...r, position: i + 1, player: profiles[r.user_id] }));
}

/** Ids de los miembros admitidos (para armar retos del circuito). */
export async function fetchGmMemberIds() {
  const { data, error } = await supabase.from("grand_masters_members").select("user_id").eq("status", "approved");
  if (error) throw friendlyGmError(error, "No se pudo cargar el circuito.");
  return new Set((data || []).map((r) => r.user_id));
}

/** Últimas series del circuito (solo visibles para miembros por RLS). */
export async function fetchRecentGmSeries(limit = 5) {
  const { data, error } = await supabase
    .from("matches")
    .select("id, modality, series_format, score_team_a, score_team_b, winner_team, set_scores, team_a_ids, team_b_ids, finished_at, is_forfeit, gm_result")
    .eq("is_grand_masters", true)
    .eq("status", "finished")
    .order("finished_at", { ascending: false })
    .limit(limit);
  if (error) return [];
  return data || [];
}

/**
 * Cooldown anti-farming del cruce (lo valida de nuevo el servidor al crear el reto).
 * @returns {Promise<{allowed:boolean, recent:number, remaining_seconds?:number}>}
 */
export async function fetchGmPairStatus(teamAIds, teamBIds) {
  const { data, error } = await supabase.rpc("gm_pair_status", { p_team_a: teamAIds, p_team_b: teamBIds });
  if (error) throw friendlyGmError(error, "No se pudo verificar el cooldown.");
  return data || { allowed: true, recent: 0 };
}

export async function buyGmBoost(boostId) {
  const { data, error } = await supabase.rpc("buy_gm_boost", { p_boost_id: boostId });
  if (error) throw friendlyGmError(error, "No se pudo comprar el boost.");
  return data;
}

/* ---------- Admin ---------- */

export async function fetchGmAdmin() {
  const [profiles, { data, error }] = await Promise.all([
    fetchProfilesMap(),
    supabase.from("grand_masters_members").select("user_id, status, gm_elo, purple_coins, requested_at, decided_at, joined_at"),
  ]);
  if (error) throw friendlyGmError(error, "No se pudo cargar la moderación de Grand Masters.");
  const rows = (data || []).filter((r) => profiles[r.user_id]).map((r) => ({ ...r, player: profiles[r.user_id] }));
  return {
    pending: rows.filter((r) => r.status === "pending").sort((a, b) => Date.parse(a.requested_at) - Date.parse(b.requested_at)),
    members: rows.filter((r) => r.status === "approved").sort((a, b) => b.gm_elo - a.gm_elo),
    profiles,
    ids: new Set(rows.filter((r) => r.status !== "rejected").map((r) => r.user_id)),
  };
}

export async function adminManageGm(userId, action) {
  const { data, error } = await supabase.rpc("admin_manage_gm", { p_user_id: userId, p_action: action });
  if (error) throw friendlyGmError(error, "No se pudo actualizar Grand Masters.");
  return data;
}

/* =========================================================
   RENDER
   ========================================================= */

/** Tarjeta única para quien NO es miembro: sin filas, nombres ni tabla. */
function renderRequestCard(gm) {
  const row = gm?.row;
  let button = `<button class="btn gm-request-btn press" type="button" data-gm="request">Enviar Solicitud</button>`;
  let note = "";
  if (!gm?.available) {
    button = `<button class="btn gm-request-btn" type="button" disabled>Circuito en preparación</button>`;
    note = `<p class="gm-request-note">El administrador aún no habilita Grand Masters.</p>`;
  } else if (row?.status === "pending") {
    button = `<button class="btn gm-request-btn" type="button" disabled aria-disabled="true">Solicitud enviada (En revisión del Admin)</button>`;
  } else if (row?.status === "rejected") {
    const until = row.decided_at ? new Date(Date.parse(row.decided_at) + 7 * 864e5) : null;
    if (until && until > new Date()) {
      button = `<button class="btn gm-request-btn" type="button" disabled>Solicitud no admitida</button>`;
      note = `<p class="gm-request-note">Podrás volver a solicitarlo a partir del ${until.toLocaleDateString("es", { day: "numeric", month: "long" })}.</p>`;
    }
  }
  return `
    <div class="gm-gate">
      <article class="gm-request-card">
        <span class="gm-request-mark" aria-hidden="true">✦</span>
        <p class="gm-request-text">Si eres del top 10 envía tu solicitud</p>
        ${button}
        ${note}
        <p class="gm-request-msg hidden" role="status" id="gm-request-msg"></p>
      </article>
    </div>`;
}

function boostChips(active) {
  const on = GM_BOOSTS.filter((b) => active?.[b.id]);
  return on.length
    ? on.map((b) => `<span class="gm-boost-chip" title="${escapeHTML(b.desc)}"><span aria-hidden="true">${b.icon}</span>${escapeHTML(b.name)}</span>`).join("")
    : `<span class="muted">Sin boosts activos</span>`;
}

function seriesLine(m, profiles) {
  const team = (ids) => (ids || []).map((id) => escapeHTML(shortName(profiles[id]))).join(" & ");
  const sets = Array.isArray(m.set_scores) ? m.set_scores.map((s) => `${s[0]}-${s[1]}`).join(" · ") : "";
  return `
    <li class="gm-series">
      <span class="${m.winner_team === "A" ? "gm-win" : ""}">${team(m.team_a_ids)}</span>
      <b class="gm-series-score">${m.score_team_a ?? "–"}–${m.score_team_b ?? "–"}</b>
      <span class="${m.winner_team === "B" ? "gm-win" : ""}">${team(m.team_b_ids)}</span>
      <small class="muted">${m.series_format === "bo5" ? "Bo5" : "Bo3"}${m.is_forfeit ? " · forfeit" : sets ? ` · ${sets}` : ""}</small>
    </li>`;
}

/**
 * Panel GRAND MASTERS.
 * @param {HTMLElement} container
 * @param {{gm, ranking?, recent?, profiles?, meId}} data
 */
export function renderGmPanel(container, { gm, ranking = [], recent = [], profiles = {}, meId = null }) {
  if (!gmApproved(gm)) {
    container.innerHTML = renderRequestCard(gm); // gating total: ni una fila del circuito en el DOM
    return;
  }
  const me = gm.row;
  const mine = ranking.find((r) => r.user_id === meId);
  const rows = ranking.map((r, i) => {
    const isMe = r.user_id === meId;
    const p = r.player;
    return `
      <li class="gm-row${isMe ? " is-me" : ""}${r.position <= 3 ? ` gm-row--top${r.position}` : ""}" style="--i:${i}">
        <span class="gm-pos">${r.position}</span>
        <button class="gm-player" type="button" data-player-id="${r.user_id}" aria-label="Ver perfil de ${escapeHTML(p.full_name)}">
          ${renderAvatarBadge(p, 40)}
          <span class="gm-names">
            <span class="gm-name" title="${escapeHTML(p.full_name)}">${escapeHTML(p.full_name)}${isMe ? ` <span class="chip chip-me">Tú</span>` : ""}</span>
            ${renderReigningMotes(r.user_id)}
            <span class="gm-sub">${renderTitle(p)} ${r.gm_wins}V · ${r.gm_losses}D</span>
          </span>
        </button>
        <span class="gm-elo"><b>${fmt(r.gm_elo)}</b><small>ELO GM</small></span>
        ${isMe ? `<span class="gm-action-spacer" aria-hidden="true"></span>`
          : `<button class="gm-challenge-btn press" type="button" data-gm-challenge="${r.user_id}" aria-label="Retar a ${escapeHTML(p.full_name)}">Retar</button>`}
      </li>`;
  }).join("");

  container.innerHTML = `
    <div class="gm-me">
      <div class="gm-me-stat"><small>Tu posición</small><b>${mine ? `#${mine.position}` : "—"}</b></div>
      <div class="gm-me-stat"><small>ELO GM</small><b>${fmt(me.gm_elo)}</b></div>
      <div class="gm-me-stat gm-me-stat--purple"><small title="Fichas Moradas">Fichas</small><b><span class="purple-chip" aria-hidden="true"></span>${fmt(me.purple_coins)}</b></div>
      <div class="gm-me-boosts">${boostChips(me.active_boosts)}</div>
    </div>
    <p class="gm-rules">Solo <b>Best of 3</b> y <b>Best of 5</b> (set decisivo con Win by 2) · Singles y Doubles · sin DYP · máximo 2 series contra el mismo rival cada 24 h · cada serie ganada = 1 Ficha Morada.</p>
    <ol class="gm-table" aria-label="Ranking Grand Masters">${rows || `<li class="gm-row muted">Aún no hay miembros.</li>`}</ol>
    ${recent.length ? `<h3 class="rule-title gm-recent-title">Últimas series</h3><ul class="gm-recent">${recent.map((m) => seriesLine(m, profiles)).join("")}</ul>` : ""}`;
}

/** Aviso del cooldown anti-farming (texto del reglamento). */
export function renderGmCooldownAlert(el, status, rivalLabel) {
  if (!status || status.allowed) {
    el.innerHTML = "";
    el.classList.add("hidden");
    return;
  }
  el.innerHTML = `⚠️ <b>Límite de enfrentamientos alcanzado:</b> Ya jugaste ${status.recent || 2} series recientes contra ${escapeHTML(rivalLabel)}. Para jugar de nuevo deben enfrentar a otros rivales de Grand Masters o esperar el tiempo de enfriamiento (Tiempo restante: ${formatRemaining(status.remaining_seconds || 0)}).`;
  el.classList.remove("hidden");
}

/* ---------- Tienda VIP (ItemShop) ---------- */
export function renderGmVipShop(gm) {
  if (!gmApproved(gm)) return ""; // invisible para no-miembros: ni una pista en el DOM
  const me = gm.row;
  const rows = GM_BOOSTS.map((b, i) => {
    const active = Boolean(me.active_boosts?.[b.id]);
    const affordable = me.purple_coins >= b.cost;
    const action = active && b.id !== "tier_leap"
      ? `<button class="lk-btn is-equipped" type="button" disabled>Activo ✓</button>`
      : `<button class="lk-btn gm-buy" type="button" data-gm-boost="${b.id}" ${affordable ? "" : "disabled"}><span class="purple-chip" aria-hidden="true"></span>${b.cost}</button>`;
    return `
      <li class="lk-row gm-boost-row${active ? " is-equipped" : ""}" style="--i:${i}">
        <span class="lk-preview"><span class="gm-boost-icon" aria-hidden="true">${b.icon}</span></span>
        <span class="lk-text"><strong>${escapeHTML(b.name)} <small class="gm-boost-en">${escapeHTML(b.en)}</small></strong><small>${escapeHTML(b.desc)}</small></span>
        <span class="lk-action">${action}</span>
      </li>`;
  }).join("");
  return `
    <section class="lk-group gm-vip" aria-labelledby="lk-gm">
      <div class="rule-head">
        <h3 id="lk-gm" class="rule-title gm-vip-title">Boosts Grand Masters</h3>
        <span class="gm-vip-balance"><span class="purple-chip" aria-hidden="true"></span>${fmt(me.purple_coins)} Fichas Moradas</span>
      </div>
      <ul class="lk-list">${rows}</ul>
      <p class="gm-vip-msg hidden" role="status" id="gm-vip-msg"></p>
    </section>`;
}
