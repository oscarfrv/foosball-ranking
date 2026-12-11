import { supabase } from "./supabaseClient.js?v=8.1";
import { hasV2Columns } from "./auth.js?v=8.1";
import { renderAvatarBadge, DEFAULT_AVATAR } from "./avatarRenderer.js?v=8.1";
import { renderReigningMotes } from "./trophies.js?v=8.1";
import { fetchProfilesMap } from "./rankings.js?v=8.1";
import { MODALITY, GOAL_TARGETS, teamElo } from "./matchEngine.js?v=8.1";

/* =========================================================
   Torneos · FOOSLEAGUE
   Liga (todos contra todos) y Eliminación Directa (llaves)
   ========================================================= */

export const FORMATS = Object.freeze({
  LEAGUE: "league",
  KNOCKOUT: "knockout",
  DYP: "dyp",
  ROTATION: "rotation", // modo independiente (1v1 o 2v2), se juega en la mesa sin calendario
});

export const FORMAT_LABELS = {
  league: "Liga",
  knockout: "Eliminación Directa",
  dyp: "Monster DYP",
  rotation: "Rotación por Gol",
};

/** Rotación por Gol: mínimo 3 jugadores (1v1) o 3 duplas (2v2). */
export const ROTATION_TOURNAMENT_MIN = 3;

export const DYP_TOURNAMENT_MIN = 4;

export const KNOCKOUT_SIZES = [4, 8, 16];
export const LEAGUE_MIN = 3;
// V7: la Liga no tiene tope de participantes (16, 20, 32, 50+): round-robin dinámico

const POINTS_WIN = 3;
const POINTS_LOSS = 0;

/* ---------- Utilidades ---------- */

function escapeHTML(value) {
  return String(value ?? "").replace(/[&<>"']/g, (c) => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]
  ));
}

const shortName = (p) => p?.nickname || String(p?.full_name || "").split(/\s+/)[0] || `@${p?.username ?? "?"}`;

/** Nombre visible de un inscrito (jugador o pareja). */
/** Motes vigentes de los integrantes de un inscrito. */
export const entryMotes = (entry) => (entry?.players || []).map((p) => renderReigningMotes(p.id)).join("");

export function entryName(entry) {
  if (!entry) return "Por definir";
  if (entry.name) return entry.name;
  return (entry.players || []).map(shortName).join(" & ") || "—";
}

function entryFigures(entry, size = 30) {
  if (!entry) return `<span class="fig-badge fig-badge--empty" style="--fig-size:${size}px" aria-hidden="true">?</span>`;
  return (entry.players || []).map((p) => renderAvatarBadge(p, size)).join("");
}

export function roundLabel(round, totalRounds) {
  const fromEnd = totalRounds - round;
  if (fromEnd === 0) return "Final";
  if (fromEnd === 1) return "Semifinals";
  if (fromEnd === 2) return "Quarterfinals";
  if (fromEnd === 3) return "Round of 16";
  return `Round ${round}`;
}

/* =========================================================
   ALGORITMOS
   ========================================================= */

/**
 * Round-Robin por el método del círculo.
 * Con número impar se añade un "descanso" (bye) que no genera partido.
 * @param {Array} participants  inscritos en orden de semilla
 * @returns {Array<{ round:number, slot:number, a:number, b:number }>}  a/b = índice de semilla
 */
export function generateRoundRobinFixtures(participants) {
  const n = participants.length;
  if (n < 2) return [];

  const idx = participants.map((_, i) => i);
  if (n % 2 === 1) idx.push(null); // descanso
  const total = idx.length;
  const rounds = total - 1;
  const half = total / 2;

  const fixtures = [];
  let rotation = idx.slice();

  for (let r = 0; r < rounds; r++) {
    let slot = 0;
    for (let i = 0; i < half; i++) {
      const home = rotation[i];
      const away = rotation[total - 1 - i];
      if (home === null || away === null) continue;
      // Alterna local/visitante (esquema de Berger) para que nadie sea siempre "Equipo A"
      const swap = i === 0 ? r % 2 === 1 : false;
      fixtures.push({ round: r + 1, slot: slot++, a: swap ? away : home, b: swap ? home : away });
    }
    // Rota todos menos el primero
    rotation = [rotation[0], rotation[total - 1], ...rotation.slice(1, total - 1)];
  }
  return fixtures;
}

/** Orden estándar de cabezas de serie: 1 vs N, y los mejores solo se cruzan al final. */
function seedOrder(n) {
  let seeds = [1];
  while (seeds.length < n) {
    const len = seeds.length * 2;
    seeds = seeds.flatMap((s) => [s, len + 1 - s]);
  }
  return seeds;
}

/**
 * Llaves de eliminación directa para 4, 8 o 16 inscritos (ya ordenados por semilla).
 * Ronda 1 con rivales definidos; las siguientes quedan vacías hasta que avancen los ganadores.
 * @returns {Array<{ round:number, slot:number, a:number|null, b:number|null }>}
 */
