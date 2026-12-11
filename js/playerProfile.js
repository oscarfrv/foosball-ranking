import { supabase } from "./supabaseClient.js?v=8.0";
import { fetchProfilesMap } from "./rankings.js?v=8.0";
import { renderAvatarBadge } from "./avatarRenderer.js?v=8.0";
import { renderTitle } from "./economy.js?v=8.0";
import { fetchShotDNA, renderShotRadar } from "./radarChart.js?v=8.0";
import { renderGrandMastersCrest } from "./grandMasters.js?v=8.0";
import { cachedFetch } from "./offlineCache.js?v=8.0";
import { renderReigningMotes, fetchTrophies, renderShowcase, openTrophyDetail } from "./trophies.js?v=8.0";

/* =========================================================
   Perfil público de cualquier jugador + Cara a Cara (H2H)
   Se abre tocando un nombre o avatar en Rankings, Ticker, Historial o GM.
   ========================================================= */

function escapeHTML(value) {
  return String(value ?? "").replace(/[&<>"']/g, (c) => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]
  ));
}
const fmt = (n) => Number(n || 0).toLocaleString("es");
const shortName = (p) => p?.nickname || String(p?.full_name || "").split(/\s+/)[0] || `@${p?.username ?? "?"}`;
const dateLabel = (iso) => (iso ? new Date(iso).toLocaleDateString("es", { day: "numeric", month: "short", year: "numeric" }) : "—");

const MATCH_COLS = "id, modality, winner_team, status, finished_at, score_team_a, score_team_b, series_format, set_scores, is_forfeit";

async function participations(playerId) {
  const { data, error } = await supabase
    .from("match_participants")
    .select(`match_id, team, matches!inner(${MATCH_COLS})`)
    .eq("player_id", playerId)
    .eq("matches.status", "finished");
  if (error) throw new Error("No se pudo cargar el historial del jugador.");
  return (data || []).filter((r) => r.matches);
}

/** Goles por partido y equipo: { [matchId]: { A, B } } */
async function goalsByMatch(ids) {
  if (!ids.length) return {};
  const out = {};
  for (let i = 0; i < ids.length; i += 150) {
    const { data, error } = await supabase.from("match_goals").select("match_id, team").in("match_id", ids.slice(i, i + 150));
    if (error) return out;
    (data || []).forEach((g) => {
      const m = (out[g.match_id] ||= { A: 0, B: 0 });
      m[g.team] += 1;
    });
  }
  return out;
}

async function rivalsOf(matchIds, exceptId) {
  if (!matchIds.length) return {};
  const { data } = await supabase.from("match_participants").select("match_id, player_id, team").in("match_id", matchIds);
  const out = {};
  (data || []).forEach((r) => { if (r.player_id !== exceptId) (out[r.match_id] ||= []).push(r); });
  return out;
}

async function gmBadge(playerId) {
  const { data, error } = await supabase
    .from("grand_masters_members")
    .select("status, gm_elo")
    .eq("user_id", playerId)
    .maybeSingle();
  // La RLS solo lo entrega a miembros del circuito, al admin o al propio jugador
  return !error && data?.status === "approved" ? data : null;
}

/**
 * Datos completos del perfil.
 * @returns {Promise<{player, stats, h2h, last5, gm, profiles}>}
 */
