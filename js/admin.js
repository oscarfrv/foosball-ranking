import { supabase } from "./supabaseClient.js?v=8.2";
import { getPlayers, MODALITY_LABELS, GOAL_TARGETS } from "./matchEngine.js?v=8.2";
import { generateRoundRobinFixtures } from "./tournaments.js?v=8.2";
import { fetchRecentMatches } from "./rankings.js?v=8.2";
import { renderAvatarBadge } from "./avatarRenderer.js?v=8.2";
import { AWARD_CATEGORIES, DUO, nomineeName, nomineeFigures } from "./goldenBall.js?v=8.2";

/* =========================================================
   Administración · FOOSLEAGUE
   Solo para profiles.role === 'admin'. El servidor vuelve a comprobar
   el rol en cada función (is_admin), así que ocultar la pestaña es
   solo comodidad: nadie puede saltarse los permisos desde la consola.
   ========================================================= */

export const PURGE_CONFIRMATION = "BORRAR TODO";

export function isAdmin(profile) {
  return profile?.role === "admin";
}

/* ---------- Utilidades ---------- */

function escapeHTML(value) {
  return String(value ?? "").replace(/[&<>"']/g, (c) => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]
  ));
}

const shortName = (p) => p?.nickname || String(p?.full_name || "").split(/\s+/)[0] || `@${p?.username ?? "?"}`;

function friendlyAdminError(error, fallback) {
  const msg = error?.message || "";
  const map = {
    not_admin: "Necesitas rol de administrador para esta acción.",
    season_already_active: "Ya hay una Liga Semestral en curso. Finalízala antes de iniciar otra.",
    players_mismatch: "La lista de jugadores cambió mientras se creaba la liga. Inténtalo de nuevo.",
    invalid_entry_count: "Se necesitan al menos 3 alumnos registrados para la liga.",
    invalid_fixtures: "El calendario generado no es válido. Inténtalo de nuevo.",
    invalid_name: "El nombre debe tener entre 3 y 60 caracteres.",
    competition_closed: "Esa temporada ya está cerrada.",
    competition_not_found: "Esa temporada ya no existe.",
    match_not_found: "Ese partido ya no existe.",
    match_not_finished: "Solo se pueden anular partidos terminados.",
    next_round_already_played: "El ganador ya jugó la siguiente ronda: anula primero ese partido.",
    confirmation_required: `Escribe exactamente «${PURGE_CONFIRMATION}» para confirmar.`,
    gala_already_active: "Ya hay una gala en preparación o en votación.",
    season_already_exists: "Ya existe una gala de ese semestre.",
    invalid_year: "Año no válido.",
    season_not_in_setup: "Esa gala ya no está en preparación.",
    already_nominated: "Esa nominación ya está en la lista.",
    duo_needs_one_partner: "Elige un Integrante 2 o escribe el nombre del invitado.",
    duo_same_player: "Los dos integrantes no pueden ser la misma persona.",
    guest_name_too_long: "El nombre del invitado es demasiado largo (máximo 60 letras).",
    voting_closed: "La votación de esa gala ya no está abierta.",
    season_already_closed: "Esa edición ya fue cerrada y publicada.",
    season_not_found: "Esa edición ya no existe.",
    weak_password: "La contraseña temporal debe tener al menos 6 caracteres.",
    unknown_player: "Ese jugador ya no existe.",
  };
  const key = Object.keys(map).find((k) => msg.includes(k));
  if (key) return new Error(map[key]);
  if (error?.code === "PGRST202" || error?.code === "PGRST205" || error?.code === "42703")
    return new Error("Faltan scripts SQL en Supabase (hasta update_v8.sql).");
  return new Error(fallback);
}

/** Nombre sugerido según el semestre actual. */
export function defaultSeasonName(date = new Date()) {
  const semester = date.getMonth() < 6 ? 1 : 2;
  return `Liga Semestral ${date.getFullYear()}-${semester}`;
}

/* =========================================================
   ACCIONES
   ========================================================= */

