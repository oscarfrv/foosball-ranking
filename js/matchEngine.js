import { supabase, createIsolatedClient } from "./supabaseClient.js?v=8.0";
import { profileSelect, toAuthEmail } from "./auth.js?v=8.0";
import { DEFAULT_AVATAR } from "./avatarRenderer.js?v=8.0";
import { cachedFetch, isNetworkFailure, rememberedProbe } from "./offlineCache.js?v=8.0";

/* =========================================================
   Motor de partidos · FOOSLEAGUE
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
  { key: "clearance", label: "Gol de Portería", hint: "Desde la portería", icon: "🥅" },
  { key: "pull_kick", label: "Pull Kick", hint: "Arrastre con golpe", icon: "⤺" },
  { key: "push_kick", label: "Push Kick", hint: "Empuje con golpe", icon: "⤻" },
  { key: "five_bar", label: "5-Bar Shot", hint: "Desde la media", icon: "⑤" },
  { key: "poop", label: "💩", hint: "", icon: "💩" },
  { key: "own_goal", label: "Autogol Rival", hint: "El rival la metió en su portería", icon: "↺" },
]);

/** Tiros que ya no se registran pero existen en el historial guardado. */
const LEGACY_SHOTS = Object.freeze({ normal: "Regular (histórico)" });

export const SHOT_LABELS = Object.freeze({
  ...LEGACY_SHOTS,
  ...Object.fromEntries(SHOT_TYPES.map((s) => [s.key, s.label])),
});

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

/** Lista de jugadores para los selectores del setup (sin red: última lista guardada). */
export function getPlayers() {
  return cachedFetch("players", async () => {
    let cols = await profileSelect("id, username, full_name, nickname, elo_singles, elo_doubles");
    if (cols.includes("equipped_title")) cols += ", coins"; // saldo para validar apuestas (v2+)
    const { data, error } = await supabase
      .from("profiles")
      .select(cols)
      .order("full_name", { ascending: true });
    if (error) throw isNetworkFailure(error) ? error : new Error("No se pudo cargar la lista de jugadores.");
    return (data || []).map((p) => ({ avatar: DEFAULT_AVATAR, ...p }));
  }).catch((err) => {
    throw isNetworkFailure(err) ? new Error("Sin conexión y sin lista guardada en este teléfono. Reintenta con señal.") : err;
  });
}

/* =========================================================
   SERIES POR SETS (estilo ITSF / WFT)
   ========================================================= */
export const SERIES_FORMATS = Object.freeze({
  single: { key: "single", label: "Single Game", setsToWin: 1, maxSets: 1, goalsPerSet: null },
  bo3: { key: "bo3", label: "Best of 3", setsToWin: 2, maxSets: 3, goalsPerSet: 5 },
  bo5: { key: "bo5", label: "Best of 5", setsToWin: 3, maxSets: 5, goalsPerSet: 5 },
});

/* =========================================================
   REGLAMENTO OFICIAL · "WIN BY 2" CON TOPE EN 10 GOLES
   - Single Game: siempre activo.
   - Series: solo en el set decisivo (Set 3 de Bo3 / Set 5 de Bo5), al que
     únicamente se llega empatados en sets.
   - Desde el empate en meta-1 se exige diferencia de 2; la meta sube de
     uno en uno hasta el tope de 10. En 9–9 el décimo gol gana (Gol de Oro).
   Todo se calcula desde el marcador: deshacer un gol hace retroceder la meta.
   ========================================================= */
export const GOAL_CAP = 10;

/** ¿Es el último set posible de la serie? (Single Game = siempre). */
export function isDecidingSet(setNumber, seriesFormat = "single") {
  const def = SERIES_FORMATS[seriesFormat] || SERIES_FORMATS.single;
  return setNumber >= def.maxSets;
}

/** Reglas de un set concreto: meta base, si aplica Win by 2 y el tope. */
export function setRules({ goalsPerSet = 5, seriesFormat = "single", setNumber = 1 } = {}) {
  return { base: goalsPerSet, winBy2: isDecidingSet(setNumber, seriesFormat), cap: Math.max(GOAL_CAP, goalsPerSet) };
}

/** Meta dinámica del set con el marcador actual (5 → 6 → … → 10). */
export function getTargetScore(a, b, { base = 5, winBy2 = false, cap = GOAL_CAP } = {}) {
  if (!winBy2) return base;
  return Math.min(cap, Math.max(base, Math.min(a, b) + 2));
}

/** Ganador del set ('A' | 'B') o null si sigue en juego. */
export function checkWinCondition(a, b, { base = 5, winBy2 = false, cap = GOAL_CAP } = {}) {
  const hi = Math.max(a, b);
  if (hi < base) return null;
  if (winBy2 && Math.abs(a - b) < 2 && hi < cap) return null;
  if (a === b) return null;
  return a > b ? "A" : "B";
}