export async function fetchPlayerProfile(playerId, meId = null) {
  return cachedFetch(`pp.${playerId}.${meId || "anon"}`, async () => {
    const [profiles, mine, theirs, gm, trophyRows] = await Promise.all([
      fetchProfilesMap(),
      participations(playerId),
      meId && meId !== playerId ? participations(meId) : Promise.resolve([]),
      gmBadge(playerId).catch(() => null),
      fetchTrophies(playerId).catch(() => []),
    ]);
    const player = profiles[playerId];
    if (!player) throw new Error("Ese jugador ya no existe.");

    const sorted = mine.slice().sort((a, b) => Date.parse(b.matches.finished_at) - Date.parse(a.matches.finished_at));
    const goals = await goalsByMatch(sorted.map((r) => r.match_id));

    const wins = sorted.filter((r) => r.team === r.matches.winner_team).length;

    // Cara a cara: partidos donde ambos jugaron en equipos contrarios
    let h2h = null;
    if (meId && meId !== playerId) {
      const myTeam = Object.fromEntries(theirs.map((r) => [r.match_id, r.team]));
      const shared = sorted.filter((r) => myTeam[r.match_id] && myTeam[r.match_id] !== r.team);
      const meWins = shared.filter((r) => myTeam[r.match_id] === r.matches.winner_team).length;
      const goalDiff = shared.reduce((sum, r) => {
        const g = goals[r.match_id];
        return g ? sum + (g[myTeam[r.match_id]] - g[r.team]) : sum;
      }, 0);
      h2h = { played: shared.length, meWins, themWins: shared.length - meWins, goalDiff, last: shared[0]?.matches.finished_at || null };
    }

    const last = sorted.slice(0, 5);
    const rivals = await rivalsOf(last.map((r) => r.match_id), playerId);
    const last5 = last.map((r) => ({
      id: r.match_id,
      won: r.team === r.matches.winner_team,
      team: r.team,
      match: r.matches,
      opponents: (rivals[r.match_id] || []).filter((x) => x.team !== r.team).map((x) => profiles[x.player_id]).filter(Boolean),
      partners: (rivals[r.match_id] || []).filter((x) => x.team === r.team).map((x) => profiles[x.player_id]).filter(Boolean),
    }));

    const trophies = trophyRows.map((t) => ({ ...t, partnerName: t.partner_profile_id ? profiles[t.partner_profile_id]?.full_name : t.partner_guest_name }));
    return { player, gm, trophies, stats: { played: sorted.length, wins }, h2h, last5 };
  });
}

/* ---------- Render ---------- */
function scoreFor(m, team) {
  const a = m.score_team_a ?? "–";
  const b = m.score_team_b ?? "–";
  return team === "A" ? `${a}–${b}` : `${b}–${a}`;
}

function renderH2H(h2h, rival, meId) {
  if (!h2h) return "";
  const handle = escapeHTML(rival.username ? `@${rival.username}` : shortName(rival));
  if (!h2h.played) {
    return `
      <section class="pp-block" aria-labelledby="pp-h2h-title">
        <h3 id="pp-h2h-title" class="rule-title">Cara a Cara</h3>
        <p class="muted">Aún no se han enfrentado. ¡Rétalo!</p>
      </section>`;
  }
  const share = h2h.meWins / h2h.played;
  const diff = h2h.goalDiff;
  return `
    <section class="pp-block" aria-labelledby="pp-h2h-title">
      <h3 id="pp-h2h-title" class="rule-title">Cara a Cara</h3>
      <p class="pp-h2h-line"><span>Tú</span> <b class="pp-h2h-score">${h2h.meWins} – ${h2h.themWins}</b> <span>${handle}</span></p>
      <p class="pp-h2h-motes">${renderReigningMotes(meId)}${renderReigningMotes(rival.id)}</p>
      <div class="pp-balance" role="img" aria-label="Balanza: tú ${h2h.meWins} victorias, ${handle} ${h2h.themWins}">
        <span class="pp-balance-me" style="transform: scaleX(${share.toFixed(3)})"></span>
      </div>
      <dl class="pp-h2h-meta">
        <div><dt>Diferencia de goles</dt><dd class="${diff > 0 ? "up" : diff < 0 ? "down" : ""}">${diff > 0 ? "+" : diff < 0 ? "−" : "±"}${Math.abs(diff)}</dd></div>
        <div><dt>Partidos</dt><dd>${h2h.played}</dd></div>
        <div><dt>Último encuentro</dt><dd>${dateLabel(h2h.last)}</dd></div>
      </dl>
    </section>`;
}