export function generateBracketStructure(participants) {
  const n = participants.length;
  if (!KNOCKOUT_SIZES.includes(n)) {
    throw new Error(`La eliminación directa necesita ${KNOCKOUT_SIZES.join(", ")} participantes.`);
  }
  const order = seedOrder(n);
  const rounds = Math.log2(n);
  const fixtures = [];

  for (let i = 0; i < n / 2; i++) {
    fixtures.push({ round: 1, slot: i, a: order[2 * i] - 1, b: order[2 * i + 1] - 1 });
  }
  for (let r = 2; r <= rounds; r++) {
    const count = n / 2 ** r;
    for (let s = 0; s < count; s++) fixtures.push({ round: r, slot: s, a: null, b: null });
  }
  return fixtures;
}

/**
 * Tabla de liga.
 * Orden estricto: PTS desc > DG desc > GF desc > ELO desc.
 * @param {Array} matches       partidos del torneo (con entry_a, entry_b, status, scores, winner_team)
 * @param {Array} participants  inscritos hidratados ({ id, players: [...] })
 * @param {string} modality
 */
export function calculateLeagueTable(matches, participants, modality = MODALITY.SINGLES) {
  const rows = Object.fromEntries(participants.map((e) => [e.id, {
    entry: e,
    played: 0, won: 0, lost: 0, gf: 0, ga: 0, gd: 0, pts: 0,
    form: [],
    elo: Math.round(teamElo(e.players || [], modality)),
  }]));

  matches
    .filter((m) => m.status === "finished" && rows[m.entry_a] && rows[m.entry_b])
    .sort((a, b) => new Date(a.finished_at || 0) - new Date(b.finished_at || 0))
    .forEach((m) => {
      const A = rows[m.entry_a];
      const B = rows[m.entry_b];
      const sa = Number(m.score_team_a) || 0;
      const sb = Number(m.score_team_b) || 0;
      const aWon = m.winner_team === "A";

      A.played += 1; B.played += 1;
      A.gf += sa; A.ga += sb;
      B.gf += sb; B.ga += sa;
      if (aWon) {
        A.won += 1; B.lost += 1;
        A.pts += POINTS_WIN; B.pts += POINTS_LOSS;
        A.form.push("V"); B.form.push("D");
      } else {
        B.won += 1; A.lost += 1;
        B.pts += POINTS_WIN; A.pts += POINTS_LOSS;
        B.form.push("V"); A.form.push("D");
      }
    });

  const table = Object.values(rows).map((r) => ({ ...r, gd: r.gf - r.ga, form: r.form.slice(-5) }));
  table.sort((x, y) =>
    y.pts - x.pts ||
    y.gd - x.gd ||
    y.gf - x.gf ||
    y.elo - x.elo ||
    entryName(x.entry).localeCompare(entryName(y.entry))
  );
  return table.map((r, i) => ({ ...r, position: i + 1 }));
}

/* =========================================================
   SUPABASE
   ========================================================= */

function friendlyError(error, fallback) {
  const msg = error?.message || "";
  const map = {
    invalid_name: "El nombre debe tener entre 3 y 60 caracteres.",
    invalid_entry_count: "Número de participantes no válido para ese formato.",
    duplicate_player: "Un jugador no puede estar inscrito dos veces.",
    unknown_player: "Uno de los jugadores ya no existe.",
    invalid_team_size: "Las parejas deben tener exactamente 2 jugadores.",
    invalid_fixtures: "El calendario generado no es válido. Inténtalo de nuevo.",
    not_authenticated: "Tu sesión expiró. Vuelve a iniciar sesión.",
    invalid_goal_target: "Meta de goles no válida.",
  };
  const key = Object.keys(map).find((k) => msg.includes(k));
  if (key) return new Error(map[key]);
  if (error?.code === "PGRST202" || error?.code === "PGRST205" || error?.code === "42703")
    return new Error("Faltan scripts SQL en Supabase (supabase/tournaments.sql y supabase/update_v6.sql).");
  if (error?.code === "23514" || error?.code === "23502")
    return new Error(`${fallback} La base rechazó un valor: ejecuta supabase/update_v6.sql. (Detalle: ${error.code} ${msg})`);
  // Antes el error real quedaba oculto: ahora se muestra para poder diagnosticarlo
  return new Error(error ? `${fallback} (Detalle técnico: ${error.code || "?"} ${msg})` : fallback);
}

/**
 * Agrupa jugadores en inscritos.
 * 1v1 → un jugador por inscrito. 2v2 → parejas en el orden recibido (1+2, 3+4…).
 * @param {Array} players  perfiles
 * @param {string} modality
 * @returns {Array<Array>}  lista de equipos (arrays de perfiles)
 */
export function buildTeams(players, modality) {
  if (modality === MODALITY.DOUBLES) {
    const teams = [];
    for (let i = 0; i + 1 < players.length; i += 2) teams.push([players[i], players[i + 1]]);
    return teams;
  }
  return players.map((p) => [p]);
}