/**
 * Inicia la Liga Semestral con TODOS los perfiles registrados (Singles 1v1).
 * Fixture round-robin completo; los AFK quedan con 0 PJ / 0 PTS sin bloquear a nadie.
 */
export async function startSemesterLeague({ name, goalLimit = 5 }) {
  const cleanName = String(name || "").trim();
  if (cleanName.length < 3) throw new Error("Ponle un nombre a la temporada (mínimo 3 caracteres).");
  if (!GOAL_TARGETS.includes(goalLimit)) throw new Error("Meta de goles no válida.");

  const players = await getPlayers();
  if (players.length < 3) throw new Error("Se necesitan al menos 3 alumnos registrados para la liga.");

  // Semillas por ELO Singles (solo afecta al orden del calendario)
  const seeded = players.slice().sort((a, b) => (b.elo_singles || 0) - (a.elo_singles || 0));
  const fixtures = generateRoundRobinFixtures(seeded);

  const { data, error } = await supabase.rpc("start_season", {
    p_name: cleanName,
    p_max_goals: goalLimit,
    p_player_ids: seeded.map((p) => p.id),
    p_fixtures: fixtures,
  });
  if (error) throw friendlyAdminError(error, "No se pudo iniciar la Liga Semestral.");
  return { id: data, players: seeded.length, matches: fixtures.length, rounds: Math.max(...fixtures.map((f) => f.round)) };
}

/** Cierra la temporada: corona al campeón (entre quienes jugaron) y archiva lo no disputado. */
export async function finishSeason(competitionId) {
  const { data, error } = await supabase.rpc("finish_season", { p_competition_id: competitionId });
  if (error) throw friendlyAdminError(error, "No se pudo finalizar la temporada.");
  return data;
}

/** Anula un partido y revierte el ELO de sus jugadores. */
export async function rollbackMatch(matchId) {
  const { data, error } = await supabase.rpc("rollback_match", { p_match_id: matchId });
  if (error) throw friendlyAdminError(error, "No se pudo anular el partido.");
  return data;
}

/** Purga total de datos de prueba (conserva cuentas; ELO vuelve a 1200). */
export async function cleanTestData(confirmText) {
  if (confirmText !== PURGE_CONFIRMATION) throw new Error(`Escribe exactamente «${PURGE_CONFIRMATION}» para confirmar.`);
  const { data, error } = await supabase.rpc("clean_test_data", { p_confirm: confirmText });
  if (error) throw friendlyAdminError(error, "No se pudo limpiar la base de datos.");
  return data;
}

/* ---------- Golden Ball (gala semestral) ---------- */

/** Llama a una función del servidor de la gala y traduce sus errores. */
async function galaRpc(fn, args, fallback) {
  const { data, error } = await supabase.rpc(fn, args);
  if (!error) return data;
  const missing = /not_enough_nominees:(\w+):(\d+):(\d+)/.exec(error.message || "");
  if (missing) {
    const cat = AWARD_CATEGORIES.find((c) => c.key === missing[1]);
    throw new Error(`Faltan nominados en ${cat?.name || missing[1]}: hay ${missing[2]} y se necesitan al menos ${missing[3]}.`);
  }
  throw friendlyAdminError(error, fallback);
}

export const initAwardSeason = (term, year) => galaRpc("init_award_season", { p_period_term: term, p_year: Number(year) }, "No se pudo preparar la gala.");
export const cancelAwardSeason = (id) => galaRpc("cancel_award_season", { p_season_id: id }, "No se pudo descartar la gala.");
export const addNominee = ({ seasonId, category, profileId, partnerId = null, guestName = null }) => galaRpc("admin_add_nominee", {
  p_season_id: seasonId, p_category: category, p_profile_id: profileId, p_partner_id: partnerId, p_partner_guest_name: guestName,
}, "No se pudo agregar la nominación.");
export const removeNominee = (id) => galaRpc("admin_remove_nominee", { p_nominee_id: id }, "No se pudo quitar la nominación.");
export const openAwardVoting = (id) => galaRpc("open_award_voting", { p_season_id: id }, "No se pudo abrir la votación.");
export const adjustNomineePoints = (id, delta) => galaRpc("admin_adjust_nominee_points", { p_nominee_id: id, p_delta: delta }, "No se pudo ajustar el puntaje.");
export const deleteBallot = (seasonId, voterId) => galaRpc("admin_delete_user_ballot", { p_season_id: seasonId, p_voter_id: voterId }, "No se pudo anular la boleta.");
export const closeAndTallyAwards = (id) => galaRpc("close_and_tally_awards", { p_season_id: id }, "No se pudo cerrar la gala.");

