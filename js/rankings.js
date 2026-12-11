import { supabase } from "./supabaseClient.js?v=8.2";
import { profileSelect, hasV2Columns } from "./auth.js?v=8.2";
import { renderAvatarBadge, renderAvatar, DEFAULT_AVATAR } from "./avatarRenderer.js?v=8.2";
import { SHOT_LABELS, MODALITY_LABELS, hasV3 } from "./matchEngine.js?v=8.2";
import { attachRanks, renderRankBadge } from "./skillRanks.js?v=8.2";
import { renderReigningMotes } from "./trophies.js?v=8.2";
import { renderTitle } from "./economy.js?v=8.2";
import { cachedFetch } from "./offlineCache.js?v=8.2";

/* =========================================================
   Rankings, Especialistas e Historial · FOOSLEAGUE
   ========================================================= */

export const RANK_MODES = Object.freeze({
  singles: { label: "Singles (1v1)", modality: "1v1", eloLabel: "ELO 1v1" },
  doubles: { label: "Doubles (2v2)", modality: "2v2", eloLabel: "ELO 2v2" },
  combined: { label: "Combinado", modality: null, eloLabel: "ELO Comb." },
});

/* ---------- Utilidades ---------- */

function escapeHTML(value) {
  return String(value ?? "").replace(/[&<>"']/g, (c) => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]
  ));
}

const fmt = (n) => Number(n || 0).toLocaleString("es");
const signed = (n) => (n > 0 ? `+${n}` : n < 0 ? `−${Math.abs(n)}` : "±0");
const shortName = (p) => p?.nickname || String(p?.full_name || "").split(/\s+/)[0] || `@${p?.username ?? "?"}`;

function timeAgo(iso) {
  if (!iso) return "";
  const diff = Math.max(0, Date.now() - new Date(iso).getTime()) / 1000;
  if (diff < 60) return "hace un momento";
  if (diff < 3600) return `hace ${Math.floor(diff / 60)} min`;
  if (diff < 86400) return `hace ${Math.floor(diff / 3600)} h`;
  if (diff < 86400 * 7) return `hace ${Math.floor(diff / 86400)} d`;
  return new Date(iso).toLocaleDateString("es", { day: "numeric", month: "short" });
}