/** Reglas de inscripción por formato (devuelve null si es válido o el mensaje de error). */
export function validateParticipants(format, modality, teams, playersCount) {
  if (modality === MODALITY.DOUBLES && playersCount % 2 === 1)
    return "En 2v2 el número de jugadores debe ser par para formar parejas.";
  const n = teams.length;
  if (format === FORMATS.ROTATION) {
    if (n < ROTATION_TOURNAMENT_MIN) return `La Rotación por Gol necesita al menos ${ROTATION_TOURNAMENT_MIN} ${modality === MODALITY.DOUBLES ? "duplas" : "jugadores"}.`;
    return null;
  }
  if (format === FORMATS.LEAGUE) {
    if (n < LEAGUE_MIN) return `La liga necesita al menos ${LEAGUE_MIN} ${modality === MODALITY.DOUBLES ? "parejas" : "jugadores"}.`;
  } else if (!KNOCKOUT_SIZES.includes(n)) {
    return `La eliminación directa necesita exactamente 4, 8 o 16 ${modality === MODALITY.DOUBLES ? "parejas" : "jugadores"} (tienes ${n}).`;
  }
  return null;
}

/**
 * Crea un torneo completo (torneo + inscritos + calendario) en una transacción.
 * @param {{ name:string, format:'league'|'knockout', modality:'1v1'|'2v2', goalLimit:5|7|10, participants:Array<Array<profile>> }} params
 *        participants = equipos (cada uno un array con 1 o 2 perfiles)
 * @returns {Promise<string>} id del torneo
 */
export async function createTournament({ name, format, modality, goalLimit, participants }) {
  const cleanName = String(name || "").trim();
  if (cleanName.length < 3) throw new Error("Ponle un nombre al torneo (mínimo 3 caracteres).");
  if (!Object.values(FORMATS).includes(format)) throw new Error("Formato no válido.");
  if (!Object.values(MODALITY).includes(modality)) throw new Error("Modalidad no válida.");
  if (!GOAL_TARGETS.includes(goalLimit)) throw new Error("Meta de goles no válida.");

  const playersCount = participants.flat().length;
  const problem = validateParticipants(format, modality, participants, playersCount);
  if (problem) throw new Error(problem);

  const ids = participants.flat().map((p) => p.id);
  if (new Set(ids).size !== ids.length) throw new Error("Un jugador no puede estar inscrito dos veces.");

  // Cabezas de serie por ELO de la modalidad (los más fuertes se cruzan lo más tarde posible)
  const seeded = participants
    .map((team) => ({ team, elo: teamElo(team, modality) }))
    .sort((a, b) => b.elo - a.elo)
    .map((x) => x.team);

  const fixtures = format === FORMATS.LEAGUE
    ? generateRoundRobinFixtures(seeded)
    : generateBracketStructure(seeded);

  const entries = seeded.map((team, seed) => ({
    seed,
    name: modality === MODALITY.DOUBLES ? team.map(shortName).join(" & ") : null,
    player_ids: team.map((p) => p.id),
  }));

  const { data, error } = await supabase.rpc("create_tournament", {
    p_name: cleanName,
    p_format: format,
    p_modality: modality,
    p_max_goals: goalLimit,
    p_entries: entries,
    p_fixtures: fixtures,
  });
  if (error) throw friendlyError(error, "No se pudo crear el torneo.");
  return data;
}

/** Lista de torneos con progreso y campeón. */
export async function fetchTournaments() {
  const { data: comps, error } = await supabase
    .from("competitions")
    .select("id, name, format, modality, max_goals, status, created_at, finished_at, champion_entry_id, kind, created_by")
    .order("created_at", { ascending: false });
  if (error) throw friendlyError(error, "No se pudieron cargar los torneos.");
  if (!comps?.length) return [];

  const compIds = comps.map((c) => c.id);
  const [profiles, entriesRes, matchesRes] = await Promise.all([
    fetchProfilesMap(),
    supabase.from("competition_entries").select("id, competition_id, seed, name, player_ids").in("competition_id", compIds),
    supabase.from("matches").select("id, competition_id, status").in("competition_id", compIds),
  ]);
  if (entriesRes.error || matchesRes.error)
    throw friendlyError(entriesRes.error || matchesRes.error, "No se pudieron cargar los torneos.");

  return comps.map((c) => {
    const entries = (entriesRes.data || [])
      .filter((e) => e.competition_id === c.id)
      .map((e) => hydrateEntry(e, profiles));
    const ms = (matchesRes.data || []).filter((m) => m.competition_id === c.id);
    const done = ms.filter((m) => m.status === "finished").length;
    return {
      ...c,
      entries,
      total: ms.length,
      done,
      champion: entries.find((e) => e.id === c.champion_entry_id) || null,
    };
  });
}

