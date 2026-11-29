import { supabase } from "./supabaseClient.js";
import { profileSelect } from "./auth.js";
import { DEFAULT_AVATAR } from "./avatarRenderer.js";

/* =========================================================
   Motor de partidos · Foosball 24-7
   ========================================================= */

export const K_FACTOR = 32;
export const GOAL_TARGETS = [5, 7, 10];

export const MODALITY = Object.freeze({
  SINGLES: "1v1",
  DOUBLES: "2v2",
});

/** Nombres oficiales (en inglés) de las modalidades. */
export const MODALITY_LABELS = Object.freeze({
  "1v1": "Singles (1v1)",
  "2v2": "Doubles (2v2)",
});

/**
 * Tipos de tiro: `key` es lo que se guarda en match_goals.shot_type.
 * Nombres técnicos en inglés; la pista (hint) en español.
 */
export const SHOT_TYPES = Object.freeze([
  { key: "snake", label: "Snake Shot", hint: "Rollover", icon: "🐍" },
  { key: "pull", label: "Pull Shot", hint: "Arrastre", icon: "⇠" },
  { key: "push", label: "Push Shot", hint: "Empuje", icon: "⇢" },
  { key: "pin", label: "Pin Shot", hint: "Pinza", icon: "📌" },
  { key: "bank", label: "Bank Shot", hint: "Banda / rebote", icon: "↯" },
  { key: "clearance", label: "Clearance", hint: "Desde la defensa", icon: "🛡" },
  { key: "own_goal", label: "Own Goal", hint: "Autogol", icon: "↺" },
  { key: "normal", label: "Normal / Regular", hint: "Otro", icon: "⚽" },
]);

export const SHOT_LABELS = Object.freeze(
  Object.fromEntries(SHOT_TYPES.map((s) => [s.key, s.label]))
);

/** Campo de ELO que usa cada modalidad. */
export function eloField(modality) {
  return modality === MODALITY.DOUBLES ? "elo_doubles" : "elo_singles";
}

/** Promedio de ELO de un equipo (array de perfiles) para una modalidad. */
export function teamElo(team, modality) {
  const field = eloField(modality);
  if (!team.length) return 0;
  return team.reduce((sum, p) => sum + (Number(p[field]) || 0), 0) / team.length;
}

/**
 * Variación ELO estándar (K = 32).
 * En 2v2 se pasan los promedios de cada equipo; el mismo Δ se aplica
 * a cada integrante (+Δ ganadores, −Δ perdedores).
 *
 * @param {number} teamAElo  ELO (o promedio) del equipo A
 * @param {number} teamBElo  ELO (o promedio) del equipo B
 * @param {"A"|"B"} winner
 * @returns {{ expectedA:number, expectedB:number, delta:number, changeA:number, changeB:number }}
 */
export function calculateEloChanges(teamAElo, teamBElo, winner) {
  if (winner !== "A" && winner !== "B") throw new Error("El ganador debe ser 'A' o 'B'.");

  const a = Number(teamAElo) || 0;
  const b = Number(teamBElo) || 0;
  const expectedA = 1 / (1 + Math.pow(10, (b - a) / 400));
  const expectedB = 1 - expectedA;

  const expectedWinner = winner === "A" ? expectedA : expectedB;
  const delta = Math.round(K_FACTOR * (1 - expectedWinner));

  return {
    expectedA,
    expectedB,
    delta,
    changeA: winner === "A" ? delta : -delta,
    changeB: winner === "B" ? delta : -delta,
  };
}

/**
 * Vista previa de cambios por jugador (misma fórmula que aplica el servidor).
 * @returns {Array<{ id, team, elo_before, elo_after, delta }>}
 */
export function previewPlayerChanges({ modality, teamA, teamB, winner }) {
  const field = eloField(modality);
  const { changeA, changeB } = calculateEloChanges(
    teamElo(teamA, modality),
    teamElo(teamB, modality),
    winner
  );
  const row = (p, team, change) => ({
    id: p.id,
    team,
    elo_before: Number(p[field]) || 0,
    elo_after: (Number(p[field]) || 0) + change,
    delta: change,
  });
  return [
    ...teamA.map((p) => row(p, "A", changeA)),
    ...teamB.map((p) => row(p, "B", changeB)),
  ];
}

/** Lista de jugadores para los selectores del setup. */
export async function getPlayers() {
  const cols = await profileSelect("id, username, full_name, nickname, elo_singles, elo_doubles");
  const { data, error } = await supabase
    .from("profiles")
    .select(cols)
    .order("full_name", { ascending: true });
  if (error) throw new Error("No se pudo cargar la lista de jugadores.");
  return (data || []).map((p) => ({ avatar: DEFAULT_AVATAR, ...p }));
}