/** Estado de la gala para el admin: edición activa, nominados con su escrutinio y boletas. */
export async function fetchAwardAdmin() {
  const { data: seasons, error } = await supabase
    .from("award_seasons")
    .select("id, season_label, status, opened_at, closed_at")
    .order("opened_at", { ascending: false });
  if (error) {
    if (["42703", "42P01", "PGRST204"].includes(error.code)) throw new Error("Falta ejecutar supabase/update_v8.sql en Supabase.");
    throw friendlyAdminError(error, "No se pudo cargar la gala.");
  }
  const active = (seasons || []).find((s) => s.status !== "closed") || null;
  if (!active) return { active: null, seasons: seasons || [] };

  const [profilesRes, tally] = await Promise.all([
    supabase.from("profiles").select("id, username, full_name, nickname, avatar, avatar_url"),
    galaRpc("admin_get_live_tally", { p_season_id: active.id }, "No se pudo cargar el escrutinio."),
  ]);
  const byId = Object.fromEntries((profilesRes.data || []).map((p) => [p.id, p]));
  const nominees = (tally?.nominees || []).map((n) => ({ ...n, player: byId[n.profile_id], partner: byId[n.partner_profile_id] || null }));
  const ballots = (tally?.ballots || []).map((b) => ({ ...b, voter: byId[b.voter_id] || null }));
  const players = Object.values(byId).sort((a, b) => String(a.full_name).localeCompare(String(b.full_name), "es"));
  return { active, seasons: seasons || [], nominees, ballots, players };
}

const GALA_PREVIEW = `
    <button class="btn btn-gold btn-block" type="button" data-ceremony-rehearsal>✨ Ensayo de Ceremonia</button>
    <button class="btn btn-ghost btn-block" type="button" data-trophy-hall>🏆 Salón de Exhibición · 10 trofeos</button>`;

function nomineeForm(cat, season, players) {
  const options = `<option value="">Elige un jugador…</option>${players.map((p) => `<option value="${p.id}">${escapeHTML(p.full_name)}${p.nickname ? ` (${escapeHTML(p.nickname)})` : ""}</option>`).join("")}`;
  if (cat.key !== DUO) {
    return `
      <div class="aw-form" data-aw-form="${cat.key}">
        <div class="field"><label for="aw-p-${cat.key}">Jugador</label><select id="aw-p-${cat.key}" data-aw-player>${options}</select></div>
        <button class="btn btn-sm btn-primary" type="button" data-admin-action="aw-add" data-id="${season.id}" data-category="${cat.key}">+ Agregar</button>
      </div>`;
  }
  return `
    <div class="aw-form aw-form--duo" data-aw-form="${cat.key}" data-mode="player">
      <div class="field"><label for="aw-duo-1">Integrante 1 · registrado</label><select id="aw-duo-1" data-aw-player>${options}</select></div>
      <div class="field">
        <span class="field-label" id="aw-duo-mode">Integrante 2</span>
        <div class="segmented aw-mode" role="group" aria-labelledby="aw-duo-mode">
          <button class="segmented-btn" type="button" data-aw-mode="player" aria-pressed="true">Registrado</button>
          <button class="segmented-btn" type="button" data-aw-mode="guest" aria-pressed="false">Invitado</button>
        </div>
        <select data-aw-partner aria-label="Integrante 2 registrado">${options}</select>
        <input data-aw-guest type="text" maxlength="60" autocomplete="off" placeholder="Ej. Carlos M. (Invitado)" aria-label="Nombre del compañero sin cuenta" />
      </div>
      <button class="btn btn-sm btn-primary" type="button" data-admin-action="aw-add" data-id="${season.id}" data-category="${cat.key}">+ Agregar Dupla Nominada</button>
    </div>`;
}