export function renderPlayerProfile(container, data, { meId = null } = {}) {
  const { player: p, gm, stats, h2h, last5, trophies = [] } = data;
  const isMe = p.id === meId;
  container.innerHTML = `
    <header class="pp-head">
      <span class="pp-avatar">${renderAvatarBadge(p, 84)}</span>
      <div class="pp-id">
        <h2 id="pp-name" class="pp-name">${escapeHTML(p.full_name)}${isMe ? ` <span class="chip chip-me">Tú</span>` : ""}</h2>
        <p class="pp-nick">${escapeHTML(p.nickname ? `“${p.nickname}”` : `@${p.username}`)}</p>
        ${renderReigningMotes(p.id)}
        <p class="pp-badges">${renderTitle(p, { size: "md" })}${gm ? `<span class="gm-medal" title="Miembro del circuito Grand Masters">${renderGrandMastersCrest(18, { title: "" })} Grand Master</span>` : ""}</p>
      </div>
    </header>

    <dl class="pp-stats">
      <div><dt>ELO Singles</dt><dd>${fmt(p.elo_singles)}</dd></div>
      <div><dt>ELO Doubles</dt><dd>${fmt(p.elo_doubles)}</dd></div>
      ${gm ? `<div class="pp-stat-gm"><dt>ELO GM</dt><dd>${fmt(gm.gm_elo)}</dd></div>` : ""}
      <div><dt>Victorias</dt><dd>${fmt(stats.wins)}<small> / ${fmt(stats.played)}</small></dd></div>
    </dl>

    <section class="pp-block vt" aria-labelledby="pp-vt-title">
      <h3 id="pp-vt-title" class="vt-title">Vitrina de Trofeos${trophies.length ? ` <span>${trophies.length}</span>` : ""}</h3>
      ${renderShowcase(trophies)}
    </section>

    ${isMe ? "" : renderH2H(h2h, p, meId)}

    <section class="pp-block" aria-labelledby="pp-dna-title">
      <h3 id="pp-dna-title" class="rule-title">ADN Ofensivo</h3>
      <div id="pp-radar" class="pp-radar"></div>
    </section>

    <section class="pp-block" aria-labelledby="pp-last-title">
      <h3 id="pp-last-title" class="rule-title">Últimos 5 partidos</h3>
      ${last5.length ? `<ul class="pp-last">${last5.map((r) => `
        <li class="pp-last-row">
          <span class="pp-result ${r.won ? "is-win" : "is-loss"}" aria-label="${r.won ? "Victoria" : "Derrota"}">${r.won ? "V" : "D"}</span>
          <span class="pp-last-vs">vs <b>${escapeHTML(r.opponents.map(shortName).join(" & ") || "?")}</b>${r.partners.length ? `<small> con ${escapeHTML(r.partners.map(shortName).join(" & "))}</small>` : ""}</span>
          <span class="pp-last-score">${scoreFor(r.match, r.team)}${r.match.is_forfeit ? "<small> forfeit</small>" : ""}</span>
          <span class="pp-last-date muted">${new Date(r.match.finished_at).toLocaleDateString("es", { day: "numeric", month: "short" })}</span>
        </li>`).join("")}</ul>` : `<p class="muted">Sin partidos confirmados todavía.</p>`}
    </section>`;
}

/* ---------- Apertura / cierre ---------- */
let openToken = 0;
let lastFocus = null;

export async function openPlayerProfile(playerId, { meId = null } = {}) {
  const sheet = document.querySelector("#view-player-profile");
  const box = document.querySelector("#pp-content");
  if (!sheet || !box || !playerId) return;
  const token = ++openToken;
  lastFocus = document.activeElement;
  box.innerHTML = `<div class="skeleton-stack" aria-hidden="true">${"<div class=\"skeleton-row\"></div>".repeat(5)}</div>`;
  sheet.classList.remove("hidden");
  sheet.querySelector("[data-action='close-player-profile']")?.focus({ preventScroll: true });
  try {
    const data = await fetchPlayerProfile(playerId, meId);
    if (token !== openToken) return;
    renderPlayerProfile(box, data, { meId });
    box.onclick = (e) => {
      const btn = e.target.closest("[data-trophy]");
      const t = btn && (data.trophies || []).find((x) => x.id === btn.dataset.trophy);
      if (t) openTrophyDetail(t);
    };
    const radar = box.querySelector("#pp-radar");
    fetchShotDNA(playerId).then((dna) => { if (token === openToken && radar.isConnected) renderShotRadar(radar, dna); })
      .catch(() => { radar.innerHTML = `<p class="muted">Sin conexión para cargar el radar.</p>`; });
  } catch (err) {
    if (token !== openToken) return;
    box.innerHTML = `<div class="alert alert--error" role="alert">${escapeHTML(err.message || "No se pudo cargar el perfil.")}</div>`;
  }
}

export function closePlayerProfile() {
  openToken += 1;
  document.querySelector("#view-player-profile")?.classList.add("hidden");
  if (lastFocus?.isConnected) lastFocus.focus({ preventScroll: true });
  lastFocus = null;
}