/** Validación local previa al guardado (el servidor vuelve a validar todo). */
function validateMatch({ modality, maxGoals, teamA, teamB, scoreA, scoreB, goalsLog }) {
  const size = modality === MODALITY.DOUBLES ? 2 : 1;
  if (!Object.values(MODALITY).includes(modality)) throw new Error("Modalidad no válida.");
  if (!GOAL_TARGETS.includes(maxGoals)) throw new Error("Meta de goles no válida.");
  if (teamA.length !== size || teamB.length !== size) throw new Error("Faltan jugadores en algún equipo.");

  const ids = [...teamA, ...teamB].map((p) => p.id);
  if (new Set(ids).size !== ids.length) throw new Error("Un jugador no puede estar dos veces en el partido.");

  if (Math.max(scoreA, scoreB) !== maxGoals || Math.min(scoreA, scoreB) >= maxGoals)
    throw new Error("El partido aún no ha terminado.");
  if (goalsLog.length !== scoreA + scoreB) throw new Error("El registro de goles no coincide con el marcador.");
}

/** Traduce los códigos de error de la función SQL a mensajes legibles. */
function friendlySaveError(error) {
  const msg = error?.message || "";
  const map = {
    not_authenticated: "Tu sesión expiró. Vuelve a iniciar sesión.",
    duplicate_player: "Un jugador no puede estar dos veces en el partido.",
    unknown_player: "Uno de los jugadores ya no existe.",
    invalid_score: "El marcador final no es válido.",
    goals_mismatch: "El registro de goles no coincide con el marcador.",
    invalid_scorer: "Hay un gol asignado a un jugador incorrecto.",
    invalid_goal_sequence: "El último gol debe ser del equipo ganador.",
    invalid_shot_type: "Hay un tipo de tiro no reconocido.",
    match_not_playable: "Ese partido del torneo ya se jugó o aún no tiene rivales definidos.",
    match_not_found: "Ese partido del torneo ya no existe.",
    competition_closed: "El torneo ya terminó.",
    competition_rules_mismatch: "La modalidad o meta de goles no coincide con la del torneo.",
    teams_mismatch: "Los jugadores no coinciden con los inscritos en ese partido del torneo.",
  };
  const key = Object.keys(map).find((k) => msg.includes(k));
  if (key) return new Error(map[key]);
  if (error?.code === "PGRST202")
    return new Error("Falta instalar la función save_finished_match en Supabase (supabase/match_engine.sql).");
  if (error?.code === "23514")
    return new Error("La base de datos rechazó un valor (revisa los CHECK de las tablas de partidos).");
  if (/fetch|network/i.test(msg)) return new Error("Sin conexión. El partido sigue guardado en este dispositivo; inténtalo de nuevo.");
  return new Error("No se pudo guardar el partido. Inténtalo de nuevo.");
}

/**
 * Guarda un partido terminado en una sola transacción (función SQL save_finished_match):
 *  matches → match_participants → elo_history → profiles (ELO) → match_goals.
 *
 * @param {object} params
 * @param {"1v1"|"2v2"} params.modality
 * @param {5|7|10} params.maxGoals
 * @param {Array<{id:string}>} params.teamA
 * @param {Array<{id:string}>} params.teamB
 * @param {number} params.scoreA
 * @param {number} params.scoreB
 * @param {Array<{team:"A"|"B", scored_by:string, shot_type:string}>} params.goalsLog  en orden cronológico
 * @param {string} [params.startedAt]  ISO
 * @param {string} [params.competitionMatchId]  id del partido programado del torneo (si aplica)
 * @returns {Promise<{ match_id:string, winner_team:"A"|"B", delta:number, changes:Array, competition:object|null }>}
 */
export async function saveFinishedMatch({ modality, maxGoals, teamA, teamB, scoreA, scoreB, goalsLog, startedAt = null, competitionMatchId = null }) {
  validateMatch({ modality, maxGoals, teamA, teamB, scoreA, scoreB, goalsLog });

  const args = {
    p_modality: modality,
    p_max_goals: maxGoals,
    p_team_a: teamA.map((p) => p.id),
    p_team_b: teamB.map((p) => p.id),
    p_score_a: scoreA,
    p_score_b: scoreB,
    p_goals: goalsLog.map((g) => ({ team: g.team, scored_by: g.scored_by, shot_type: g.shot_type })),
    p_started_at: startedAt,
  };
  // Solo se envía si es partido de torneo: así los amistosos siguen funcionando
  // aunque aún no se haya ejecutado supabase/tournaments.sql.
  if (competitionMatchId) args.p_competition_match_id = competitionMatchId;

  const { data, error } = await supabase.rpc("save_finished_match", args);

  if (error) throw friendlySaveError(error);
  return data;
}