function hydrateEntry(e, profiles) {
  return {
    ...e,
    players: (e.player_ids || []).map((id) => profiles[id] || {
      id, full_name: "Jugador eliminado", username: "?", avatar: DEFAULT_AVATAR, elo_singles: 0, elo_doubles: 0,
    }),
  };
}

/** Torneo completo: inscritos hidratados, partidos ordenados y perfiles frescos (ELO actual). */
export async function fetchTournamentDetails(tournamentId) {
  // Con update_v2: parejas sorteadas (DYP), sets y estado de confirmación
  const v2 = await hasV2Columns();
  const matchCols = "id, competition_id, round, bracket_slot, entry_a, entry_b, status, score_team_a, score_team_b, winner_team, started_at, finished_at"
    + (v2 ? ", team_a_ids, team_b_ids, confirmation_status, submitted_by, is_dyp" : "");
  const [profiles, compRes, entriesRes, matchesRes] = await Promise.all([
    fetchProfilesMap(),
    supabase
      .from("competitions")
      .select("id, name, format, modality, max_goals, status, created_at, finished_at, champion_entry_id, kind, created_by")
      .eq("id", tournamentId)
      .maybeSingle(),
    supabase
      .from("competition_entries")
      .select("id, competition_id, seed, name, player_ids")
      .eq("competition_id", tournamentId)
      .order("seed", { ascending: true }),
    supabase
      .from("matches")
      .select(matchCols)
      .eq("competition_id", tournamentId)
      .order("round", { ascending: true })
      .order("bracket_slot", { ascending: true }),
  ]);

  const err = compRes.error || entriesRes.error || matchesRes.error;
  if (err) throw friendlyError(err, "No se pudo cargar el torneo.");
  if (!compRes.data) throw new Error("Ese torneo ya no existe.");

  const entries = (entriesRes.data || []).map((e) => hydrateEntry(e, profiles));
  const entriesById = Object.fromEntries(entries.map((e) => [e.id, e]));
  // En DYP cada partido tiene sus parejas sorteadas: se crean "inscritos" sintéticos
  const pairEntry = (ids) => (ids?.length ? hydrateEntry({ id: null, name: null, player_ids: ids }, profiles) : null);
  const matches = (matchesRes.data || []).map((m) => ({
    ...m,
    a: compRes.data?.format === FORMATS.DYP ? pairEntry(m.team_a_ids) : entriesById[m.entry_a] || null,
    b: compRes.data?.format === FORMATS.DYP ? pairEntry(m.team_b_ids) : entriesById[m.entry_b] || null,
  }));
  const totalRounds = matches.reduce((max, m) => Math.max(max, m.round || 0), 0);

  return {
    competition: compRes.data,
    entries,
    entriesById,
    matches,
    totalRounds,
    profiles,
    champion: entriesById[compRes.data.champion_entry_id] || null,
  };
}

/**
 * Próximo partido programado del jugador en torneos activos
 * (prioriza la Liga Semestral oficial; después, la jornada más baja).
 * @returns {Promise<null | { competition, match, me, rival }>}
 */
export async function fetchMyNextMatch(userId) {
  if (!userId) return null;
  const { data: comps, error } = await supabase
    .from("competitions")
    .select("id, name, format, modality, max_goals, status, kind")
    .eq("status", "active");
  if (error || !comps?.length) return null;

  const compIds = comps.map((c) => c.id);
  const { data: entries } = await supabase
    .from("competition_entries")
    .select("id, competition_id, name, player_ids")
    .in("competition_id", compIds)
    .contains("player_ids", [userId]);
  if (!entries?.length) return null;

  const myEntryIds = entries.map((e) => e.id);
  const v2 = await hasV2Columns();
  // Partidos por inscripción (liga / llaves) y, con v2, por pareja sorteada (DYP)
  const orFilter = [`entry_a.in.(${myEntryIds.join(",")})`, `entry_b.in.(${myEntryIds.join(",")})`];
  if (v2) orFilter.push(`team_a_ids.cs.{${userId}}`, `team_b_ids.cs.{${userId}}`);
  const { data: matches } = await supabase
    .from("matches")
    .select("id, competition_id, round, bracket_slot, entry_a, entry_b, status" + (v2 ? ", team_a_ids, team_b_ids" : ""))
    .in("competition_id", compIds)
    .eq("status", "scheduled")
    .or(orFilter.join(","))
    .order("round", { ascending: true })
    .limit(50);
  if (!matches?.length) return null;

  const byComp = Object.fromEntries(comps.map((c) => [c.id, c]));
  matches.sort((a, b) =>
    (byComp[b.competition_id]?.kind === "season") - (byComp[a.competition_id]?.kind === "season") ||
    a.round - b.round
  );
  const match = matches[0];
  const profiles = await fetchProfilesMap();

  // DYP: las parejas viven en el propio partido
  if (match.team_a_ids?.length && byComp[match.competition_id]?.format === FORMATS.DYP) {
    const mineA = match.team_a_ids.includes(userId);
    const pair = (ids) => hydrateEntry({ id: null, name: null, player_ids: ids }, profiles);
    return {
      competition: byComp[match.competition_id],
      match,
      me: pair(mineA ? match.team_a_ids : match.team_b_ids),
      rival: pair(mineA ? match.team_b_ids : match.team_a_ids),
    };
  }

  const rivalEntryId = myEntryIds.includes(match.entry_a) ? match.entry_b : match.entry_a;
  const meEntry = entries.find((e) => e.id === match.entry_a || e.id === match.entry_b);
  const { data: rivalEntry } = await supabase.from("competition_entries").select("id, name, player_ids").eq("id", rivalEntryId).maybeSingle();
  return {
    competition: byComp[match.competition_id],
    match,
    me: meEntry ? hydrateEntry(meEntry, profiles) : null,
    rival: rivalEntry ? hydrateEntry(rivalEntry, profiles) : null,
  };
}