const nomineeCell = (n) => `<span class="aw-figs">${nomineeFigures(n, 28)}</span><span class="aw-name">${escapeHTML(nomineeName(n))}</span>`;

function renderAwardSetup(container, { active, nominees, players }, open) {
  let ready = true;
  const cats = AWARD_CATEGORIES.map((c) => {
    const list = nominees.filter((n) => n.category === c.key);
    const ok = list.length >= c.min;
    if (!ok) ready = false;
    return `
      <details class="aw-cat" data-aw-cat="${c.key}" ${open.has(c.key) ? "open" : ""}>
        <summary><span>${c.name}</span><span class="aw-count${ok ? " is-ready" : ""}">${list.length} / ${c.min} mín.</span></summary>
        ${list.length ? `<ul class="aw-list">${list.map((n) => `
          <li>${nomineeCell(n)}<button class="link-btn adm-gm-remove" type="button" data-admin-action="aw-remove" data-id="${n.nominee_id}" aria-label="Quitar a ${escapeHTML(nomineeName(n))}">Quitar</button></li>`).join("")}</ul>` : ""}
        ${nomineeForm(c, active, players)}
      </details>`;
  }).join("");
  container.innerHTML = `
    <p class="adm-award-status">Gala ${escapeHTML(active.season_label)} · en preparación</p>
    <p class="adm-help">Elige a los nominados: mínimo 4 por categoría individual y 3 duplas. Al abrir la votación la lista queda fija.</p>
    ${cats}
    <button class="btn btn-gold btn-block" type="button" data-admin-action="aw-open" data-id="${active.id}" ${ready ? "" : "disabled"}>${ready ? "Abrir Votación Golden Ball" : "Faltan nominados para abrir la votación"}</button>
    ${GALA_PREVIEW}
    <button class="link-btn adm-gm-remove" type="button" data-admin-action="aw-cancel" data-id="${active.id}">Descartar esta gala</button>`;
}

function renderAwardTally(container, { active, nominees, ballots, players }, open) {
  const byNominee = Object.fromEntries(nominees.map((n) => [n.nominee_id, n]));
  const cats = AWARD_CATEGORIES.map((c) => {
    const list = nominees.filter((n) => n.category === c.key); // ya vienen ordenados por puntos
    return `
      <details class="aw-cat" data-aw-cat="${c.key}" ${open.has(c.key) ? "open" : ""}>
        <summary><span>${c.name}</span><span class="aw-count">${list.length ? `${escapeHTML(nomineeName(list[0], { short: true }))} · ${list[0].points}` : "—"}</span></summary>
        <ul class="aw-tally">${list.map((n) => `
          <li>
            <div class="aw-tally-top">${nomineeCell(n)}<b class="aw-points">${n.points}<small> pts</small></b></div>
            <p class="aw-split">🥇 ${n.r1} · 🥈 ${n.r2} · 🥉 ${n.r3}${n.adjustment ? ` · ajuste ${n.adjustment > 0 ? "+" : "−"}${Math.abs(n.adjustment)}` : ""}</p>
            <div class="aw-adjust" role="group" aria-label="Ajustar puntos de ${escapeHTML(nomineeName(n))}">${[-1, 1, 3, 5].map((d) => `<button type="button" data-admin-action="aw-adjust" data-id="${n.nominee_id}" data-delta="${d}">${d > 0 ? "+" : "−"}${Math.abs(d)}</button>`).join("")}</div>
          </li>`).join("")}</ul>
      </details>`;
  }).join("");
  const ballotRows = ballots.map((b) => `
    <li>
      <details class="aw-ballot" data-aw-cat="b-${b.voter_id}" ${open.has(`b-${b.voter_id}`) ? "open" : ""}>
        <summary><span class="aw-figs">${renderAvatarBadge(b.voter, 28)}</span><span class="aw-name">${escapeHTML(b.voter?.full_name || "Cuenta eliminada")}</span></summary>
        <dl>${AWARD_CATEGORIES.map((c) => `<div><dt>${c.name}</dt><dd>${(b.picks?.[c.key] || []).map((id, i) => `${i + 1}º ${escapeHTML(byNominee[id] ? nomineeName(byNominee[id], { short: true }) : "—")}`).join(" · ")}</dd></div>`).join("")}</dl>
        <button class="btn btn-sm btn-danger" type="button" data-admin-action="aw-void" data-id="${active.id}" data-voter="${b.voter_id}" data-name="${escapeHTML(b.voter?.full_name || "este jugador")}">Anular Boleta</button>
      </details>
    </li>`).join("");
  container.innerHTML = `
    <p class="adm-award-status"><span class="live-dot" aria-hidden="true"></span> Votación ${escapeHTML(active.season_label)} abierta</p>
    <p class="adm-help"><strong>${ballots.length}</strong> de ${players.length} jugadores ya votaron. Este escrutinio solo lo ve la administración. Cada ajuste de puntos queda en la bitácora.</p>
    ${cats}
    <h4 class="aw-h">Boletas por jugador</h4>
    ${ballots.length ? `<ul class="aw-ballots">${ballotRows}</ul>` : `<p class="muted adm-help">Todavía no hay boletas.</p>`}
    <button class="btn btn-gold btn-block" type="button" data-admin-action="aw-close" data-id="${active.id}">Cerrar Gala y Proclamar Ganadores</button>
    ${GALA_PREVIEW}`;
}

