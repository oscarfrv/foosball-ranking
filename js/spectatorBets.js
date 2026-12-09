import { supabase } from "./supabaseClient.js?v=7.0";
import { fetchProfilesMap } from "./rankings.js?v=7.0";
import { renderAvatarBadge } from "./avatarRenderer.js?v=7.0";
import { coinBadge } from "./economy.js?v=7.0";

/* =========================================================
   Apuestas de espectadores (pozo mutuo / pari-mutuel)
   Monedas virtuales del club; el servidor valida saldo,
   que el apostador no juegue el partido y que siga en curso.
   ========================================================= */

export const BET_AMOUNTS = Object.freeze([10, 25, 50, 100]);
const SERIES = { single: "Single Game", bo3: "Best of 3", bo5: "Best of 5" };

function escapeHTML(value) {
  return String(value ?? "").replace(/[&<>"']/g, (c) => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]
  ));
}
const shortName = (p) => p?.nickname || String(p?.full_name || "").split(/\s+/)[0] || `@${p?.username ?? "?"}`;

function friendlyBetError(error) {
  const msg = error?.message || "";
  const map = {
    betting_closed: "Las apuestas de ese partido ya cerraron.",
    players_cannot_bet: "No puedes apostar en un partido que juegas.",
    already_bet: "Ya apostaste en este partido.",
    insufficient_coins: "No te alcanzan las monedas.",
  };
  const key = Object.keys(map).find((k) => msg.includes(k));
  if (key) return new Error(map[key]);
  if (["PGRST202", "42703"].includes(error?.code)) return new Error("Falta ejecutar supabase/update_v3.sql en Supabase.");
  return new Error("No se pudo registrar la apuesta.");
}

/** Ventana de "en vivo": un partido abierto hace más de 2 h se considera abandonado. */
export const LIVE_WINDOW_MS = 2 * 60 * 60 * 1000;

/**
 * Partidos EN VIVO apostables que el usuario NO juega, con el pozo actual.
 * Solo: status in_progress, iniciado hace < 2 h y con apuestas abiertas
 * (betting_closed se marca en el instante del gol decisivo).
 */
export async function fetchLiveMatches(userId) {
  const since = new Date(Date.now() - LIVE_WINDOW_MS).toISOString();
  const base = (cols) => supabase
    .from("matches")
    .select(cols)
    .eq("status", "in_progress")
    .gte("started_at", since)
    .order("started_at", { ascending: false })
    .limit(6);
  const cols = "id, modality, series_format, goals_per_set, is_dyp, wager_amount, team_a_ids, team_b_ids, started_at";
  let { data, error } = await base(`${cols}, betting_closed`).eq("betting_closed", false);
  if (error?.code === "42703") ({ data, error } = await base(cols)); // sin update_v7
  if (error || !data?.length) return [];

  const mine = (m) => [...(m.team_a_ids || []), ...(m.team_b_ids || [])].includes(userId);
  const fresh = (m) => m.started_at && Date.now() - Date.parse(m.started_at) < LIVE_WINDOW_MS;
  const visible = data.filter((m) => !mine(m) && fresh(m) && !m.betting_closed);
  if (!visible.length) return [];

  const [profiles, pools] = await Promise.all([
    fetchProfilesMap(),
    Promise.all(visible.map((m) => supabase.rpc("match_bet_pool", { p_match_id: m.id }).then((r) => r.data || { a: 0, b: 0, bettors: 0, mine: null }))),
  ]);
  return visible.map((m, i) => ({
    ...m,
    teamA: (m.team_a_ids || []).map((id) => profiles[id]).filter(Boolean),
    teamB: (m.team_b_ids || []).map((id) => profiles[id]).filter(Boolean),
    pool: pools[i],
  }));
}

/** Cierra las apuestas en el instante del gol decisivo (lo llama el marcador en vivo). */
export async function closeMatchBetting(matchId) {
  if (!matchId) return;
  try { await supabase.rpc("close_match_betting", { p_match_id: matchId }); } catch { /* sin red: el servidor cierra al registrar */ }
}