/* =========================================================
   MONSTER DYP (Draw Your Partner)
   Inscripción individual; antes de cada ronda se sortean parejas
   entre los jugadores presentes (check-in).
   ========================================================= */

function friendlyDypError(error, fallback) {
  const msg = error?.message || "";
  const map = {
    round_in_progress: "Aún hay partidos de la ronda actual sin jugar o sin confirmar.",
    not_organizer: "Solo quien creó el torneo (o un admin) puede sortear rondas o finalizarlo.",
    player_not_registered: "Hay jugadores que no están inscritos en el torneo.",
    invalid_round: "El sorteo de la ronda no es válido.",
    invalid_entry_count: "Un Monster DYP necesita entre 4 y 64 jugadores.",
    competition_closed: "El torneo ya terminó.",
    rotation_incomplete_schedule: "El calendario no cubre todas las parejas posibles. Inténtalo de nuevo.",
    rotation_incomplete: "Aún quedan partidos de la rotación completa: el torneo no se puede cerrar hasta jugarlos todos.",
    tiebreak_required: "Empate en el primer lugar: falta jugar el desempate directo.",
    rotation_exists: "Este torneo ya tiene su calendario de rotación.",
  };
  const key = Object.keys(map).find((k) => msg.includes(k));
  if (key) return new Error(map[key]);
  return friendlyError(error, fallback);
}

export async function createDypTournament({ name, goalLimit, players }) {
  const cleanName = String(name || "").trim();
  if (cleanName.length < 3) throw new Error("Ponle un nombre al torneo (mínimo 3 caracteres).");
  if (!GOAL_TARGETS.includes(goalLimit)) throw new Error("Meta de goles no válida.");
  if (players.length < DYP_TOURNAMENT_MIN) throw new Error(`Un Monster DYP necesita al menos ${DYP_TOURNAMENT_MIN} jugadores presentes.`);
  const { data, error } = await supabase.rpc("create_dyp_tournament", {
    p_name: cleanName,
    p_max_goals: goalLimit,
    p_player_ids: players.map((p) => p.id),
  });
  if (error) throw friendlyDypError(error, "No se pudo crear el Monster DYP.");
  return data;
}

/** Sortea y guarda la siguiente ronda. `matches` = [{ a:[id,id], b:[id,id] }]. */
export async function drawDypRound(competitionId, matches) {
  const { data, error } = await supabase.rpc("draw_dyp_round", { p_competition_id: competitionId, p_matches: matches });
  if (error) throw friendlyDypError(error, "No se pudo sortear la ronda.");
  return data;
}

/**
 * Rotación completa del Monster DYP: guarda TODO el calendario de una vez.
 * El servidor verifica que cada pareja posible juegue junta al menos una vez.
 */
export async function createDypRotation(competitionId, rounds) {
  const { data, error } = await supabase.rpc("create_dyp_rotation", { p_competition_id: competitionId, p_rounds: rounds });
  if (error) {
    if (error.code === "PGRST202") throw new Error("Falta ejecutar supabase/update_v6.sql (rotación completa DYP).");
    throw friendlyDypError(error, "No se pudo generar la rotación completa.");
  }
  return data;
}

export async function finishDypTournament(competitionId) {
  const { data, error } = await supabase.rpc("finish_dyp_tournament", { p_competition_id: competitionId });
  if (error) throw friendlyDypError(error, "No se pudo finalizar el torneo.");
  return data;
}

/** Partidos jugados por jugador (para rotar descansos en el sorteo). */
export function dypPlayedCount(matches) {
  const count = {};
  matches.filter((m) => m.status === "finished" || m.status === "pending").forEach((m) => {
    [...(m.team_a_ids || []), ...(m.team_b_ids || [])].forEach((id) => (count[id] = (count[id] || 0) + 1));
  });
  return count;
}