export function renderAwardAdmin(container, award) {
  // Las secciones que el admin tenía abiertas siguen abiertas tras refrescar
  const open = new Set([...container.querySelectorAll("details[data-aw-cat][open]")].map((d) => d.dataset.awCat));
  const { active, seasons } = award;
  if (active?.status === "setup") return renderAwardSetup(container, award, open);
  if (active?.status === "voting") return renderAwardTally(container, award, open);

  const now = new Date();
  const term = now.getMonth() < 7 ? "Ene-Jul" : "Ago-Dic";
  const closed = seasons.filter((s) => s.status === "closed");
  container.innerHTML = `
    <p class="adm-help">Prepara la gala del semestre, elige a los nominados y abre la votación cuando estén listos.</p>
    <div class="adm-inline">
      <div class="field"><label for="aw-term">Semestre</label>
        <select id="aw-term">${["Ene-Jul", "Ago-Dic"].map((t) => `<option ${t === term ? "selected" : ""}>${t}</option>`).join("")}</select></div>
      <div class="field"><label for="aw-year">Año</label><input id="aw-year" type="number" inputmode="numeric" min="2020" max="2100" value="${now.getFullYear()}" /></div>
      <button class="btn btn-gold" type="button" data-admin-action="aw-init">Preparar Gala</button>
    </div>
    ${GALA_PREVIEW}
    ${closed.length ? `<p class="muted adm-help">Galas publicadas: ${closed.map((s) => escapeHTML(s.season_label)).join(" · ")}</p>` : ""}`;
}
/* =========================================================
   DATOS DEL PANEL
   ========================================================= */

export async function fetchAdminOverview() {
  const [seasonsRes, playersRes, finishedRes, recent] = await Promise.all([
    supabase
      .from("competitions")
      .select("id, name, status, max_goals, created_at, finished_at, champion_entry_id")
      .eq("kind", "season")
      .order("created_at", { ascending: false }),
    supabase.from("profiles").select("id", { count: "exact", head: true }),
    supabase.from("matches").select("id", { count: "exact", head: true }).eq("status", "finished"),
    fetchRecentMatches(30),
  ]);
  if (seasonsRes.error) throw friendlyAdminError(seasonsRes.error, "No se pudo cargar el panel de administración.");

  const seasons = seasonsRes.data || [];
  const active = seasons.find((s) => s.status === "active") || null;

  let progress = null;
  if (active) {
    const { data: ms } = await supabase.from("matches").select("status").eq("competition_id", active.id);
    const total = ms?.length || 0;
    const done = (ms || []).filter((m) => m.status === "finished").length;
    progress = { total, done };
  }

  return {
    active,
    progress,
    archived: seasons.filter((s) => s.status !== "active"),
    players: playersRes.count ?? 0,
    finishedMatches: finishedRes.count ?? 0,
    recent,
  };
}