/** Estado de la meta para el badge: base · diferencia de 2 · gol de oro. */
export function targetInfo(a, b, rules) {
  const target = getTargetScore(a, b, rules);
  // Gol de Oro: el próximo gol gana para cualquiera de los dos.
  //   Estándar (sin Win by 2): en (meta-1)–(meta-1), p. ej. 4–4 → gana el 5–4.
  //   Win by 2: solo en 9–9 (tope 10). En 4–4 NADIE tiene Match Point.
  const golden = a === b && a === (rules.winBy2 ? rules.cap - 1 : rules.base - 1);
  return { target, mode: golden ? "golden" : target > rules.base ? "winby2" : "base" };
}

/** Marcador final de set válido según el reglamento del modo (espejo de la validación SQL). */
export function isValidSetScore(a, b, rules) {
  const w = Math.max(a, b);
  const l = Math.min(a, b);
  if (l < 0 || w === l) return false;
  if (!rules.winBy2) return w === rules.base;
  if (w === rules.base) return l <= rules.base - 2 || rules.base === rules.cap;
  return w <= rules.cap && (l === w - 2 || (w === rules.cap && l === w - 1));
}

/**
 * Validación de GUARDADO (más tolerante que la de juego): acepta cualquier victoria real
 * del reglamento estándar (5–0 … 5–4) además de las de Win by 2 (6–4 … 10–8 y 10–9).
 * Así un teléfono con una versión vieja en caché nunca obliga a "bajar" un 5–4 real a 5–3.
 * El marcador en vivo sigue aplicando la regla estricta del modo (checkWinCondition).
 */
export function isAcceptableSetScore(a, b, rules) {
  return isValidSetScore(a, b, { ...rules, winBy2: false }) || isValidSetScore(a, b, { ...rules, winBy2: true });
}

/**
 * Estado de la serie a partir del registro cronológico de goles ({ team, set }).
 * @returns {{ sets: Array<[number,number]>, setsWon:{A:number,B:number}, current:{A:number,B:number},
 *            currentSet:number, setOver:boolean, winner:'A'|'B'|null, rules:object, target:object }}
 */
export function seriesState(goalsLog, { goalsPerSet, setsToWin, currentSet = 1 }) {
  const seriesFormat = Object.values(SERIES_FORMATS).find((f) => f.setsToWin === setsToWin)?.key || "single";
  const rulesFor = (setNumber) => setRules({ goalsPerSet, seriesFormat, setNumber });
  const sets = [];
  for (let s = 1; s <= currentSet; s++) {
    const inSet = goalsLog.filter((g) => (g.set || 1) === s);
    sets.push([inSet.filter((g) => g.team === "A").length, inSet.filter((g) => g.team === "B").length]);
  }
  const setsWon = { A: 0, B: 0 };
  sets.forEach(([a, b], i) => {
    const w = checkWinCondition(a, b, rulesFor(i + 1));
    if (w) setsWon[w] += 1;
  });
  const [ca, cb] = sets[sets.length - 1] || [0, 0];
  const rules = rulesFor(currentSet);
  const setOver = Boolean(checkWinCondition(ca, cb, rules));
  const winner = setsWon.A >= setsToWin ? "A" : setsWon.B >= setsToWin ? "B" : null;
  return { sets, setsWon, current: { A: ca, B: cb }, currentSet, setOver, winner, rules, target: targetInfo(ca, cb, rules) };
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
    if (!isAcceptableSetScore(scoreA, scoreB, setRules({ goalsPerSet: maxGoals })))
      throw new Error("El partido aún no ha terminado.");
    if (goalsLog.length !== scoreA + scoreB) throw new Error("El registro de goles no coincide con el marcador.");
    return;
  }

  if (!Array.isArray(setScores) || setScores.length < fmt.setsToWin) throw new Error("La serie aún no ha terminado.");
  if (Math.max(scoreA, scoreB) !== fmt.setsToWin) throw new Error("La serie aún no ha terminado.");
  setScores.forEach(([a, b], i) => {
    if (!isAcceptableSetScore(a, b, setRules({ goalsPerSet: maxGoals, seriesFormat, setNumber: i + 1 })))
      throw new Error(`El marcador del set ${i + 1} no es válido.`);
  });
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
    invalid_score: "El servidor rechazó el marcador. Si el set se definió por diferencia de 2 (6–4, 10–9…), falta ejecutar supabase/update_v4.sql.",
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

/* =========================================================
   V3 · RETOS CON ACEPTACIÓN PREVIA, FORFEIT Y BUFFER OFFLINE
   ========================================================= */