/** Clasificación individual del Monster DYP: PTS > DG > GF > ELO 2v2. */
export function calculateDypTable(matches, entries) {
  const rows = Object.fromEntries(entries.map((e) => {
    const p = e.players[0];
    return [p.id, { entry: e, player: p, played: 0, won: 0, lost: 0, gf: 0, ga: 0, pts: 0, form: [], elo: Number(p.elo_doubles) || 0 }];
  }));
  matches
    .filter((m) => m.status === "finished")
    .sort((a, b) => new Date(a.finished_at || 0) - new Date(b.finished_at || 0))
    .forEach((m) => {
      const apply = (ids, gf, ga, won) => ids.forEach((id) => {
        const r = rows[id];
        if (!r) return;
        r.played += 1; r.gf += gf; r.ga += ga;
        if (won) { r.won += 1; r.pts += POINTS_WIN; r.form.push("V"); } else { r.lost += 1; r.form.push("D"); }
      });
      apply(m.team_a_ids || [], Number(m.score_team_a) || 0, Number(m.score_team_b) || 0, m.winner_team === "A");
      apply(m.team_b_ids || [], Number(m.score_team_b) || 0, Number(m.score_team_a) || 0, m.winner_team === "B");
    });
  const table = Object.values(rows).map((r) => ({ ...r, gd: r.gf - r.ga, form: r.form.slice(-5) }));
  table.sort((x, y) => y.pts - x.pts || y.gd - x.gd || y.gf - x.gf || y.elo - x.elo);
  return table.map((r, i) => ({ ...r, position: i + 1 }));
}

/**
 * Propaga el ganador de un partido de llave a la siguiente ronda (o corona campeón).
 * El guardado del partido ya lo hace en la misma transacción; esta función sirve
 * para re-sincronizar manualmente (es idempotente en el servidor).
 * @returns {Promise<{ advanced:boolean, finished?:boolean, next_match_id?:string, champion_entry_id?:string }>}
 */
export async function advanceBracketWinner(tournamentId, matchId, winnerId) {
  const details = await fetchTournamentDetails(tournamentId);
  const match = details.matches.find((m) => m.id === matchId);
  if (!match) throw new Error("Ese partido no pertenece al torneo.");
  if (match.status !== "finished") throw new Error("El partido aún no tiene resultado.");

  const realWinner = match.winner_team === "A" ? match.entry_a : match.entry_b;
  if (winnerId && winnerId !== realWinner) throw new Error("El ganador indicado no coincide con el resultado guardado.");

  const { data, error } = await supabase.rpc("advance_bracket_winner", { p_match_id: matchId });
  if (error) throw friendlyError(error, "No se pudo avanzar la llave.");
  return data;
}

/* =========================================================
   RENDER
   ========================================================= */

/** Tarjeta de torneo para la lista. */
export function renderTournamentList(container, tournaments, { meId = null } = {}) {
  if (!tournaments.length) {
    container.innerHTML = `
      <div class="empty-state">
        <p><strong>Aún no hay torneos.</strong></p>
        <p>Crea el primero: liga de todos contra todos o eliminación directa.</p>
      </div>`;
    return;
  }

  const section = (title, list) => list.length ? `
    <h3 class="list-title">${title}</h3>
    <div class="tourney-grid">${list.map((t, i) => tourneyCard(t, i, meId)).join("")}</div>` : "";

  container.innerHTML =
    section("En juego", tournaments.filter((t) => t.status !== "finished")) +
    section("Finalizados", tournaments.filter((t) => t.status === "finished"));
}

function tourneyCard(t, i, meId) {
  const pct = t.total ? Math.round((t.done / t.total) * 100) : 0;
  const mine = t.entries.some((e) => e.player_ids?.includes(meId));
  const finished = t.status === "finished";
  const figs = t.entries.slice(0, 8).map((e) => e.players.map((p) => renderAvatarBadge(p, 28)).join("")).join("");

  return `
    <button class="tourney-card${finished ? " is-finished" : ""}${mine ? " is-mine" : ""}" type="button" data-open-tournament="${t.id}" style="--i:${i}">
      <span class="tc-top">
        ${t.kind === "season" ? `<span class="chip chip-season">★ Liga Oficial</span>` : `<span class="chip chip-mode">${FORMAT_LABELS[t.format] || t.format}</span>`}
        <span class="chip chip-cold">${t.modality === "2v2" ? "2v2" : "1v1"} · a ${t.max_goals}</span>
        ${mine ? `<span class="chip chip-me">Inscrito</span>` : ""}
      </span>
      <span class="tc-name">${escapeHTML(t.name)}</span>
      ${finished && t.champion
        ? `<span class="tc-champ">🏆 ${t.champion.players.map((p) => renderAvatarBadge(p, 26)).join("")}<strong>${escapeHTML(entryName(t.champion))}</strong></span>${entryMotes(t.champion)}`
        : `<span class="tc-figs">${figs}${t.entries.length > 8 ? `<span class="more">+${t.entries.length - 8}</span>` : ""}</span>`}
      <span class="tc-progress" aria-label="${t.done} de ${t.total} partidos jugados">
        <span class="tc-bar"><span style="width:${pct}%"></span></span>
        <span class="tc-count">${t.done}/${t.total}</span>
      </span>
    </button>`;
}

