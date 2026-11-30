import { supabase, createIsolatedClient } from "./supabaseClient.js";
import { profileSelect, toAuthEmail } from "./auth.js";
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

/* =========================================================
   SERIES POR SETS (estilo ITSF / WFT)
   ========================================================= */
export const SERIES_FORMATS = Object.freeze({
  single: { key: "single", label: "Single Game", setsToWin: 1, maxSets: 1, goalsPerSet: null },
  bo3: { key: "bo3", label: "Best of 3", setsToWin: 2, maxSets: 3, goalsPerSet: 5 },
  bo5: { key: "bo5", label: "Best of 5", setsToWin: 3, maxSets: 5, goalsPerSet: 5 },
});

/**
 * Estado de la serie a partir del registro cronológico de goles ({ team, set }).
 * @returns {{ sets: Array<[number,number]>, setsWon:{A:number,B:number}, current:{A:number,B:number},
 *            currentSet:number, setOver:boolean, winner:'A'|'B'|null }}
 */
export function seriesState(goalsLog, { goalsPerSet, setsToWin, currentSet = 1 }) {
  const sets = [];
  for (let s = 1; s <= currentSet; s++) {
    const inSet = goalsLog.filter((g) => (g.set || 1) === s);
    sets.push([inSet.filter((g) => g.team === "A").length, inSet.filter((g) => g.team === "B").length]);
  }
  const setsWon = { A: 0, B: 0 };
  sets.forEach(([a, b]) => {
    if (a >= goalsPerSet) setsWon.A += 1;
    else if (b >= goalsPerSet) setsWon.B += 1;
  });
  const [ca, cb] = sets[sets.length - 1] || [0, 0];
  const setOver = ca >= goalsPerSet || cb >= goalsPerSet;
  const winner = setsWon.A >= setsToWin ? "A" : setsWon.B >= setsToWin ? "B" : null;
  return { sets, setsWon, current: { A: ca, B: cb }, currentSet, setOver, winner };
}

/** Texto del resultado de una serie: "2 – 1 (5-3, 3-5, 5-2)". */
export function seriesLabel(sets, setsWon) {
  return `${setsWon.A} – ${setsWon.B} (${sets.map(([a, b]) => `${a}-${b}`).join(", ")})`;
}

/** Validación local previa al guardado (el servidor vuelve a validar todo). */
function validateMatch({ modality, maxGoals, teamA, teamB, scoreA, scoreB, goalsLog, seriesFormat = "single", setScores = null }) {
  const size = modality === MODALITY.DOUBLES ? 2 : 1;
  if (!Object.values(MODALITY).includes(modality)) throw new Error("Modalidad no válida.");
  if (teamA.length !== size || teamB.length !== size) throw new Error("Faltan jugadores en algún equipo.");

  const ids = [...teamA, ...teamB].map((p) => p.id);
  if (new Set(ids).size !== ids.length) throw new Error("Un jugador no puede estar dos veces en el partido.");

  const fmt = SERIES_FORMATS[seriesFormat];
  if (!fmt) throw new Error("Formato de serie no válido.");

  if (seriesFormat === "single") {
    if (!GOAL_TARGETS.includes(maxGoals)) throw new Error("Meta de goles no válida.");
    if (Math.max(scoreA, scoreB) !== maxGoals || Math.min(scoreA, scoreB) >= maxGoals)
      throw new Error("El partido aún no ha terminado.");
    if (goalsLog.length !== scoreA + scoreB) throw new Error("El registro de goles no coincide con el marcador.");
    return;
  }

  if (!Array.isArray(setScores) || setScores.length < fmt.setsToWin) throw new Error("La serie aún no ha terminado.");
  if (Math.max(scoreA, scoreB) !== fmt.setsToWin) throw new Error("La serie aún no ha terminado.");
  const total = setScores.reduce((n, [a, b]) => n + a + b, 0);
  if (goalsLog.length !== total) throw new Error("El registro de goles no coincide con los sets.");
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
    invalid_sets: "El desglose de sets no es válido.",
    invalid_series_format: "Formato de serie no válido.",
    series_not_allowed_in_competition: "Los partidos de torneo se juegan a Single Game.",
    dyp_requires_doubles: "El modo DYP solo existe en Doubles (2v2).",
  };
  const key = Object.keys(map).find((k) => msg.includes(k));
  if (key) return new Error(map[key]);
  if (error?.code === "PGRST202")
    return new Error("Falta ejecutar supabase/update_v2.sql en Supabase (series, DYP y confirmación de partidos).");
  if (error?.code === "23514")
    return new Error("La base de datos rechazó un valor (revisa los CHECK de las tablas de partidos).");
  if (/fetch|network/i.test(msg)) return new Error("Sin conexión. El partido sigue guardado en este dispositivo; inténtalo de nuevo.");
  return new Error("No se pudo guardar el partido. Inténtalo de nuevo.");
}