export const WAGER_OPTIONS = Object.freeze([0, 10, 25, 50, 100]);

function friendlyChallengeError(error, fallback) {
  const msg = error?.message || "";
  const short = msg.match(/insufficient_coins:(\S+)/);
  if (short) return new Error(`@${short[1]} no tiene monedas suficientes para la apuesta.`);
  const map = {
    insufficient_coins: "No hay monedas suficientes para esa apuesta.",
    challenge_not_open: "Ese reto ya no está abierto.",
    not_challenged_player: "Solo el jugador retado (o su pareja) puede aceptar.",
    challenger_must_play: "Quien desafía tiene que jugar en el Equipo A.",
    challenge_not_in_progress: "El reto no está en juego.",
    match_not_in_progress: "El partido ya no está en curso.",
    not_your_team: "Solo puedes declarar el abandono de tu propio equipo.",
    invalid_wager: "Apuesta no válida.",
    not_allowed: "No puedes cancelar ese reto.",
    gm_not_member: "Todos los jugadores deben ser miembros admitidos de Grand Masters.",
    gm_series_only: "En Grand Masters solo se juega Best of 3 o Best of 5.",
    gm_no_dyp: "El DYP no existe en Grand Masters.",
    gm_no_wager: "En Grand Masters no hay apuestas de monedas.",
  };
  const cd = msg.match(/gm_cooldown:(\d+)/);
  if (cd) return Object.assign(new Error(`⚠️ Límite de enfrentamientos alcanzado. Tiempo restante: ${formatRemaining(Number(cd[1]))}.`), { cooldown: Number(cd[1]) });
  const key = Object.keys(map).find((k) => msg.includes(k));
  if (key) return new Error(map[key]);
  if (["PGRST202", "42703", "23514"].includes(error?.code)) return new Error("Falta ejecutar supabase/update_v3.sql en Supabase.");
  if (/fetch|network|Failed/i.test(msg)) return new Error("Sin conexión. Inténtalo de nuevo cuando vuelva la señal.");
  return new Error(fallback);
}

/** "5h 12m" a partir de segundos. */
export function formatRemaining(seconds) {
  const totalMin = Math.max(1, Math.ceil(Math.max(0, seconds) / 60)); // se redondea hacia arriba al minuto
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return h ? `${h}h ${m}m` : `${m}m`;
}

/** ¿Está instalada la V3? (retos, forfeit, apuestas). Se recuerda en el teléfono. */
const v3Probe = rememberedProbe("v3", async () => {
  const { error } = await supabase.from("matches").select("wager_amount").limit(0);
  if (error && isNetworkFailure(error)) throw error;
  return !error;
});
export const hasV3 = () => v3Probe().catch(() => false);

/**
 * Crea un reto 'challenge_pending'. Quien desafía va en el Equipo A.
 * Grand Masters: solo Bo3/Bo5, sin DYP ni apuesta; el servidor aplica el cooldown anti-farming.
 */
export async function createChallenge({ modality, teamA, teamB, seriesFormat = "single", maxGoals = 5, isDyp = false, wager = 0, isGrandMasters = false }) {
  if (isGrandMasters) {
    if (!["bo3", "bo5"].includes(seriesFormat)) throw new Error("En Grand Masters solo se juega Best of 3 o Best of 5.");
    if (isDyp) throw new Error("El DYP no existe en Grand Masters.");
  }
  const args = {
    p_modality: modality,
    p_team_a: teamA.map((p) => p.id),
    p_team_b: teamB.map((p) => p.id),
    p_series_format: seriesFormat,
    p_max_goals: seriesFormat === "single" ? maxGoals : 5,
    p_is_dyp: isDyp,
    p_wager: isGrandMasters ? 0 : wager,
  };
  // El parámetro nuevo solo se envía cuando hace falta (compatibilidad con bases sin update_v5)
  if (isGrandMasters) args.p_is_grand_masters = true;
  const { data, error } = await supabase.rpc("create_match_challenge", args);
  if (error) {
    if (isGrandMasters && error.code === "PGRST202") throw new Error("Falta ejecutar supabase/update_v5.sql (Grand Masters).");
    throw friendlyChallengeError(error, "No se pudo crear el reto.");
  }
  return data;
}

export async function fetchChallenge(matchId) {
  const { data, error } = await supabase
    .from("matches")
    .select("*")
    .eq("id", matchId)
    .maybeSingle();
  if (error) throw friendlyChallengeError(error, "No se pudo consultar el reto.");
  return data;
}