/** Tabla de posiciones de liga. */
export function renderLeagueTable(container, table, { meId = null, finished = false } = {}) {
  if (!table.length) {
    container.innerHTML = `<div class="empty-state">Sin participantes.</div>`;
    return;
  }

  const rows = table.map((r, i) => {
    const mine = r.entry.player_ids?.includes(meId);
    const podium = r.position <= 3 && r.played > 0 ? ` lt-row--p${r.position}` : "";
    const champ = finished && r.position === 1 ? `<span class="chip chip-gold">Campeón</span>` : "";
    return `
      <tr class="lt-row${podium}${mine ? " is-me" : ""}" style="--i:${i}">
        <td class="lt-pos"><span class="pos-badge${r.position <= 3 && r.played ? ` pos-badge--${["gold", "silver", "bronze"][r.position - 1]}` : ""}">${r.position}</span></td>
        <td class="lt-team">
          <span class="lt-figs">${entryFigures(r.entry, 32)}</span>
          <span class="lt-names">
            <span class="lt-name">${escapeHTML(entryName(r.entry))} ${champ}</span>
            ${entryMotes(r.entry)}
            <span class="lt-form">${r.form.map((f) => `<i class="form-dot form-dot--${f === "V" ? "w" : "l"}" title="${f === "V" ? "Victoria" : "Derrota"}">${f}</i>`).join("")}</span>
          </span>
        </td>
        <td>${r.played}</td>
        <td class="lt-hide-sm">${r.won}</td>
        <td class="lt-hide-sm">${r.lost}</td>
        <td class="lt-hide-sm">${r.gf}</td>
        <td class="lt-hide-sm">${r.ga}</td>
        <td class="${r.gd > 0 ? "up" : r.gd < 0 ? "down" : ""}">${r.gd > 0 ? "+" : ""}${r.gd}</td>
        <td class="lt-pts">${r.pts}</td>
      </tr>`;
  }).join("");

  container.innerHTML = `
    <div class="lt-wrap">
      <table class="league-table">
        <thead>
          <tr>
            <th scope="col" class="lt-pos">#</th>
            <th scope="col" class="lt-team">Jugador / Equipo</th>
            <th scope="col" title="Partidos jugados">PJ</th>
            <th scope="col" class="lt-hide-sm" title="Partidos ganados">PG</th>
            <th scope="col" class="lt-hide-sm" title="Partidos perdidos">PP</th>
            <th scope="col" class="lt-hide-sm" title="Goles a favor">GF</th>
            <th scope="col" class="lt-hide-sm" title="Goles en contra">GC</th>
            <th scope="col" title="Diferencia de goles">DG</th>
            <th scope="col" class="lt-pts" title="Puntos">PTS</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
    </div>
    <p class="lt-legend muted">Victoria = ${POINTS_WIN} pts · Derrota = ${POINTS_LOSS} pts · Desempate: DG, GF, ELO</p>`;
}

/** Línea de un inscrito dentro de una tarjeta de partido. */
function sideRow(entry, score, isWinner, finished) {
  return `
    <div class="mt-side${isWinner ? " is-winner" : ""}${finished && !isWinner ? " is-loser" : ""}${entry ? "" : " is-tbd"}">
      <span class="mt-figs">${entryFigures(entry, 26)}</span>
      <span class="mt-name">${escapeHTML(entryName(entry))}</span>
      <span class="mt-score">${finished ? score : ""}</span>
    </div>`;
}

/** Tarjeta compacta de partido (se usa en llaves y fixture). */
function matchTile(m, { canPlay, meId }) {
  const finished = m.status === "finished";
  const mine = [m.a, m.b].some((e) => e?.player_ids?.includes(meId));
  const action = finished
    ? `<span class="mt-state mt-state--done">Final</span>`
    : m.status === "scheduled" && canPlay
      ? `<button class="mt-play press" type="button" data-play-match="${m.id}">▶ Jugar</button>`
      : m.status === "pending"
        ? `<span class="mt-state mt-state--pending">Por confirmar · ${m.score_team_a}–${m.score_team_b}</span>`
        : `<span class="mt-state">${m.status === "waiting" ? "Por definir" : m.status === "cancelled" ? "No disputado" : "Pendiente"}</span>`;

  return `
    <div class="match-tile${finished ? " is-done" : ""}${mine ? " is-mine" : ""}" data-match="${m.id}">
      ${sideRow(m.a, m.score_team_a, finished && m.winner_team === "A", finished)}
      ${sideRow(m.b, m.score_team_b, finished && m.winner_team === "B", finished)}
      <div class="mt-foot">${action}</div>
    </div>`;
}

/**
 * Cuadro de eliminación directa.
 * Cada ronda es una columna; las parejas de partidos se unen con conectores hacia la siguiente.
 */