/**
 * Registra un partido terminado (función SQL save_finished_match).
 * Con update_v2.sql el partido queda en `pending_confirmation`: el ELO y las monedas
 * se aplican cuando el rival lo confirma (confirm_match). Sin la migración, se aplica al momento.
 *
 * @param {object} params
 * @param {"1v1"|"2v2"} params.modality
 * @param {5|7|10} params.maxGoals              goles del partido (Single) o por set (series: 5)
 * @param {Array<{id:string}>} params.teamA
 * @param {Array<{id:string}>} params.teamB
 * @param {number} params.scoreA                goles (Single) o sets ganados (series)
 * @param {number} params.scoreB
 * @param {Array<{team, scored_by, shot_type, set}>} params.goalsLog  cronológico
 * @param {string} [params.startedAt]
 * @param {string} [params.competitionMatchId]
 * @param {"single"|"bo3"|"bo5"} [params.seriesFormat]
 * @param {Array<[number,number]>} [params.setScores]
 * @param {boolean} [params.isDyp]
 * @returns {Promise<{ match_id, status?, winner_team, delta?, delta_preview?, changes?, competition? }>}
 */
export async function saveFinishedMatch({
  modality, maxGoals, teamA, teamB, scoreA, scoreB, goalsLog,
  startedAt = null, competitionMatchId = null, seriesFormat = "single", setScores = null, isDyp = false,
}) {
  validateMatch({ modality, maxGoals, teamA, teamB, scoreA, scoreB, goalsLog, seriesFormat, setScores });

  const args = {
    p_modality: modality,
    p_max_goals: maxGoals,
    p_team_a: teamA.map((p) => p.id),
    p_team_b: teamB.map((p) => p.id),
    p_score_a: scoreA,
    p_score_b: scoreB,
    p_goals: goalsLog.map((g) => ({ team: g.team, scored_by: g.scored_by, shot_type: g.shot_type, set: g.set || 1 })),
    p_started_at: startedAt,
  };
  // Solo se envían los parámetros nuevos cuando hacen falta: así los partidos simples
  // siguen funcionando en bases que todavía no ejecutaron las migraciones.
  if (competitionMatchId) args.p_competition_match_id = competitionMatchId;
  if (seriesFormat !== "single") {
    args.p_series_format = seriesFormat;
    args.p_set_scores = setScores;
  }
  if (isDyp) args.p_is_dyp = true;

  const { data, error } = await supabase.rpc("save_finished_match", args);
  if (error) throw friendlySaveError(error);
  return data;
}

/**
 * Firma rápida en la misma mesa: el rival escribe SU contraseña en este teléfono.
 * Se inicia sesión en un cliente aislado (solo en memoria) para llamar a confirm_match
 * como el rival, sin tocar la sesión del dueño del dispositivo. Luego se cierra.
 */
export async function confirmOnThisDevice({ username, password, matchId }) {
  if (!username || !password) throw new Error("Elige tu perfil y escribe tu contraseña.");
  const client = createIsolatedClient();
  try {
    const { error: authErr } = await client.auth.signInWithPassword({ email: toAuthEmail(username), password });
    if (authErr) {
      const m = (authErr.message || "").toLowerCase();
      if (m.includes("invalid login credentials")) throw new Error("Contraseña incorrecta.");
      if (m.includes("rate limit")) throw new Error("Demasiados intentos. Espera un momento.");
      throw new Error("No se pudo verificar al jugador.");
    }
    const { data, error } = await client.rpc("confirm_match", { p_match_id: matchId });
    if (error) {
      const msg = error.message || "";
      if (msg.includes("same_team")) throw new Error("Debe firmar alguien del equipo rival.");
      if (msg.includes("not_a_participant")) throw new Error("Ese jugador no participó en el partido.");
      if (msg.includes("not_pending")) throw new Error("El partido ya no está pendiente.");
      if (error.code === "PGRST202") throw new Error("Falta ejecutar supabase/update_v2.sql en Supabase.");
      throw new Error("No se pudo confirmar el partido.");
    }
    return data;
  } finally {
    try { await client.auth.signOut({ scope: "local" }); } catch { /* nada */ }
  }
}