export async function placeBet(matchId, team, amount) {
  const { data, error } = await supabase.rpc("place_spectator_bet", { p_match_id: matchId, p_team: team, p_amount: amount });
  if (error) throw friendlyBetError(error);
  return data;
}

/** Cuota estimada si gana ese lado (pozo total / lo apostado a ese lado). */
function odds(pool, team) {
  const side = team === "A" ? pool.a : pool.b;
  const total = (pool.a || 0) + (pool.b || 0);
  if (!side) return total ? "Sin apuestas aún" : "Pozo vacío";
  return `×${(total / side).toFixed(2)}`;
}

/** Regla de riesgo del apostador solitario (±30 monedas). */
function soloNote(pool) {
  const bettors = pool.bettors || 0;
  if (bettors > 1) return "";
  return bettors === 1 && pool.mine
    ? `<p class="lb-solo">Eres el único apostador: si aciertas recuperas tu apuesta <b>+30</b>; si fallas la pierdes y se descuentan <b>30</b> monedas más.</p>`
    : `<p class="lb-solo">Si eres el único en apostar: aciertas = tu apuesta <b>+30</b> · fallas = pierdes la apuesta y <b>−30</b> extra. Con 2+ apostadores se reparte el pozo.</p>`;
}

export function renderLiveBets(container, matches, { coins = 0 } = {}) {
  if (!matches.length) {
    container.innerHTML = "";
    container.classList.add("hidden");
    return;
  }
  container.classList.remove("hidden");
  container.innerHTML = `
    <div class="rule-head"><h2 class="rule-title"><span class="live-radar" aria-hidden="true"></span>En vivo · Apuestas de la grada</h2><span class="muted lb-hint">Saldo ${coinBadge(coins)}</span></div>
    ${matches.map((m) => {
      const total = (m.pool.a || 0) + (m.pool.b || 0);
      const shareA = total ? Math.round((m.pool.a / total) * 100) : 50;
      const mineBet = m.pool.mine;
      const side = (team, list) => `
        <span class="lb-side">${list.map((p) => renderAvatarBadge(p, 28)).join("")}<b title="${escapeHTML(list.map((p) => p.full_name).join(" & "))}">${escapeHTML(list.map(shortName).join(" & "))}</b></span>`;
      const controls = mineBet
        ? `<p class="lb-mine">Tu apuesta: ${coinBadge(mineBet.amount)} al Equipo ${mineBet.team}</p>`
        : `<div class="lb-controls" data-bet-match="${m.id}">
             <div class="lb-amounts" role="group" aria-label="Monto">
               ${BET_AMOUNTS.map((a, i) => `<button class="lb-amount" type="button" data-bet-amount="${a}" aria-pressed="${i === 0}" ${coins < a ? "disabled" : ""}>${a}</button>`).join("")}
             </div>
             <div class="lb-picks">
               <button class="lb-pick lb-pick--a" type="button" data-bet-team="A" ${coins < BET_AMOUNTS[0] ? "disabled" : ""}>Equipo A <small>${odds(m.pool, "A")}</small></button>
               <button class="lb-pick lb-pick--b" type="button" data-bet-team="B" ${coins < BET_AMOUNTS[0] ? "disabled" : ""}>Equipo B <small>${odds(m.pool, "B")}</small></button>
             </div>
           </div>`;
      return `
        <article class="live-bet">
          <p class="lb-meta"><span class="live-dot" aria-hidden="true"></span> ${m.is_dyp ? "DYP · " : ""}${SERIES[m.series_format] || "Single Game"}${m.wager_amount ? ` · reta a ${m.wager_amount} 🪙` : ""}</p>
          <div class="lb-match">${side("A", m.teamA)}<span class="lb-vs">VS</span>${side("B", m.teamB)}</div>
          <div class="lb-pool" aria-label="Pozo: ${m.pool.a} al A, ${m.pool.b} al B">
            <span class="lb-pool-bar"><span style="transform:scaleX(${shareA / 100})"></span></span>
            <span class="lb-pool-text">${m.pool.a} · pozo ${total} · ${m.pool.b}</span>
          </div>
          ${controls}
          ${soloNote(m.pool)}
        </article>`;
    }).join("")}`;
}