/** Retos abiertos donde el usuario es el retado (Equipo B). */
export async function fetchIncomingChallenges(userId) {
  if (!userId || !(await hasV3())) return [];
  const { data, error } = await supabase
    .from("matches")
    .select("*")
    .eq("status", "challenge_pending")
    .contains("team_b_ids", [userId])
    .limit(10);
  if (error) return [];
  // Orden en el cliente: no toda base tiene matches.created_at
  return (data || []).sort((a, b) => String(b.created_at || "").localeCompare(String(a.created_at || ""))).slice(0, 5);
}

export async function acceptChallenge(matchId) {
  const { data, error } = await supabase.rpc("accept_match_challenge", { p_match_id: matchId });
  if (error) throw friendlyChallengeError(error, "No se pudo aceptar el reto.");
  return data;
}

export async function declineChallenge(matchId) {
  const { data, error } = await supabase.rpc("decline_match_challenge", { p_match_id: matchId });
  if (error) throw friendlyChallengeError(error, "No se pudo rechazar el reto.");
  return data;
}

/** El retado firma la aceptación en ESTE teléfono con su propia contraseña (cliente aislado). */
export async function acceptChallengeOnThisDevice({ username, password, matchId }) {
  if (!username || !password) throw new Error("Elige tu perfil y escribe tu contraseña.");
  const client = createIsolatedClient();
  try {
    const { error: authErr } = await client.auth.signInWithPassword({ email: toAuthEmail(username), password });
    if (authErr) {
      const m = (authErr.message || "").toLowerCase();
      if (m.includes("invalid login credentials")) throw new Error("Contraseña incorrecta.");
      throw new Error("No se pudo verificar al jugador.");
    }
    const { data, error } = await client.rpc("accept_match_challenge", { p_match_id: matchId });
    if (error) throw friendlyChallengeError(error, "No se pudo aceptar el reto.");
    return data;
  } finally {
    try { await client.auth.signOut({ scope: "local" }); } catch { /* nada */ }
  }
}

/** Cierra un reto aceptado: valida como save_finished_match y queda pendiente de confirmación. */
export async function submitChallengeResult({ matchId, scoreA, scoreB, goalsLog, setScores = null }) {
  const { data, error } = await supabase.rpc("submit_challenge_result", {
    p_match_id: matchId,
    p_score_a: scoreA,
    p_score_b: scoreB,
    p_goals: goalsLog.map((g) => ({ team: g.team, scored_by: g.scored_by, shot_type: g.shot_type, set: g.set || 1 })),
    p_set_scores: setScores,
  });
  if (error) throw friendlySaveError(error);
  return data;
}

/** Abandono: el equipo desertor pierde 1.5× ELO y su apuesta. */
export async function forfeitMatch(matchId, forfeitingTeam) {
  const { data, error } = await supabase.rpc("forfeit_match", { p_match_id: matchId, p_forfeiting_team: forfeitingTeam });
  if (error) throw friendlyChallengeError(error, "No se pudo registrar el abandono.");
  return data;
}

/* ---------- Buffer offline del resultado ---------- */
const BUFFER_KEY = "foosball_match_buffer";

/** Guarda el payload ANTES de enviarlo: si la red falla, el resultado no se pierde. */
export function bufferMatchPayload(payload) {
  try { localStorage.setItem(BUFFER_KEY, JSON.stringify({ ...payload, bufferedAt: new Date().toISOString() })); } catch { /* sin espacio */ }
}
export function readMatchBuffer() {
  try { return JSON.parse(localStorage.getItem(BUFFER_KEY) || "null"); } catch { return null; }
}
export function clearMatchBuffer() {
  try { localStorage.removeItem(BUFFER_KEY); } catch { /* nada */ }
}
export function isNetworkError(err) {
  return /conexión|network|fetch|Failed|abort|timeout/i.test(err?.message || "") || isNetworkFailure(err);
}

/* ---------- Bloqueo de salida en caliente ---------- */
let guard = null;

/**
 * Traba la salida mientras hay un reto oficial en curso:
 * - recargar / cerrar pestaña → aviso nativo del navegador (beforeunload)
 * - botón "atrás" del teléfono → se intercepta y se llama a onAttempt()
 */
export function armExitGuard(onAttempt) {
  disarmExitGuard();
  const beforeUnload = (e) => {
    e.preventDefault();
    e.returnValue = ""; // los navegadores muestran su propio texto
    return "";
  };
  const popState = () => {
    history.pushState({ foosballGuard: true }, ""); // se vuelve a fijar
    onAttempt?.();
  };
  history.pushState({ foosballGuard: true }, "");
  window.addEventListener("beforeunload", beforeUnload);
  window.addEventListener("popstate", popState);
  guard = { beforeUnload, popState };
}

export function disarmExitGuard() {
  if (!guard) return;
  window.removeEventListener("beforeunload", guard.beforeUnload);
  window.removeEventListener("popstate", guard.popState);
  guard = null;
}