/* =========================================================
   RENDER
   ========================================================= */

export function renderAdminSeason(container, overview) {
  const { active, progress, archived, players } = overview;
  const n = players;
  const total = (n * (n - 1)) / 2;
  const rounds = n % 2 === 0 ? n - 1 : n;

  const archivedHTML = archived.length
    ? `<ul class="adm-archive">${archived.map((s) => `
        <li><button class="link-btn" type="button" data-open-tournament="${s.id}">${escapeHTML(s.name)}</button>
        <span class="muted">${s.finished_at ? new Date(s.finished_at).toLocaleDateString("es") : ""}</span></li>`).join("")}</ul>`
    : `<p class="muted">Aún no hay temporadas archivadas.</p>`;

  if (active) {
    const pct = progress?.total ? Math.round((progress.done / progress.total) * 100) : 0;
    container.innerHTML = `
      <div class="adm-season is-active">
        <div class="adm-season-head">
          <span class="chip chip-season">★ En curso</span>
          <h3>${escapeHTML(active.name)}</h3>
        </div>
        <span class="tc-progress"><span class="tc-bar"><span style="width:${pct}%"></span></span><span class="tc-count">${progress?.done ?? 0}/${progress?.total ?? 0} partidos</span></span>
        <p class="muted">${MODALITY_LABELS["1v1"]} · a ${active.max_goals} goles. Los alumnos juegan sus partidos desde la pestaña Torneos cuando quieran; quien no juegue queda con 0 PJ.</p>
        <div class="adm-actions">
          <button class="btn btn-ghost" type="button" data-open-tournament="${active.id}">Ver tabla y jornadas</button>
          <button class="btn btn-danger" type="button" data-admin-action="finish-season" data-id="${active.id}">Finalizar Temporada</button>
        </div>
      </div>
      <h4 class="list-title">Temporadas archivadas</h4>
      ${archivedHTML}`;
    return;
  }

  container.innerHTML = `
    <div class="adm-season">
      <p>No hay ninguna Liga Semestral en curso.</p>
      <div class="field">
        <label for="adm-season-name">Nombre de la temporada</label>
        <input id="adm-season-name" type="text" maxlength="60" value="${escapeHTML(defaultSeasonName())}" />
      </div>
      <div class="setup-block">
        <span class="setup-label" id="adm-lbl-goals">Meta de goles por partido</span>
        <div class="segmented" role="group" aria-labelledby="adm-lbl-goals">
          <span class="seg-thumb" aria-hidden="true"></span>
          ${GOAL_TARGETS.map((g, i) => `<button class="segmented-btn" type="button" data-adm-goals="${g}" aria-pressed="${i === 0}">${g}</button>`).join("")}
        </div>
      </div>
      <div class="card tm-summary">
        <p class="kicker">Se generará automáticamente</p>
        <div class="elo-row"><span>Alumnos inscritos (todos los registrados)</span><strong>${n}</strong></div>
        <div class="elo-row"><span>Partidos · ${MODALITY_LABELS["1v1"]}</span><strong>${n >= 3 ? total : "—"}</strong></div>
        <div class="elo-row"><span>Jornadas</span><strong>${n >= 3 ? rounds : "—"}</strong></div>
      </div>
      <button class="btn btn-primary btn-xl btn-block press" type="button" data-admin-action="start-season" ${n < 3 ? "disabled" : ""}>Iniciar Liga Semestral</button>
    </div>
    <h4 class="list-title">Temporadas archivadas</h4>
    ${archivedHTML}`;
}