function duration(startIso, endIso) {
  if (!startIso || !endIso) return "";
  const s = Math.max(0, Math.round((new Date(endIso) - new Date(startIso)) / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

function eloFor(p, mode) {
  if (mode === "singles") return Number(p.elo_singles) || 0;
  if (mode === "doubles") return Number(p.elo_doubles) || 0;
  return Math.round(((Number(p.elo_singles) || 0) + (Number(p.elo_doubles) || 0)) / 2);
}

/** Perfiles públicos indexados por id. */
export function fetchProfilesMap() {
  return cachedFetch("profiles", loadProfilesMap);
}

async function loadProfilesMap() {
  const cols = await profileSelect("id, username, full_name, nickname, elo_singles, elo_doubles");
  const { data, error } = await supabase.from("profiles").select(cols);
  if (error) throw new Error("No se pudieron cargar los jugadores.");
  return Object.fromEntries((data || []).map((p) => [p.id, { avatar: DEFAULT_AVATAR, ...p }]));
}

/* =========================================================
   1) RANKINGS
   ========================================================= */

/**
 * Ranking por modalidad con estadísticas reales de partidos.
 * @param {"singles"|"doubles"|"combined"} mode
 * @returns {Promise<Array<{position, id, full_name, nickname, username, avatar, elo, played, wins, losses, winPct, streak}>>}
 */
export function fetchRankings(mode = "combined") {
  return cachedFetch(`rank.${mode}`, () => loadRankings(mode));
}

async function loadRankings(mode) {
  const cfg = RANK_MODES[mode] || RANK_MODES.combined;

  let query = supabase
    .from("match_participants")
    .select("player_id, team, matches!inner(modality, winner_team, status, finished_at)")
    .eq("matches.status", "finished");
  if (cfg.modality) query = query.eq("matches.modality", cfg.modality);

  const [profiles, { data: parts, error }] = await Promise.all([fetchProfilesMap(), query]);
  if (error) throw new Error("No se pudieron cargar las estadísticas de partidos.");

  // Agrupar resultados por jugador en orden cronológico
  const byPlayer = {};
  (parts || [])
    .slice()
    .sort((a, b) => new Date(a.matches.finished_at) - new Date(b.matches.finished_at))
    .forEach((row) => {
      const won = row.team === row.matches.winner_team;
      (byPlayer[row.player_id] ||= []).push(won);
    });

  const rows = Object.values(profiles).map((p) => {
    const results = byPlayer[p.id] || [];
    const wins = results.filter(Boolean).length;
    const played = results.length;

    // Racha actual (positiva = victorias seguidas, negativa = derrotas seguidas)
    let streak = 0;
    for (let i = results.length - 1; i >= 0; i--) {
      if (streak === 0) streak = results[i] ? 1 : -1;
      else if (results[i] === streak > 0) streak += streak > 0 ? 1 : -1;
      else break;
    }

    return {
      ...p,
      elo: eloFor(p, mode),
      played,
      wins,
      losses: played - wins,
      winPct: played ? Math.round((wins / played) * 100) : 0,
      streak,
    };
  });

  // Quien no ha jugado (Unranked) va siempre al final: su 1200 inicial no debe superar a quien sí compite
  rows.sort((a, b) =>
    (b.played > 0) - (a.played > 0) ||
    b.elo - a.elo ||
    b.wins - a.wins ||
    b.winPct - a.winPct ||
    String(a.full_name).localeCompare(String(b.full_name))
  );

  // Rango por percentiles dentro de la modalidad (sin partidos → Unranked)
  return attachRanks(rows).map((r, i) => ({ ...r, position: i + 1 }));
}

const MEDALS = {
  1: { cls: "gold", icon: "👑", label: "Primer lugar" },
  2: { cls: "silver", icon: "🥈", label: "Segundo lugar" },
  3: { cls: "bronze", icon: "🥉", label: "Tercer lugar" },
};

export function renderLeaderboard(container, rows, { mode = "combined", meId = null } = {}) {
  const cfg = RANK_MODES[mode] || RANK_MODES.combined;
  if (!rows.length) {
    container.innerHTML = `<div class="empty-state">Todavía no hay jugadores en el ranking.</div>`;
    return;
  }

  const head = `
    <div class="lb-row lb-head" role="row">
      <span role="columnheader">#</span>
      <span role="columnheader" class="lb-col-player">Jugador</span>
      <span role="columnheader" class="lb-col-stat">PJ</span>
      <span role="columnheader" class="lb-col-stat">V-D</span>
      <span role="columnheader" class="lb-col-stat">% Vic</span>
      <span role="columnheader" class="lb-col-elo">${cfg.eloLabel}</span>
    </div>`;

  const body = rows.map((r, i) => {
    const medal = MEDALS[r.position];
    const isMe = r.id === meId;
    const streak = r.streak >= 2
      ? `<span class="chip chip-win" title="Racha de victorias">🔥 ${r.streak}V</span>`
      : r.streak <= -3 ? `<span class="chip chip-cold" title="Racha de derrotas">${Math.abs(r.streak)}D</span>` : "";

    return `
      <div class="lb-row${medal ? ` lb-row--${medal.cls}` : ""}${isMe ? " is-me" : ""}" role="row" style="--i:${i}">
        <span class="lb-pos" role="cell">
          ${medal
            ? `<span class="pos-badge pos-badge--${medal.cls}${r.position === 1 ? " pulse" : ""}" aria-label="${medal.label}"><span class="pos-icon" aria-hidden="true">${medal.icon}</span>${r.position}</span>`
            : `<span class="pos-badge">${r.position}</span>`}
        </span>
        <span class="lb-player" role="cell" data-player-id="${r.id}" tabindex="0" aria-label="Ver perfil de ${escapeHTML(r.full_name)}">
          ${renderAvatarBadge(r, 44)}
          <span class="lb-names">
            <span class="lb-name">${escapeHTML(r.full_name)}${isMe ? ` <span class="chip chip-me">Tú</span>` : ""}</span>
            ${renderReigningMotes(r.id)}
            <span class="lb-nick">${renderRankBadge(r.rank)} ${renderTitle(r)} ${r.nickname ? `“${escapeHTML(r.nickname)}”` : `@${escapeHTML(r.username)}`} ${streak}</span>
            <span class="lb-mobile-stats">${r.played ? `${r.played} PJ · ${r.wins}-${r.losses} · ${r.winPct}%` : "Sin partidos aún"}</span>
          </span>
        </span>
        <span class="lb-col-stat" role="cell">${r.played}</span>
        <span class="lb-col-stat" role="cell"><span class="w">${r.wins}</span>-<span class="l">${r.losses}</span></span>
        <span class="lb-col-stat" role="cell">${r.played ? `${r.winPct}%` : "—"}</span>
        <span class="lb-elo" role="cell">${fmt(r.elo)}</span>
      </div>`;
  }).join("");

  container.innerHTML = `<div class="lb-table" role="table" aria-label="Ranking ${escapeHTML(cfg.label)}">${head}${body}</div>`;
}

/* =========================================================
   2) SPECIALIST
   ========================================================= */

const SPECIALTIES = [
  { key: "total", title: "Goleador Histórico", subtitle: "Más goles anotados", icon: "🏆", accent: "gold" },
  { key: "snake", title: "Rey del Snake Shot", subtitle: "Más goles de Snake Shot", icon: "🐍", accent: "blue" },
  { key: "pull", title: "Maestro del Pull Shot", subtitle: "Más goles de Pull Shot", icon: "⇠", accent: "navy" },
  { key: "bank", title: "Francotirador del Bank Shot", subtitle: "Más goles de Bank Shot", icon: "🎯", accent: "green" },
];

/**
 * Goles por tipo de tiro y jugador en partidos oficiales confirmados.
 * FUENTE ÚNICA compartida con el Salón de Récords ("Más Snake Shots"):
 * la función SQL shot_leaderboard() agrega en el servidor (sin el tope de 1000
 * filas de la API, que antes truncaba el conteo). Sin update_v7 se lee paginado
 * con el mismo filtro. Los autogoles no cuentan para ningún título.
 */
export function fetchShotSpecialists() {
  return cachedFetch("specialists", loadShotSpecialists);
}

/** [{ player_id, shot_type, goals }] de partidos confirmados. */
export async function fetchShotCounts() {
  const { data, error } = await supabase.rpc("shot_leaderboard");
  if (!error) return (data || []).map((r) => ({ ...r, goals: Number(r.goals) || 0 }));
  if (error.code !== "PGRST202") throw new Error("No se pudieron cargar los goles.");
  // Respaldo sin update_v7: paginado de 1000 en 1000 con el mismo filtro (partido finished)
  const tally = {};
  for (let from = 0; ; from += 1000) {
    const { data: rows, error: e } = await supabase
      .from("match_goals")
      .select("scored_by, shot_type, matches!inner(status)")
      .eq("matches.status", "finished")
      .range(from, from + 999);
    if (e) throw new Error("No se pudieron cargar los goles.");
    (rows || []).forEach((g) => {
      if (!g.scored_by || g.shot_type === "own_goal") return;
      const k = `${g.scored_by}|${g.shot_type}`;
      tally[k] = (tally[k] || 0) + 1;
    });
    if (!rows || rows.length < 1000) break;
  }
  return Object.entries(tally).map(([k, goals]) => {
    const [player_id, shot_type] = k.split("|");
    return { player_id, shot_type, goals };
  });
}

/** Orden idéntico al SQL: más goles; empate → id del jugador. */
// (comparación binaria de texto = orden de uuid en PostgreSQL; localeCompare ignora los guiones)
export const byGoalsThenId = (a, b) => b.count - a.count || (String(a.player.id) < String(b.player.id) ? -1 : String(a.player.id) > String(b.player.id) ? 1 : 0);

async function loadShotSpecialists() {
  const [profiles, rows] = await Promise.all([fetchProfilesMap(), fetchShotCounts()]);
  const counts = {}; // counts[key][playerId] = n
  rows.forEach((r) => {
    (counts.total ||= {})[r.player_id] = (counts.total[r.player_id] || 0) + r.goals;
    (counts[r.shot_type] ||= {})[r.player_id] = (counts[r.shot_type][r.player_id] || 0) + r.goals;
  });
  return SPECIALTIES.map((s) => {
    const ranking = Object.entries(counts[s.key] || {})
      .map(([id, n]) => ({ player: profiles[id], count: n }))
      .filter((r) => r.player)
      .sort(byGoalsThenId);
    return { ...s, leader: ranking[0] || null, runnersUp: ranking.slice(1, 3) };
  });
}

/**
 * Specialist en formato editorial:
 * el Goleador Histórico como titular grande y el resto como lista con filas separadas por líneas.
 */
export function renderSpecialists(container, cards, { meId = null } = {}) {
  const [feature, ...rest] = cards;
  const nick = (p) => (p.nickname ? `“${escapeHTML(p.nickname)}”` : `@${escapeHTML(p.username)}`);
  const goals = (n) => `${n} ${n === 1 ? "gol" : "goles"}`;

  const featureHTML = feature?.leader
    ? `
      <article class="spec-feature${feature.leader.player.id === meId ? " is-me" : ""}">
        <div class="spec-feature-figure">${renderAvatar(feature.leader.player, 150, { title: "" })}</div>
        <div class="spec-feature-text">
          <p class="eyebrow">${feature.icon} ${feature.title}</p>
          <h3 class="spec-feature-name">${escapeHTML(feature.leader.player.full_name)}</h3>
          ${renderReigningMotes(feature.leader.player.id)}
          <p class="muted">${nick(feature.leader.player)}</p>
          <p class="spec-feature-num"><strong>${feature.leader.count}</strong><span>goles en total</span></p>
          ${feature.runnersUp.length ? `<p class="spec-runners">${feature.runnersUp.map((r, i) => `<span>#${i + 2} ${escapeHTML(shortName(r.player))} <b>${r.count}</b></span>`).join("")}</p>` : ""}
        </div>
      </article>`
    : `<article class="spec-feature is-empty"><p class="eyebrow">${feature?.icon ?? ""} ${feature?.title ?? ""}</p><p class="muted">Título vacante · ¡el primer gol se lo lleva!</p></article>`;

  const rows = rest.map((c, i) => {
    const p = c.leader?.player;
    return `
      <li class="spec-row${p && p.id === meId ? " is-me" : ""}" style="--i:${i}">
        <span class="spec-icon" aria-hidden="true">${c.icon}</span>
        <span class="spec-title"><strong>${c.title}</strong><small>${c.subtitle}</small></span>
        ${p
          ? `<span class="spec-leader">${renderAvatarBadge(p, 36)}<span><b>${escapeHTML(p.full_name)}</b>${renderReigningMotes(p.id)}<small>${c.runnersUp.map((r) => `${escapeHTML(shortName(r.player))} ${r.count}`).join(" · ") || nick(p)}</small></span></span>
             <span class="spec-count" aria-label="${goals(c.leader.count)}">${c.leader.count}</span>`
          : `<span class="spec-leader muted">Vacante</span><span class="spec-count">—</span>`}
      </li>`;
  }).join("");

  container.innerHTML = `${featureHTML}<ol class="spec-list">${rows}</ol>`;
}

/* =========================================================
   3) HISTORIAL DE PARTIDOS
   ========================================================= */

export async function fetchRecentMatches(limit = 15) {
  // En caché el mapa de perfiles se guarda una sola vez (no una copia por partido)
  const packed = await cachedFetch(`recent.${limit}`, async () => {
    const list = await loadRecentMatches(limit);
    return { profiles: list[0]?.profiles || {}, list: list.map(({ profiles, ...m }) => m) };
  });
  return packed.list.map((m) => ({ ...m, profiles: packed.profiles }));
}

async function loadRecentMatches(limit) {
  const v2 = await hasV2Columns();
  const [profiles, { data, error }] = await Promise.all([
    fetchProfilesMap(),
    supabase
      .from("matches")
      .select("id, competition_id, modality, score_team_a, score_team_b, winner_team, started_at, finished_at"
        + (v2 ? ", series_format, set_scores, is_dyp" : "")
        + ((await hasV3()) ? ", is_forfeit, wager_amount" : "")
        + ", match_participants(player_id, team, elo_before, elo_after)")
      .eq("status", "finished")
      .order("finished_at", { ascending: false })
      .limit(limit),
  ]);
  if (error) throw new Error("No se pudo cargar el historial de partidos.");

  // Las series de Grand Masters no tienen participantes en el ranking normal: no se listan aquí
  return (data || []).filter((m) => (m.match_participants || []).length).map((m) => {
    const parts = (m.match_participants || []).map((pt) => ({
      ...pt,
      player: profiles[pt.player_id] || { id: pt.player_id, full_name: "Jugador eliminado", username: "?", avatar: DEFAULT_AVATAR },
      delta: (Number(pt.elo_after) || 0) - (Number(pt.elo_before) || 0),
    }));
    return {
      ...m,
      teamA: parts.filter((p) => p.team === "A"),
      teamB: parts.filter((p) => p.team === "B"),
      profiles,
    };
  });
}

export async function fetchMatchGoals(matchId) {
  const v2 = await hasV2Columns();
  const { data, error } = await supabase
    .from("match_goals")
    .select("goal_order, team, shot_type, scored_by" + (v2 ? ", set_number" : ""))
    .eq("match_id", matchId)
    .order("goal_order", { ascending: true });
  if (error) throw new Error("No se pudo cargar la cronología.");
  return data || [];
}

function teamBlock(team, side, winner) {
  const won = side === winner;
  return `
    <div class="mc-team mc-team--${side.toLowerCase()}${won ? " is-winner" : ""}">
      <div class="mc-figs">${team.map((p) => renderAvatarBadge(p.player, 38)).join("")}</div>
      <div class="mc-players">
        ${team.map((p) => `
          <span class="mc-player" data-player-id="${p.player_id}" tabindex="0" role="button" aria-label="Ver perfil de ${escapeHTML(p.player.full_name)}">
            <span class="mc-pname">${escapeHTML(shortName(p.player))}</span>
            <span class="delta ${p.delta >= 0 ? "up" : "down"}">${signed(p.delta)}</span>
          </span>${renderReigningMotes(p.player_id)}`).join("")}
      </div>
    </div>`;
}

export function renderRecentMatches(container, matches, { meId = null } = {}) {
  if (!matches.length) {
    container.innerHTML = `<div class="empty-state">Aún no hay partidos terminados. ¡Juega el primero!</div>`;
    return;
  }
  container.innerHTML = matches.map((m, i) => {
    const mine = [...m.teamA, ...m.teamB].some((p) => p.player_id === meId);
    return `
      <article class="match-card${mine ? " is-mine" : ""}" style="--i:${i}" data-match-id="${m.id}">
        <header class="mc-meta">
          <span class="chip chip-mode">${MODALITY_LABELS[m.modality] || m.modality}</span>
          ${m.is_dyp ? `<span class="chip chip-dyp">DYP</span>` : ""}
          ${m.is_forfeit ? `<span class="chip chip-forfeit" title="Derrota por abandono">Forfeit</span>` : ""}
          ${m.wager_amount ? `<span class="chip chip-gold">${m.wager_amount} 🪙</span>` : ""}
          ${m.series_format && m.series_format !== "single" ? `<span class="chip chip-cold">${m.series_format === "bo3" ? "Best of 3" : "Best of 5"}</span>` : ""}
          <span class="muted">${timeAgo(m.finished_at)}${m.started_at ? ` · ⏱ ${duration(m.started_at, m.finished_at)}` : ""}</span>
        </header>
        <div class="mc-body">
          ${teamBlock(m.teamA, "A", m.winner_team)}
          <div class="mc-score" aria-label="Marcador ${m.score_team_a} a ${m.score_team_b}">
            <span class="${m.winner_team === "A" ? "win" : ""}">${m.score_team_a}</span>
            <span class="mc-sep">–</span>
            <span class="${m.winner_team === "B" ? "win" : ""}">${m.score_team_b}</span>
            ${Array.isArray(m.set_scores) && m.series_format && m.series_format !== "single"
              ? `<small class="mc-sets">${m.set_scores.map((s) => `${s[0]}-${s[1]}`).join(" · ")}</small>` : ""}
          </div>
          ${teamBlock(m.teamB, "B", m.winner_team)}
        </div>
        <button class="mc-toggle" type="button" aria-expanded="false" data-toggle-goals="${m.id}">
          <span>Ver cronología de goles</span><span class="chev" aria-hidden="true">⌄</span>
        </button>
        <div class="mc-goals" hidden></div>
      </article>`;
  }).join("");
}

export function renderGoalTimeline(container, goals, profiles) {
  if (!goals.length) {
    container.innerHTML = `<p class="muted">Sin goles registrados.</p>`;
    return;
  }
  let a = 0;
  let b = 0;
  let set = null;
  const multiSet = goals.some((g) => (g.set_number || 1) > 1);
  container.innerHTML = `<ol class="timeline">${goals.map((g) => {
    // En series, el marcador parcial se reinicia en cada set
    const s = g.set_number || 1;
    let header = "";
    if (multiSet && s !== set) {
      set = s;
      a = 0;
      b = 0;
      header = `<li class="tl-set">Set ${s}</li>`;
    }
    if (g.team === "A") a += 1; else b += 1;
    const p = profiles[g.scored_by];
    const own = g.shot_type === "own_goal";
    return `${header}
      <li class="tl-item tl-item--${String(g.team).toLowerCase()}">
        <span class="tl-score">${a}–${b}</span>
        ${renderAvatarBadge(p, 28)}
        <span class="tl-text"><strong>${escapeHTML(p ? shortName(p) : "?")}</strong> · ${escapeHTML(SHOT_LABELS[g.shot_type] || g.shot_type)}${own ? ` <span class="chip chip-cold">a favor de ${g.team}</span>` : ""}</span>
      </li>`;
  }).join("")}</ol>`;
}