export function renderBracket(container, details, { meId = null } = {}) {
  const { matches, totalRounds, competition, champion } = details;
  const canPlay = competition.status === "active";
  if (!matches.length) {
    container.innerHTML = `<div class="empty-state">Este torneo no tiene llaves.</div>`;
    return;
  }

  const columns = [];
  for (let r = 1; r <= totalRounds; r++) {
    const roundMatches = matches.filter((m) => m.round === r).sort((a, b) => a.bracket_slot - b.bracket_slot);
    const isLast = r === totalRounds;

    let slotsHTML = "";
    if (isLast) {
      slotsHTML = `<div class="bk-pair bk-pair--final">${roundMatches.map((m) => `<div class="bk-cell">${matchTile(m, { canPlay, meId })}</div>`).join("")}</div>`;
    } else {
      for (let i = 0; i < roundMatches.length; i += 2) {
        slotsHTML += `
          <div class="bk-pair">
            <div class="bk-cell">${matchTile(roundMatches[i], { canPlay, meId })}</div>
            ${roundMatches[i + 1] ? `<div class="bk-cell">${matchTile(roundMatches[i + 1], { canPlay, meId })}</div>` : ""}
          </div>`;
      }
    }

    columns.push(`
      <section class="bk-round${r > 1 ? " bk-round--in" : ""}${isLast ? " bk-round--last" : ""}" aria-label="${roundLabel(r, totalRounds)}" style="--i:${r - 1}">
        <h4 class="bk-title">${roundLabel(r, totalRounds)}</h4>
        <div class="bk-slots">${slotsHTML}</div>
      </section>`);
  }

  const champCol = `
    <section class="bk-round bk-round--champ" aria-label="Campeón">
      <h4 class="bk-title">Campeón</h4>
      <div class="bk-slots">
        <div class="bk-champion${champion ? " is-crowned" : ""}">
          <span class="bk-trophy" aria-hidden="true">🏆</span>
          ${champion
            ? `<span class="bk-champ-figs">${champion.players.map((p) => renderAvatarBadge(p, 46)).join("")}</span>
               <strong>${escapeHTML(entryName(champion))}</strong>${entryMotes(champion)}`
            : `<span class="muted">Por decidir</span>`}
        </div>
      </div>
    </section>`;

  container.innerHTML = `<div class="bracket" role="group" aria-label="Cuadro de eliminación directa">${columns.join("")}${champCol}</div>`;
}

/**
 * Fixture por jornadas (liga) o por rondas (eliminación).
 * @param {{ meId?: string, onlyMine?: boolean, maxRounds?: number }} opts
 *        onlyMine → solo partidos del usuario (útil en la Liga Semestral, con cientos de partidos)
 */
export function renderFixtures(container, details, { meId = null, onlyMine = false } = {}) {
  const { matches, totalRounds, competition } = details;
  const canPlay = competition.status === "active";
  const isMine = (m) => [m.a, m.b].some((e) => e?.player_ids?.includes(meId));
  const list = onlyMine ? matches.filter(isMine) : matches;

  if (!list.length) {
    container.innerHTML = `<div class="empty-state">${onlyMine ? "No tienes partidos asignados en este torneo." : "Sin partidos programados."}</div>`;
    return;
  }

  const byRound = {};
  list.forEach((m) => (byRound[m.round] ||= []).push(m));

  container.innerHTML = Object.keys(byRound)
    .map(Number)
    .sort((a, b) => a - b)
    .map((r, i) => {
      const list = byRound[r];
      const done = list.filter((m) => m.status === "finished").length;
      const title = competition.format === FORMATS.LEAGUE ? `Jornada ${r}`
        : competition.format === FORMATS.DYP ? `Ronda ${r} · parejas sorteadas`
        : roundLabel(r, totalRounds);
      return `
        <section class="fixture-round" style="--i:${i}">
          <header class="fixture-head">
            <h4>${title}</h4>
            <span class="chip ${done === list.length ? "chip-win" : "chip-cold"}">${done}/${list.length} jugados</span>
          </header>
          <div class="fixture-list">${list.map((m) => matchTile(m, { canPlay, meId })).join("")}</div>
        </section>`;
    })
    .join("");
}

/** Banner de campeón para la cabecera del detalle. */
export function renderChampionBanner(container, details) {
  const { champion, competition } = details;
  if (competition.status !== "finished" || !champion) {
    container.innerHTML = "";
    container.classList.add("hidden");
    return;
  }
  container.classList.remove("hidden");
  container.innerHTML = `
    <span class="cb-trophy" aria-hidden="true">🏆</span>
    <span class="cb-figs">${champion.players.map((p) => renderAvatarBadge(p, 52)).join("")}</span>
    <span class="cb-text"><span class="kicker">Campeón</span><strong>${escapeHTML(entryName(champion))}</strong>${entryMotes(champion)}</span>`;
}