/** Lista de partidos recientes con botón "Anular". */
export function renderModerationList(container, matches) {
  if (!matches.length) {
    container.innerHTML = `<div class="empty-state">No hay partidos registrados.</div>`;
    return;
  }
  container.innerHTML = matches.map((m, i) => {
    const side = (team) => team.map((p) => `${renderAvatarBadge(p.player, 26)}<span>${escapeHTML(shortName(p.player))}</span>`).join("");
    const when = m.finished_at ? new Date(m.finished_at).toLocaleString("es", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "";
    return `
      <div class="adm-match" style="--i:${i}">
        <div class="adm-match-main">
          <span class="adm-side${m.winner_team === "A" ? " is-winner" : ""}">${side(m.teamA)}</span>
          <strong class="adm-score">${m.score_team_a}–${m.score_team_b}</strong>
          <span class="adm-side${m.winner_team === "B" ? " is-winner" : ""}">${side(m.teamB)}</span>
        </div>
        <div class="adm-match-meta">
          <span class="chip chip-cold">${MODALITY_LABELS[m.modality] || m.modality}</span>
          ${m.competition_id ? `<span class="chip chip-mode">Torneo</span>` : `<span class="chip chip-cold">Libre</span>`}
          <span class="muted">${when}</span>
          <button class="btn btn-danger btn-sm" type="button" data-admin-action="rollback" data-id="${m.id}">Anular</button>
        </div>
      </div>`;
  }).join("");
}

/* =========================================================
   Moderación Grand Masters
   ========================================================= */
export function renderGmModeration(container, data) {
  if (!data) {
    container.innerHTML = `<div class="empty-state">Falta ejecutar supabase/update_v5.sql para habilitar Grand Masters.</div>`;
    return;
  }
  const person = (r) => `
    <span class="adm-gm-who">${renderAvatarBadge(r.player, 34)}
      <span class="adm-gm-names"><b title="${escapeHTML(r.player.full_name)}">${escapeHTML(r.player.full_name)}</b><small>@${escapeHTML(r.player.username)}</small></span>
    </span>`;
  const pending = data.pending.length
    ? `<ul class="adm-gm-list">${data.pending.map((r) => `
        <li class="adm-gm-row">
          ${person(r)}
          <span class="adm-gm-actions">
            <button class="btn btn-sm btn-primary" type="button" data-admin-action="gm-approve" data-id="${r.user_id}">Aprobar</button>
            <button class="btn btn-sm btn-ghost" type="button" data-admin-action="gm-reject" data-id="${r.user_id}">Rechazar</button>
          </span>
        </li>`).join("")}</ul>`
    : `<p class="muted">Sin solicitudes pendientes.</p>`;
  const members = data.members.length
    ? `<ul class="adm-gm-list">${data.members.map((r) => `
        <li class="adm-gm-row">
          ${person(r)}
          <span class="adm-gm-elo">${r.gm_elo} ELO · ${r.purple_coins} ◆</span>
          <span class="adm-gm-actions">
            <button class="btn btn-sm btn-ghost adm-gm-remove" type="button" data-admin-action="gm-remove" data-id="${r.user_id}" data-name="${escapeHTML(r.player.full_name)}">Remover</button>
          </span>
        </li>`).join("")}</ul>`
    : `<p class="muted">El circuito aún no tiene miembros.</p>`;
  const options = Object.values(data.profiles)
    .filter((p) => !data.ids.has(p.id) || data.pending.some((r) => r.user_id === p.id))
    .sort((a, b) => String(a.full_name).localeCompare(String(b.full_name)))
    .map((p) => `<option value="${p.id}">${escapeHTML(p.full_name)} · @${escapeHTML(p.username)}</option>`).join("");
  container.innerHTML = `
    <h4 class="adm-gm-sub">Solicitudes pendientes <span class="chip chip-cold">${data.pending.length}</span></h4>
    ${pending}
    <h4 class="adm-gm-sub">Agregar directamente</h4>
    <div class="adm-gm-add">
      <label class="sr-only" for="adm-gm-user">Jugador</label>
      <select id="adm-gm-user" class="player-select"><option value="">Elegir jugador…</option>${options}</select>
      <button class="btn btn-sm btn-primary" type="button" data-admin-action="gm-add">Agregar</button>
    </div>
    <h4 class="adm-gm-sub">Miembros <span class="chip chip-cold">${data.members.length}</span></h4>
    ${members}`;
}

/* =========================================================
   Contraseñas · recuperación asistida por el admin
   ========================================================= */
export async function fetchPasswordRequests() {
  const [profiles, { data, error }] = await Promise.all([
    import("./rankings.js?v=8.2").then((m) => m.fetchProfilesMap()),
    supabase.from("password_reset_requests").select("id, profile_id, created_at").eq("status", "pending").order("created_at", { ascending: true }),
  ]);
  if (error) {
    if (["PGRST205", "42P01"].includes(error.code)) return null; // sin update_v6
    throw friendlyAdminError(error, "No se pudieron cargar las solicitudes.");
  }
  return { requests: (data || []).filter((r) => profiles[r.profile_id]).map((r) => ({ ...r, player: profiles[r.profile_id] })), profiles };
}

/** Clave temporal legible (sin 0/O ni 1/l para dictarla sin errores). */
export function generateTempPassword(length = 8) {
  const alphabet = "abcdefghjkmnpqrstuvwxyz23456789";
  const buf = new Uint32Array(length);
  crypto.getRandomValues(buf);
  return Array.from(buf, (n) => alphabet[n % alphabet.length]).join("");
}

export async function adminSetTempPassword(userId, password) {
  const { data, error } = await supabase.rpc("admin_set_temp_password", { p_user_id: userId, p_password: password });
  if (error) throw friendlyAdminError(error, "No se pudo asignar la contraseña temporal.");
  return data;
}

export async function adminDismissPasswordRequest(requestId) {
  const { error } = await supabase.rpc("admin_dismiss_password_request", { p_request_id: requestId });
  if (error) throw friendlyAdminError(error, "No se pudo descartar la solicitud.");
}

export function renderPasswordAdmin(container, data) {
  if (!data) {
    container.innerHTML = `<div class="empty-state">Falta ejecutar supabase/update_v6.sql para habilitar la recuperación.</div>`;
    return;
  }
  const time = (iso) => new Date(iso).toLocaleString("es", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  const list = data.requests.length
    ? `<ul class="adm-gm-list">${data.requests.map((r) => `
        <li class="adm-gm-row">
          <span class="adm-gm-who">${renderAvatarBadge(r.player, 34)}
            <span class="adm-gm-names"><b title="${escapeHTML(r.player.full_name)}">${escapeHTML(r.player.full_name)}</b><small>@${escapeHTML(r.player.username)} · ${time(r.created_at)}</small></span>
          </span>
          <span class="adm-gm-actions">
            <button class="btn btn-sm btn-primary" type="button" data-admin-action="pw-temp" data-id="${r.profile_id}" data-name="${escapeHTML(r.player.full_name)}">Clave temporal</button>
            <button class="btn btn-sm btn-ghost" type="button" data-admin-action="pw-dismiss" data-id="${r.id}">Descartar</button>
          </span>
        </li>`).join("")}</ul>`
    : `<p class="muted">Sin solicitudes pendientes.</p>`;
  const options = Object.values(data.profiles)
    .sort((a, b) => String(a.full_name).localeCompare(String(b.full_name)))
    .map((p) => `<option value="${p.id}">${escapeHTML(p.full_name)} · @${escapeHTML(p.username)}</option>`).join("");
  container.innerHTML = `
    ${list}
    <h4 class="adm-gm-sub">Asignar a cualquier jugador</h4>
    <div class="adm-gm-add">
      <label class="sr-only" for="adm-pw-user">Jugador</label>
      <select id="adm-pw-user" class="player-select"><option value="">Elegir jugador…</option>${options}</select>
      <button class="btn btn-sm btn-primary" type="button" data-admin-action="pw-temp-any">Clave temporal</button>
    </div>
    <p id="adm-pw-result" class="adm-pw-result hidden" role="status"></p>`;
}
