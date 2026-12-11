import { supabase } from "./supabaseClient.js?v=8.2";
import {
  signUpUser,
  signInUser,
  signOutUser,
  getCurrentProfile,
  updateMyAvatar,
  compressProfilePhoto,
  uploadProfilePhoto,
  removeProfilePhoto,
  combinedElo,
  cachedProfile,
  updateMyFigureColor,
  changePassword,
  requestPasswordReset,
} from "./auth.js?v=8.2";

/** Versión del código. Debe coincidir con version.json (si no, el teléfono se actualiza solo). */
const APP_VERSION = "8.2";
import {
  MODALITY,
  MODALITY_LABELS,
  SHOT_TYPES,
  SHOT_LABELS,
  eloField,
  teamElo,
  calculateEloChanges,
  previewPlayerChanges,
  getPlayers,
  saveFinishedMatch,
  SERIES_FORMATS,
  seriesState,
  checkWinCondition,
  seriesLabel,
  confirmOnThisDevice,
  WAGER_OPTIONS,
  hasV3,
  createChallenge,
  fetchChallenge,
  fetchIncomingChallenges,
  acceptChallenge,
  declineChallenge,
  acceptChallengeOnThisDevice,
  submitChallengeResult,
  forfeitMatch,
  bufferMatchPayload,
  readMatchBuffer,
  clearMatchBuffer,
  isNetworkError,
  armExitGuard,
  disarmExitGuard,
  formatRemaining,
} from "./matchEngine.js?v=8.2";
import { validateSessionInBackground, cachedSession } from "./supabaseClient.js?v=8.2";
import { readCache, writeCache, readCapability, isNetworkFailure } from "./offlineCache.js?v=8.2";
import {
  GM_BOOSTS,
  fetchMyGm,
  requestGmEntry,
  fetchGmRanking,
  fetchRecentGmSeries,
  fetchGmPairStatus,
  renderGmPanel,
  renderGmCooldownAlert,
  renderGmVipShop,
  gmApproved,
  buyGmBoost,
  fetchGmMemberIds,
  fetchGmAdmin,
  adminManageGm,
  renderGrandMastersCrest,
} from "./grandMasters.js?v=8.2";
import { openPlayerProfile, closePlayerProfile } from "./playerProfile.js?v=8.2";
import {
  ROTATION_MIN,
  createRotation,
  scoreGoal,
  entryById,
  entryLabel,
  renderRotation,
  saveRotation,
  loadRotation,
  clearRotation,
  queueRotationTrophy,
  flushRotationTrophies,
} from "./goalRotation.js?v=8.2";
import { renderCoin, secureCoinResult, flipCoin, COIN_FACES } from "./coinflip.js?v=8.2";
import { fetchLiveMatches, placeBet, renderLiveBets, closeMatchBetting, fetchBetNotifications, acknowledgeBets, renderBetResult } from "./spectatorBets.js?v=8.2";
import { fetchShotDNA, renderShotRadar } from "./radarChart.js?v=8.2";
import { fetchKoth, joinQueue, leaveQueue, renderKoth } from "./kingOfTheHill.js?v=8.2";
import { fetchRecords, renderRecords } from "./records.js?v=8.2";
import {
  DypRoulette,
  DYP_MIN_PLAYERS,
  renderCheckinList,
  exportLineup,
  buildDypRound,
  buildFullRotation,
  rotationMatchCount,
  rotationStandings,
  secureRandomInt,
  secureShuffle,
  DYP_DRAW_ORDER,
  createDypDraw,
  nextDrawStep,
  remainingPool,
  pickFor,
  isDrawComplete,
  assignNext,
} from "./dypRoulette.js?v=8.2";
import {
  fetchPendingForMe,
  confirmMatch,
  rejectMatch,
  renderPendingAlerts,
} from "./matchVerification.js?v=8.2";
import {
  fetchLocker,
  buyItem,
  equipItem,
  unequipItem,
  renderLocker,
  renderTitle,
  renderEmote,
  renderVictorySticker,
  VICTORY_STICKERS,
  coinBadge,
  ITEM_CATALOG,
} from "./economy.js?v=8.2";
import { startTicker, stopTicker } from "./ticker.js?v=8.2";

/** Recarga del ticker (se asigna al entrar al dashboard). */
let refreshTicker = null;
import {
  AVATARS,
  DEFAULT_AVATAR,
  renderAvatar,
  renderAvatarBadge,
  renderLogoMark,
  avatarLabel,
  hasPhoto,
} from "./avatarRenderer.js?v=8.2";
import { renderRankBadge } from "./skillRanks.js?v=8.2";
import {
  isAdmin,
  startSemesterLeague,
  finishSeason,
  rollbackMatch,
  cleanTestData,
  fetchAdminOverview,
  renderAdminSeason,
  renderModerationList,
  PURGE_CONFIRMATION,
  initAwardSeason,
  cancelAwardSeason,
  addNominee,
  removeNominee,
  openAwardVoting,
  adjustNomineePoints,
  deleteBallot,
  closeAndTallyAwards,
  fetchAwardAdmin,
  renderAwardAdmin,
  renderGmModeration,
  fetchPasswordRequests,
  renderPasswordAdmin,
  generateTempPassword,
  adminSetTempPassword,
  adminDismissPasswordRequest,
} from "./admin.js?v=8.2";
import { fetchProfilesMap } from "./rankings.js?v=8.2";
import {
  fetchRankings,
  fetchShotSpecialists,
  fetchRecentMatches,
  fetchMatchGoals,
  renderLeaderboard,
  renderSpecialists,
  renderRecentMatches,
  renderGoalTimeline,
} from "./rankings.js?v=8.2";
import {
  FORMATS,
  FORMAT_LABELS,
  buildTeams,
  validateParticipants,
  createTournament,
  fetchTournaments,
  fetchTournamentDetails,
  calculateLeagueTable,
  entryName,
  roundLabel,
  renderTournamentList,
  renderLeagueTable,
  renderBracket,
  renderFixtures,
  renderChampionBanner,
  fetchMyNextMatch,
  createDypTournament,
  drawDypRound,
  finishDypTournament,
  createDypRotation,
  calculateDypTable,
  dypPlayedCount,
  DYP_TOURNAMENT_MIN,
} from "./tournaments.js?v=8.2";
import {
  fetchGala,
  fetchGalaStatus,
  submitBallot,
  uploadChampionPhoto,
  renderGalaBanner,
  renderBallot,
  renderReceipt,
  renderAltar,
  ceremonyAwards,
  launchAwardCeremony,
  syncBallot,
  emptyBallot,
  isCategoryReady,
  AWARD_CATEGORIES,
  DUO,
} from "./goldenBall.js?v=8.2";
import {
  refreshReigning,
  renderReigningMotes,
  openTrophyHall,
  closeLayer,
  isLayerOpen,
} from "./trophies.js?v=8.2";

/* =========================================================
   Estado
   ========================================================= */
const state = {
  user: null,
  profile: null,
  busy: false, // evita que el listener muestre el dashboard a mitad del registro

  // Dashboard
  panel: "panel-play",
  rankMode: "combined",
  requests: {}, // contador por recurso para descartar respuestas viejas
  feedProfiles: {}, // perfiles usados por los feeds (para la cronología)
  goalsCache: new Map(), // match_id -> goles

  // Setup del partido
  setup: {
    modality: MODALITY.SINGLES, // "1v1" | "2v2" | "dyp" (DYP = 2v2 con parejas sorteadas)
    series: "single", // "single" | "bo3" | "bo5"
    maxGoals: 5,
    players: [],
    dypPresent: new Set(), // ids presentes en la mesa (pase de lista)
    wager: 0, // apuesta directa por cabeza (V3)
  },

  // Reto V3 en espera de aceptación (lobby)
  challenge: null, // { id, teamA, teamB, modality, series, maxGoals, isDyp, wager, pollTimer }
  coin: { pick: null, result: null, busy: false },
  quickSignMode: "confirm", // "confirm" (resultado) | "accept" (reto)
  v3: false,
  dashTimer: null,

  // Ruleta DYP en curso
  dyp: null, // { draw: { pool, picks[A1,B1,A2,B2] }, busy, token }

  // Pase de lista (modal compartido: partido DYP y rondas de torneo DYP)
  checkin: { players: [], selected: new Set(), locked: [], lockedLabel: {}, min: DYP_MIN_PLAYERS, onConfirm: null },

  // Partido recién registrado (pendiente de confirmación del rival)
  lastSubmitted: null, // { matchId, opponents: [...], competitionId, payload }

  // Torneos
  tournament: {
    currentId: null,
    details: null,
    tab: "standings",
  },
  create: {
    format: FORMATS.LEAGUE,
    modality: MODALITY.SINGLES,
    goals: 5,
    players: [], // perfiles disponibles
    selected: [], // ids en orden de selección (define las parejas en 2v2)
  },

  // Rotación por Gol en juego: { current, history } · Sesión DYP de rotación completa
  rotation: null,
  dypSession: null,

  // Partido en curso (null si no hay)
  match: null,
  pendingGoal: null, // { team, shot_type }
  timerId: null,
  wakeLock: null,
  saving: false,
};

const RANK_SUBTITLES = {
  singles: "Ordenado por ELO 1v1 · solo partidos individuales",
  doubles: "Ordenado por ELO 2v2 · solo partidos de parejas",
  combined: "Ordenado por ELO combinado (promedio 1v1 + 2v2) · todos los partidos",
};

/* =========================================================
   Helpers DOM
   ========================================================= */
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

const views = {
  loading: $("#view-loading"),
  auth: $("#view-auth"),
  dashboard: $("#view-dashboard"),
  tournamentDetail: $("#view-tournament-detail"),
  dyp: $("#view-dyp"),
  lobby: $("#view-lobby"),
  setup: $("#view-match-setup"),
  scoreboard: $("#view-scoreboard"),
  rotation: $("#view-rotation"),
  dypSession: $("#view-dyp-session"),
};

function showView(name) {
  state.view = name;
  Object.entries(views).forEach(([key, el]) => el.classList.toggle("hidden", key !== name));
  // El tema de gala solo vive dentro del dashboard con la pestaña Golden Ball
  document.body.classList.toggle("gala-active", name === "dashboard" && state.panel === "view-golden-ball");
  updateGalaBanner();
  window.scrollTo({ top: 0, behavior: "instant" });
  requestAnimationFrame(syncAllIndicators);
}

function escapeHTML(value) {
  return String(value ?? "").replace(/[&<>"']/g, (c) => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]
  ));
}

const fmt = (n) => Number(n || 0).toLocaleString("es");
const signed = (n) => (n > 0 ? `+${n}` : n < 0 ? `−${Math.abs(n)}` : "±0");
const shortName = (p) => p?.nickname || String(p?.full_name || "").split(/\s+/)[0] || `@${p?.username}`;
const teamNames = (team) => team.map(shortName).join(" & ");

function vibrate(pattern = 30) {
  try { navigator.vibrate?.(pattern); } catch { /* sin soporte */ }
}

/** Devuelve un id de petición; isLatest(key, id) indica si sigue siendo la más reciente. */
function nextRequest(key) {
  state.requests[key] = (state.requests[key] || 0) + 1;
  return state.requests[key];
}
const isLatest = (key, id) => state.requests[key] === id;

function skeleton(n = 4) {
  return `<div class="skeleton-stack" aria-hidden="true">${Array.from({ length: n }, () => `<div class="skeleton-row"></div>`).join("")}</div>`;
}

/* ---------- Logo en todas las marcas ---------- */
/* Emblema legendario de Grand Masters en pestaña y cabecera del circuito */
$$("[data-gm-crest]").forEach((el) => (el.innerHTML = renderGrandMastersCrest(Number(el.dataset.gmCrest), { title: "" })));

/* Logo oficial FOOSLEAGUE (ruta relativa: funciona en la raíz y en subcarpetas de GitHub Pages) */
$$("[data-logo]").forEach((el) => {
  const size = el.classList.contains("brand-logo--lg") ? 72 : 40;
  el.innerHTML = `<img class="brand-logo-img" src="assets/logo.png" alt="${el.classList.contains("brand-logo--lg") ? "FOOSLEAGUE" : ""}" width="${size}" height="${size}" decoding="async">`;
});

/* =========================================================
   Indicadores deslizantes (pestañas y toggles segmentados)
   ========================================================= */
function syncIndicator(container) {
  const thumb = container.querySelector(":scope > .seg-thumb, :scope > .nav-indicator");
  if (!thumb) return;
  const active = container.querySelector(':scope > [aria-pressed="true"], :scope > .active-tab');
  if (!active || !active.offsetWidth) return; // contenedor oculto: se sincroniza al mostrarse
  thumb.style.setProperty("--x", `${active.offsetLeft}px`);
  thumb.style.setProperty("--w", `${active.offsetWidth}px`);
  container.classList.add("has-thumb");
}

function syncAllIndicators() {
  $$(".segmented, .tour-nav").forEach(syncIndicator);
}

window.addEventListener("resize", () => requestAnimationFrame(syncAllIndicators));

/** Marca como activo un botón dentro de un grupo y mueve su pastilla. */
function pressInGroup(buttons, isActive) {
  buttons.forEach((b) => b.setAttribute("aria-pressed", String(isActive(b))));
  const group = buttons[0]?.parentElement;
  if (group) syncIndicator(group);
}

/* =========================================================
   Selector de figuras (avatares)
   ========================================================= */
function renderAvatarPicker(container, selected = DEFAULT_AVATAR) {
  container.dataset.value = selected;
  container.innerHTML = AVATARS.map((a) => `
    <button class="avatar-option" type="button" role="radio" aria-checked="${a.id === selected}" data-avatar="${a.id}" aria-label="${a.label}">
      ${renderAvatar(a.id, 78, { title: "" })}
      <span>${a.label}</span>
    </button>`).join("");
}

function setPickerValue(container, id) {
  container.dataset.value = id;
  $$("[data-avatar]", container).forEach((b) => b.setAttribute("aria-checked", String(b.dataset.avatar === id)));
}

document.addEventListener("click", (e) => {
  const opt = e.target.closest("[data-avatar]");
  if (!opt) return;
  const picker = opt.closest("[data-avatar-picker]");
  if (!picker) return;
  setPickerValue(picker, opt.dataset.avatar);
  vibrate(10);
});

// Teclado: flechas dentro del grupo de radio
document.addEventListener("keydown", (e) => {
  const opt = e.target.closest?.("[data-avatar]");
  if (!opt || !["ArrowRight", "ArrowLeft", "ArrowDown", "ArrowUp"].includes(e.key)) return;
  const options = $$("[data-avatar]", opt.parentElement);
  const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : -1;
  const next = options[(options.indexOf(opt) + step + options.length) % options.length];
  next.focus();
  next.click();
  e.preventDefault();
});

const registerPicker = $('[data-avatar-picker="register"]');
const modalPicker = $('[data-avatar-picker="modal"]');
renderAvatarPicker(registerPicker, DEFAULT_AVATAR);

/* =========================================================
   Mensajes de auth
   ========================================================= */
const authMsg = $("#auth-message");

function setAuthMessage(text, type = "error") {
  if (!text) {
    authMsg.classList.add("hidden");
    authMsg.textContent = "";
    return;
  }
  authMsg.textContent = text;
  authMsg.className = `alert alert--${type}`;
}

function setFormBusy(form, busy, label) {
  const btn = form.querySelector("button[type=submit]");
  if (!btn.dataset.label) btn.dataset.label = btn.textContent;
  btn.disabled = busy;
  btn.textContent = busy ? label : btn.dataset.label;
  $$("input", form).forEach((i) => (i.disabled = busy));
}

/* =========================================================
   Pestañas de auth
   ========================================================= */
function switchAuthTab(tab) {
  pressInGroup($$("[data-auth-tab]"), (b) => b.dataset.authTab === tab);
  $$("[data-auth-tab]").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.authTab === tab)));
  $("#form-login").classList.toggle("hidden", tab !== "login");
  $("#form-register").classList.toggle("hidden", tab !== "register");
  setAuthMessage("");
  $(tab === "login" ? "#login-username" : "#reg-fullname").focus();
}

$$("[data-auth-tab]").forEach((b) => b.addEventListener("click", () => switchAuthTab(b.dataset.authTab)));

// Fuerza minúsculas en los campos de usuario mientras se escribe
$$("#login-username, #reg-username").forEach((input) =>
  input.addEventListener("input", () => {
    const pos = input.selectionStart;
    input.value = input.value.toLowerCase().replace(/\s/g, "");
    input.setSelectionRange(pos, pos);
  })
);

/* =========================================================
   Formularios de auth
   ========================================================= */
$("#form-login").addEventListener("submit", async (e) => {
  e.preventDefault();
  const form = e.currentTarget;
  const username = form.username.value;
  const password = form.password.value;
  setAuthMessage("");
  setFormBusy(form, true, "Entrando…");
  try {
    await signInUser(username, password);
    form.reset();
    // onAuthStateChange se encarga de mostrar el dashboard
  } catch (err) {
    setAuthMessage(err.message);
  } finally {
    setFormBusy(form, false);
  }
});

$("#form-register").addEventListener("submit", async (e) => {
  e.preventDefault();
  const form = e.currentTarget;
  const payload = {
    fullName: form.fullName.value,
    nickname: form.nickname.value,
    username: form.username.value,
    password: form.password.value,
    avatar: registerPicker.dataset.value || DEFAULT_AVATAR,
  };
  setAuthMessage("");
  setFormBusy(form, true, "Creando cuenta…");
  state.busy = true;
  try {
    const { user, profile } = await signUpUser(payload);
    form.reset();
    setPickerValue(registerPicker, DEFAULT_AVATAR);
    state.busy = false;
    await enterDashboard(user, profile);
  } catch (err) {
    state.busy = false;
    setAuthMessage(err.message);
    // Si quedó una sesión sin perfil por un error, la cerramos para no dejar el estado a medias
    const { data } = await supabase.auth.getSession();
    if (data.session && !(await getCurrentProfile(data.session.user.id).catch(() => null))) {
      await supabase.auth.signOut();
    }
  } finally {
    setFormBusy(form, false);
  }
});

$("#btn-logout").addEventListener("click", async () => {
  try {
    await signOutUser();
  } catch (err) {
    alert(err.message);
  }
});

/* =========================================================
   Navegación del tour (dashboard)
   ========================================================= */
function showPanel(panelId) {
  state.panel = panelId;
  document.body.classList.toggle("gala-active", panelId === "view-golden-ball");
  updateGalaBanner();
  $$(".tour-nav-btn").forEach((b) => {
    const on = b.dataset.panel === panelId;
    b.classList.toggle("active-tab", on);
    on ? b.setAttribute("aria-current", "page") : b.removeAttribute("aria-current");
  });
  $$(".panel").forEach((p) => p.classList.toggle("hidden", p.id !== panelId));
  requestAnimationFrame(syncAllIndicators);

  // Lleva la pestaña activa a la vista en móviles
  $(`.tour-nav-btn[data-panel="${panelId}"]`)?.scrollIntoView({ block: "nearest", inline: "center", behavior: "smooth" });

  if (panelId === "panel-play") loadPlayPanel();
  if (panelId === "view-tournaments") loadTournaments();
  if (panelId === "panel-rankings") loadLeaderboard();
  if (panelId === "panel-specialists") loadSpecialists();
  if (panelId === "panel-history") loadHistory();
  if (panelId === "view-admin") loadAdmin();
  if (panelId === "view-golden-ball") loadGala();
  if (panelId === "view-locker") loadLocker();
  if (panelId === "view-koth") loadKoth();
  if (panelId === "view-grand-masters") loadGrandMasters();
}

/* =========================================================
   GRAND MASTERS
   ========================================================= */
/** Membresía del usuario (servidor) → caché local. Sin red: se conserva la última conocida. */
async function refreshGmMembership() {
  const userId = state.user?.id;
  if (!userId) return state.gm;
  try {
    const gm = await fetchMyGm(userId);
    if (state.user?.id !== userId) return state.gm;
    state.gm = gm;
    writeCache(`gm.me.${userId}`, gm);
  } catch { /* sin red: se mantiene la copia local */ }
  applyGmVisibility();
  return state.gm;
}

/** El selector de circuito del setup solo existe para miembros admitidos. */
function applyGmVisibility() {
  const member = gmApproved(state.gm);
  $("#circuit-block").classList.toggle("hidden", !member || !state.v3);
  if (!member && state.setup.circuit === "gm") applyCircuit("normal");
}

async function loadGrandMasters() {
  const box = $("#gm-content");
  const req = nextRequest("gm");
  if (!box.children.length) box.innerHTML = skeleton(4);
  const gm = await refreshGmMembership();
  if (!isLatest("gm", req)) return;
  if (!gmApproved(gm)) {
    renderGmPanel(box, { gm }); // tarjeta de solicitud: ni una fila del circuito en el DOM
    return;
  }
  try {
    const [ranking, recent, profiles] = await Promise.all([
      cachedFetchGm("gm.ranking", fetchGmRanking),
      cachedFetchGm("gm.recent", () => fetchRecentGmSeries(5)),
      fetchProfilesMap(),
    ]);
    if (!isLatest("gm", req)) return;
    renderGmPanel(box, { gm, ranking, recent, profiles, meId: state.user?.id });
  } catch (err) {
    if (isLatest("gm", req)) box.innerHTML = `<div class="empty-state">${escapeHTML(err.message)}</div>`;
  }
}

/** Caché de datos del circuito SOLO para miembros (se borra al salir del circuito). */
function cachedFetchGm(key, loader) {
  return loader().then((data) => { writeCache(`${key}.${state.user?.id}`, data); return data; })
    .catch((err) => {
      const copy = readCache(`${key}.${state.user?.id}`);
      if (copy !== undefined && isNetworkFailure(err)) return copy;
      throw err;
    });
}

function gmToast(text) {
  const t = $("#gm-toast");
  t.textContent = text;
  t.classList.remove("hidden");
  clearTimeout(gmToast._t);
  gmToast._t = setTimeout(() => t.classList.add("hidden"), 6000);
}

$("#gm-content").addEventListener("click", async (e) => {
  const req = e.target.closest('[data-gm="request"]');
  if (req) {
    req.disabled = true;
    req.textContent = "Enviando…";
    try {
      await requestGmEntry();
      await loadGrandMasters();
    } catch (err) {
      const msg = $("#gm-request-msg");
      if (msg) { msg.textContent = err.message; msg.classList.remove("hidden"); }
      req.disabled = false;
      req.textContent = "Enviar Solicitud";
    }
    return;
  }
  const ch = e.target.closest("[data-gm-challenge]");
  if (ch && gmApproved(state.gm)) {
    state.setup.presetRival = ch.dataset.gmChallenge;
    state.setup.presetCircuit = "gm";
    openSetup();
  }
});

$$(".tour-nav-btn").forEach((b) => b.addEventListener("click", () => showPanel(b.dataset.panel)));
$$("[data-panel-jump]").forEach((b) => b.addEventListener("click", () => showPanel(b.dataset.panelJump)));

/* =========================================================
   Perfil
   ========================================================= */
function profileFromUser(user) {
  const m = user?.user_metadata || {};
  return {
    id: user.id,
    username: m.username || "jugador",
    full_name: m.full_name || m.username || "Jugador",
    nickname: m.nickname || null,
    role: "player",
    avatar: m.avatar || DEFAULT_AVATAR,
    elo_singles: 1200,
    elo_doubles: 1200,
  };
}

/** Barra Rápida del Jugador: avatar, ELO, racha, monedas y acción inmediata. */
function renderHud() {
  const p = state.profile;
  const hud = $("#player-hud");
  if (!p || !hud) return;
  const streak = state.hudStreak || 0;
  hud.innerHTML = `
    <button class="hud-id" type="button" data-hud="profile" aria-label="Mi perfil">${renderAvatarBadge(p, 40)}<span class="hud-name">${escapeHTML(shortName(p))}</span></button>
    <dl class="hud-stats">
      <div><dt>ELO</dt><dd>${fmt(combinedElo(p))}</dd></div>
      <div class="${streak >= 2 ? "is-hot" : ""}"><dt>Racha</dt><dd>${streak > 0 ? `🔥${streak}V` : streak < 0 ? `${Math.abs(streak)}D` : "—"}</dd></div>
      ${typeof p.coins === "number" ? `<div><dt>Monedas</dt><dd>${coinBadge(p.coins)}</dd></div>` : ""}
    </dl>
    <button class="hud-cta press" type="button" data-hud="new">Nuevo partido / Reto</button>`;
}
$("#player-hud")?.addEventListener("click", (e) => {
  const b = e.target.closest("[data-hud]");
  if (!b) return;
  if (b.dataset.hud === "new") openSetup();
  else openPlayerProfile(state.user?.id, { meId: state.user?.id });
});

function renderProfile(profile) {
  renderHud.queue ||= requestAnimationFrame(() => { renderHud.queue = 0; renderHud(); });
  $("#header-profile-badge").textContent = `@${profile.username}`;
  $("#header-avatar").innerHTML = renderAvatarBadge(profile, 40);
  $("#welcome-avatar").innerHTML = renderAvatarBadge(profile, 84, { title: hasPhoto(profile) ? "Foto de perfil" : avatarLabel(profile.avatar) });

  // La pestaña Admin solo existe para role = 'admin' (el servidor también lo verifica)
  const admin = isAdmin(profile);
  $("#nav-admin").classList.toggle("hidden", !admin);
  if (!admin && state.panel === "view-admin") showPanel("panel-play");
  $("#welcome-title").textContent = profile.full_name;
  // Apodo + título equipado del ItemShop
  $("#welcome-nickname").innerHTML = `${escapeHTML(profile.nickname ? `“${profile.nickname}”` : `@${profile.username}`)} ${renderTitle(profile, { size: "md" })}${renderReigningMotes(profile.id)}`;
  $("#stat-combined").textContent = fmt(combinedElo(profile));
  $("#stat-singles").textContent = fmt(profile.elo_singles);
  $("#stat-doubles").textContent = fmt(profile.elo_doubles);

  // Saldo de Foosball Coins (solo con update_v2)
  const coins = $("#header-coins");
  if (typeof profile.coins === "number") {
    coins.innerHTML = coinBadge(profile.coins);
    coins.classList.remove("hidden");
  } else {
    coins.classList.add("hidden");
  }
}

async function refreshProfile() {
  if (!state.user) return;
  const userId = state.user.id;
  try {
    const fresh = await getCurrentProfile(userId);
    if (fresh && state.user?.id === userId) state.profile = fresh;
  } catch { /* sin red: se mantiene el perfil anterior (caché) */ }
  if (state.user?.id === userId && state.profile) renderProfile(state.profile);
  if (state.user?.id === userId) enforcePasswordChange();
  checkBetResults(); // en cada sincronización: ¿se resolvió alguna apuesta?
}

function showToast(text) {
  const toast = $("#dashboard-toast");
  toast.textContent = text;
  toast.classList.remove("hidden");
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => toast.classList.add("hidden"), 6000);
}

/** Promesa con límite de tiempo: en red móvil lenta se sigue con `fallback`. */
function withTimeout(promise, ms, fallback) {
  let t;
  return Promise.race([
    promise.catch(() => fallback),
    new Promise((resolve) => { t = setTimeout(() => resolve(fallback), ms); }),
  ]).finally(() => clearTimeout(t));
}

/* ---------- Aviso de red (no intrusivo) ---------- */
function showNetNotice(text, { offline = false, sticky = false } = {}) {
  const el = $("#net-notice");
  el.textContent = text;
  el.classList.toggle("is-offline", offline);
  el.classList.remove("hidden");
  clearTimeout(showNetNotice._t);
  if (!sticky) showNetNotice._t = setTimeout(() => el.classList.add("hidden"), 6000);
}
window.addEventListener("offline", () => showNetNotice("Sin conexión · los resultados se guardan en este teléfono hasta que vuelva la señal.", { offline: true, sticky: true }));
window.addEventListener("online", () => {
  showNetNotice("Conexión recuperada.");
  if (state.user && readMatchBuffer() && !state.match) renderBufferBanner();
});

/**
 * Entra a la app SIN esperar a la red: perfil y capacidades salen de la caché local
 * (render en < 100 ms) y todo se refresca en segundo plano. En red celular lenta o
 * caída, el usuario sigue operando con lo último que vio.
 */
function enterDashboard(user, profile = null) {
  state.user = user;
  state.profile = profile || cachedProfile(user.id) || profileFromUser(user);
  state.v3 = readCapability("v3") === true;
  state.gm = readCache(`gm.me.${user.id}`) || null;
  renderProfile(state.profile);
  applyGmVisibility();

  // ¿Había un partido a medias en este dispositivo? Se retoma (y vuelve a trabarse si es un reto).
  const saved = loadLiveMatch();
  const savedRotation = loadRotation(user.id);
  if (saved) {
    state.match = saved;
    openScoreboard();
  } else if (savedRotation?.current) {
    state.rotation = savedRotation; // Rotación por Gol a medias: se retoma tal cual
    openRotationView();
  } else {
    showView("dashboard");
    showPanel("panel-play");
  }
  refreshTicker = startTicker($("#ticker"));
  startDashboardPolling();

  // ---------- Segundo plano: nunca bloquea la pantalla ----------
  refreshProfile();
  hasV3().then((v3) => {
    if (v3 === state.v3 || !state.user) return;
    state.v3 = v3;
    if (!views.dashboard.classList.contains("hidden")) showPanel(state.panel); // aparecen retos / apuestas
  });
  refreshGmMembership();
  refreshGalaStatus();
  refreshReigning();
  deliverRotationTrophies();
}

function leaveDashboard() {
  const wasInside = Boolean(state.user) || !views.loading.classList.contains("hidden");
  stopTimer();
  disarmExitGuard();
  stopDashboardPolling();
  stopLobbyPolling();
  closeModal("#coin-modal");
  closeModal("#forfeit-modal");
  releaseWakeLock();
  stopTicker();
  closeModal("#shot-modal");
  closeModal("#finish-modal");
  closeModal("#checkin-modal");
  closeModal("#quicksign-modal");
  closeModal("#set-break");
  closeModal("#avatar-modal");
  closeModal("#tournament-modal");
  closeModal("#participants-modal");
  state.user = null;
  state.profile = null;
  state.match = null;
  state.tournament.currentId = null;
  state.tournament.details = null;
  state.goalsCache.clear();
  $("#tournament-list").innerHTML = "";
  $("#leaderboard").innerHTML = "";
  $("#specialists").innerHTML = "";
  $("#history-feed").innerHTML = "";
  $("#play-recent").innerHTML = "";
  $("#admin-season").innerHTML = "";
  $("#admin-matches").innerHTML = "";
  $("#gm-content").innerHTML = ""; // ni rastro del circuito para la siguiente sesión
  $("#admin-gm").innerHTML = "";
  closePlayerProfile();
  closeLayer();
  closeBetResult();
  galaState.data = null;
  galaState.status = { season: null, voted: false };
  ["#gala-main", "#gala-hof", "#admin-awards"].forEach((s) => ($(s).innerHTML = ""));
  passwordModalForced = false;
  closeModal("#password-modal");
  state.rotation = null; // siguen guardadas en el teléfono para cuando vuelva ese usuario
  state.dypSession = null;
  $("#admin-passwords").innerHTML = "";
  state.gm = null;
  applyGmVisibility();
  $("#nav-admin").classList.add("hidden");
  state.panel = "panel-play";
  showView("auth");
  if (wasInside) switchAuthTab("login"); // no borra un error recién mostrado en el registro
}

async function backToDashboard({ panel = state.panel } = {}) {
  showView("dashboard");
  await refreshProfile();
  showPanel(panel);
}

/* =========================================================
   Modal de perfil: Figuras Oficiales | Subir Foto
   ========================================================= */
const photoState = { blob: null, previewUrl: null };

function setAvatarMessage(text, type = "error") {
  const msg = $("#avatar-message");
  msg.textContent = text || "";
  msg.className = `alert alert--${type}${text ? "" : " hidden"}`;
}

function resetPhotoPicker() {
  if (photoState.previewUrl) URL.revokeObjectURL(photoState.previewUrl);
  photoState.blob = null;
  photoState.previewUrl = null;
  $("#photo-input").value = "";
  $("#photo-info").textContent = "";
  const preview = $("#photo-preview");
  // Vista previa: la foto actual o la figura oficial
  preview.innerHTML = renderAvatarBadge(state.profile, 114);
  preview.classList.toggle("has-image", hasPhoto(state.profile));
  const up = $("#btn-upload-photo");
  up.disabled = true;
  up.textContent = "Subir foto";
  $("#btn-remove-photo").classList.toggle("hidden", !hasPhoto(state.profile));
}

function applyAvatarTab(tab) {
  pressInGroup($$("[data-avatar-tab]"), (b) => b.dataset.avatarTab === tab);
  $$("[data-avatar-tab]").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.avatarTab === tab)));
  $("#avatar-pane-figures").classList.toggle("hidden", tab !== "figures");
  $("#avatar-pane-photo").classList.toggle("hidden", tab !== "photo");
  $("#avatar-pane-color").classList.toggle("hidden", tab !== "color");
  if (tab === "color") openFigureColor();
  setAvatarMessage("");
}

/* ---------- Muñeco de futbolito con color libre ---------- */
const FIG_SWATCHES = ["#183566", "#C81E32", "#F59E0B", "#16A34A", "#7C3AED", "#0EA5E9", "#EC4899", "#F97316", "#111827", "#FFFFFF", "#94A3B8", "#14B8A6"];

function renderFigureColorPreview(hex) {
  $("#figcolor-hex").textContent = hex.toUpperCase();
  $("#figcolor-preview").innerHTML = renderAvatar({ avatar: state.profile?.avatar || DEFAULT_AVATAR, avatar_fig_color: hex }, 132, { title: `Muñeco ${hex}` })
    + `<div class="figcolor-mini">${renderAvatarBadge({ avatar: state.profile?.avatar || DEFAULT_AVATAR, avatar_fig_color: hex }, 44)}<small>Así se verá en rankings y marcador</small></div>`;
  $$("[data-swatch]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.swatch.toLowerCase() === hex.toLowerCase())));
}

function openFigureColor() {
  const current = state.profile?.avatar_fig_color || "#183566";
  $("#figcolor-swatches").innerHTML = FIG_SWATCHES.map((c) => `<button class="figcolor-swatch" type="button" data-swatch="${c}" style="--sw:${c}" aria-label="Color ${c}" aria-pressed="false"></button>`).join("");
  $("#avatar-fig-color-picker").value = current;
  $("#btn-clear-figcolor").classList.toggle("hidden", !state.profile?.avatar_fig_color);
  renderFigureColorPreview(current);
}

$("#avatar-fig-color-picker").addEventListener("input", (e) => renderFigureColorPreview(e.target.value));
$("#figcolor-swatches").addEventListener("click", (e) => {
  const b = e.target.closest("[data-swatch]");
  if (!b) return;
  $("#avatar-fig-color-picker").value = b.dataset.swatch.toLowerCase();
  renderFigureColorPreview(b.dataset.swatch);
  vibrate(8);
});

async function saveFigureColor(hex) {
  const btn = hex ? $("#btn-save-figcolor") : $("#btn-clear-figcolor");
  btn.disabled = true;
  setAvatarMessage("");
  try {
    const saved = await updateMyFigureColor(hex);
    state.profile = { ...state.profile, avatar_fig_color: saved, ...(saved ? { avatar_url: null } : {}) };
    writeCache(`profile.${state.user.id}`, state.profile); // también queda en el teléfono
    closeModal("#avatar-modal");
    showToast(saved ? `Tu muñeco ahora es ${saved}` : "Volviste a los colores oficiales");
    vibrate([15, 30, 15]);
    refreshAfterAvatarChange();
  } catch (err) {
    setAvatarMessage(err.message);
  } finally {
    btn.disabled = false;
  }
}
$("#btn-save-figcolor").addEventListener("click", () => saveFigureColor($("#avatar-fig-color-picker").value.toUpperCase()));
$("#btn-clear-figcolor").addEventListener("click", () => saveFigureColor(null));

function openAvatarModal() {
  renderAvatarPicker(modalPicker, state.profile?.avatar || DEFAULT_AVATAR);
  setAvatarMessage("");
  const btn = $("#btn-save-avatar");
  btn.disabled = false;
  btn.textContent = "Usar esta figura";
  resetPhotoPicker();
  openModal("#avatar-modal");
  applyAvatarTab(hasPhoto(state.profile) ? "photo" : state.profile?.avatar_fig_color ? "color" : "figures");
  requestAnimationFrame(syncAllIndicators);
}

/** Refresca la vista actual para que aparezca la nueva imagen. */
function refreshAfterAvatarChange() {
  renderProfile(state.profile);
  if (state.panel !== "panel-play") showPanel(state.panel);
  else loadPlayPanel();
}

async function saveAvatar() {
  const choice = modalPicker.dataset.value;
  const btn = $("#btn-save-avatar");
  if (!choice || (choice === state.profile?.avatar && !hasPhoto(state.profile))) {
    closeModal("#avatar-modal");
    return;
  }
  btn.disabled = true;
  btn.textContent = "Guardando…";
  setAvatarMessage("");
  try {
    await updateMyAvatar(choice); // también quita la foto personalizada
    // Figura oficial = colores oficiales: se quita el color libre si lo había
    if (state.profile?.avatar_fig_color) { try { await updateMyFigureColor(null); } catch { /* sin v7 */ } }
    state.profile = { ...state.profile, avatar: choice, avatar_url: null, avatar_fig_color: null };
    closeModal("#avatar-modal");
    showToast(`Nueva figura: ${avatarLabel(choice)}`);
    vibrate([15, 30, 15]);
    refreshAfterAvatarChange();
  } catch (err) {
    setAvatarMessage(err.message);
    btn.disabled = false;
    btn.textContent = "Reintentar";
  }
}

$("#photo-input").addEventListener("change", async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  setAvatarMessage("");
  $("#photo-info").textContent = "Procesando imagen…";
  try {
    const blob = await compressProfilePhoto(file);
    if (photoState.previewUrl) URL.revokeObjectURL(photoState.previewUrl);
    photoState.blob = blob;
    photoState.previewUrl = URL.createObjectURL(blob);
    const preview = $("#photo-preview");
    preview.innerHTML = `<img src="${photoState.previewUrl}" alt="Vista previa de tu foto">`;
    preview.classList.add("has-image");
    const kb = (n) => `${Math.max(1, Math.round(n / 1024))} KB`;
    $("#photo-info").textContent = `${kb(file.size)} → ${kb(blob.size)} · 300×300 JPEG`;
    $("#btn-upload-photo").disabled = false;
  } catch (err) {
    resetPhotoPicker();
    setAvatarMessage(err.message);
  }
});

$("#btn-upload-photo").addEventListener("click", async () => {
  if (!photoState.blob || !state.user) return;
  const btn = $("#btn-upload-photo");
  btn.disabled = true;
  btn.textContent = "Subiendo…";
  setAvatarMessage("");
  try {
    const url = await uploadProfilePhoto(state.user.id, photoState.blob);
    state.profile = { ...state.profile, avatar_url: url };
    closeModal("#avatar-modal");
    showToast("¡Foto de perfil actualizada!");
    vibrate([15, 30, 15]);
    refreshAfterAvatarChange();
  } catch (err) {
    setAvatarMessage(err.message);
    btn.disabled = false;
    btn.textContent = "Reintentar subida";
  }
});

$("#btn-remove-photo").addEventListener("click", async () => {
  const btn = $("#btn-remove-photo");
  btn.disabled = true;
  try {
    await removeProfilePhoto(state.user.id);
    state.profile = { ...state.profile, avatar_url: null };
    closeModal("#avatar-modal");
    showToast(`Foto eliminada · vuelves a ${avatarLabel(state.profile.avatar)}`);
    refreshAfterAvatarChange();
  } catch (err) {
    setAvatarMessage(err.message);
  } finally {
    btn.disabled = false;
  }
});

$$("[data-avatar-tab]").forEach((b) => b.addEventListener("click", () => applyAvatarTab(b.dataset.avatarTab)));
$("#header-profile").addEventListener("click", openAvatarModal);
$("#welcome-figure").addEventListener("click", openAvatarModal);
$("#btn-save-avatar").addEventListener("click", saveAvatar);
$("#avatar-modal").addEventListener("click", (e) => {
  if (e.target.id === "avatar-modal") closeModal("#avatar-modal");
});

/* =========================================================
   Panel: Partidos (temporada + últimos partidos)
   ========================================================= */
async function loadPlayPanel() {
  loadPendingAlerts();
  loadChallengeAlerts();
  loadSeasonStats();
  loadFeed($("#play-recent"), 5, "play-feed");
  loadNextMatch();
  loadLiveBets();
  loadRadar();
  renderBufferBanner();
  renderSessionBanner();
}

/** Rotación DYP pendiente: no se puede cerrar hasta terminarla, así que se ofrece retomarla. */
function renderSessionBanner() {
  const el = $("#session-banner");
  const s = state.dypSession || loadDypSession();
  if (!s) { el.classList.add("hidden"); return; }
  state.dypSession = s;
  const { done, total } = sessionProgress(s);
  el.innerHTML = `<span>🔄 <b>Rotación DYP${s.isGm ? " · Grand Masters" : ""}</b> · ${s.champion ? "terminada: ¡campeón coronado!" : `${done}/${total} partidos jugados`}</span>
    <button class="btn btn-sm btn-primary" type="button" data-action="dyp-session-resume">${s.champion ? "Ver campeón" : "Continuar"}</button>`;
  el.classList.remove("hidden");
}

/* ---------- Sondeo ligero mientras el panel está abierto (retos y grada) ---------- */
let dashTick = 0;
function startDashboardPolling() {
  stopDashboardPolling();
  state.dashTimer = setInterval(() => {
    if (document.visibilityState !== "visible" || !state.user) return;
    checkBetResults();
    dashTick += 1;
    if (dashTick % 3 === 0) { refreshGalaStatus(); refreshReigning(); } // cada minuto
    if (views.dashboard.classList.contains("hidden")) return;
    // Escrutinio en vivo de la gala (solo con la votación abierta, para no borrar formularios)
    if (state.panel === "view-admin" && galaState.status.season && !adminState.busy) loadAwardAdmin();
    if (state.panel !== "panel-play") return;
    loadChallengeAlerts();
    loadLiveBets();
  }, 20000); // sondeo REST suave (sin WebSockets): cada 20 s y solo con la pestaña visible
}
function stopDashboardPolling() {
  clearInterval(state.dashTimer);
  state.dashTimer = null;
}

/* =========================================================
   V3 · RETOS ENTRANTES (el rival acepta desde su celular)
   ========================================================= */
const SERIES_NAMES = { single: "Single Game", bo3: "Best of 3", bo5: "Best of 5" };

async function loadChallengeAlerts() {
  const box = $("#challenge-alerts");
  if (!state.v3) { box.classList.add("hidden"); return; }
  const req = nextRequest("challenges");
  const list = await fetchIncomingChallenges(state.user?.id);
  if (!isLatest("challenges", req)) return;
  if (!list.length) { box.innerHTML = ""; box.classList.add("hidden"); return; }
  const players = await withTimeout(getPlayers(), 4500, []);
  const byId = Object.fromEntries(players.map((p) => [p.id, p]));
  box.classList.remove("hidden");
  box.innerHTML = list.map((c) => {
    const ch = byId[c.challenger_id];
    const fmtTxt = c.series_format === "single" ? `Single Game a ${c.goals_per_set}` : SERIES_NAMES[c.series_format];
    const partner = (c.team_a_ids || []).filter((id) => id !== c.challenger_id).map((id) => byId[id]).filter(Boolean);
    return `
      <article class="challenge-alert${c.is_grand_masters ? " challenge-alert--gm" : ""}">
        <p class="ca-flag">${c.is_grand_masters ? "✦ Reto Grand Masters" : "Reto en la mesa"}</p>
        <p class="ca-text"><b>@${escapeHTML(ch?.username ?? "?")}</b>${partner.length ? ` y ${escapeHTML(partner.map(shortName).join(" & "))}` : ""} te desafía${c.is_dyp ? " (DYP)" : ""} a un partido (Formato: <b>${fmtTxt}</b>${c.wager_amount ? `, Apuesta: <b>${c.wager_amount} 🪙</b>` : ""}). ¿Aceptas?</p>
        <div class="ca-actions">
          <button class="ma-btn ma-btn--ok" type="button" data-accept-challenge="${c.id}">Aceptar Reto</button>
          <button class="ma-btn ma-btn--no" type="button" data-decline-challenge="${c.id}">Rechazar</button>
        </div>
      </article>`;
  }).join("");
}

document.addEventListener("click", async (e) => {
  const acc = e.target.closest("[data-accept-challenge]");
  const dec = e.target.closest("[data-decline-challenge]");
  if (!acc && !dec) return;
  const btn = acc || dec;
  btn.disabled = true;
  try {
    if (acc) {
      const res = await acceptChallenge(acc.dataset.acceptChallenge);
      showToast(`Reto aceptado${res?.wager ? ` · apuesta de ${res.wager} 🪙 en juego` : ""}. El marcador lo lleva quien te retó.`);
      refreshProfile();
    } else {
      await declineChallenge(dec.dataset.declineChallenge);
      showToast("Reto rechazado.");
    }
    loadChallengeAlerts();
  } catch (err) {
    showToast(err.message);
    btn.disabled = false;
  }
});

/* =========================================================
   V3 · APUESTAS DE LA GRADA
   ========================================================= */
async function loadLiveBets() {
  const box = $("#live-bets");
  if (!state.v3) { box.classList.add("hidden"); return; }
  const req = nextRequest("live-bets");
  const list = await withTimeout(fetchLiveMatches(state.user?.id), 6000, []);
  if (!isLatest("live-bets", req)) return;
  renderLiveBets(box, list, { coins: state.profile?.coins ?? 0 });
}

$("#live-bets").addEventListener("click", async (e) => {
  const amountBtn = e.target.closest("[data-bet-amount]");
  if (amountBtn) {
    $$("[data-bet-amount]", amountBtn.parentElement).forEach((b) => b.setAttribute("aria-pressed", String(b === amountBtn)));
    return;
  }
  const pick = e.target.closest("[data-bet-team]");
  if (!pick) return;
  const wrap = pick.closest("[data-bet-match]");
  const amount = Number($('[data-bet-amount][aria-pressed="true"]', wrap)?.dataset.betAmount || 10);
  if (!confirm(`¿Apostar ${amount} monedas al Equipo ${pick.dataset.betTeam}? No se puede cambiar después.`)) return;
  $$("button", wrap).forEach((b) => (b.disabled = true));
  try {
    await placeBet(wrap.dataset.betMatch, pick.dataset.betTeam, amount);
    vibrate([15, 30, 15]);
    await refreshProfile();
    showToast(`Apuesta registrada: ${amount} 🪙 al Equipo ${pick.dataset.betTeam}. Se paga al confirmarse el resultado.`);
    loadLiveBets();
  } catch (err) {
    showToast(err.message);
    loadLiveBets();
  }
});

/* ---------- ADN ofensivo ---------- */
async function loadRadar() {
  const box = $("#shot-radar");
  const req = nextRequest("radar");
  const dna = await withTimeout(fetchShotDNA(state.user?.id), 6000, null);
  if (isLatest("radar", req)) renderShotRadar(box, dna);
}

/* ---------- Buffer offline: resultado sin enviar ---------- */
function renderBufferBanner() {
  const box = $("#buffer-banner");
  const buf = readMatchBuffer();
  if (!buf || state.match) { box.classList.add("hidden"); box.innerHTML = ""; return; }
  box.classList.remove("hidden");
  box.innerHTML = `
    <span>Hay un resultado guardado en este teléfono que no se pudo enviar (${escapeHTML(buf.label || "partido")}).</span>
    <button class="btn btn-primary btn-sm" type="button" data-action="retry-buffer">Reintentar Envío de Resultado</button>
    <button class="link-btn" type="button" data-action="discard-buffer">Descartar</button>`;
}

async function sendBufferedResult(buf) {
  return buf.kind === "challenge"
    ? submitChallengeResult(buf.payload)
    : saveFinishedMatch(buf.payload);
}

/* =========================================================
   ANTI-FRAUDE · alertas de confirmación en el dashboard
   ========================================================= */
async function loadPendingAlerts() {
  const box = $("#pending-alerts");
  const req = nextRequest("pending");
  try {
    const pending = await fetchPendingForMe(state.user?.id);
    if (!isLatest("pending", req)) return;
    renderPendingAlerts(box, pending);
  } catch {
    if (isLatest("pending", req)) box.classList.add("hidden");
  }
}

document.addEventListener("click", async (e) => {
  const ok = e.target.closest("[data-confirm-match]");
  const no = e.target.closest("[data-reject-match]");
  if (!ok && !no) return;
  const id = (ok || no).dataset.confirmMatch || (ok || no).dataset.rejectMatch;
  const withdraw = no?.dataset.withdraw === "1";

  if (no && !confirm(withdraw
    ? "¿Retirar este resultado? Quedará anulado y no contará."
    : "¿Rechazar este resultado? No se moverá el ELO y quedará registrado para revisión del admin.")) return;

  const btns = $$(`[data-confirm-match="${id}"], [data-reject-match="${id}"]`);
  btns.forEach((b) => (b.disabled = true));
  try {
    if (ok) {
      const result = await confirmMatch(id);
      vibrate([20, 50, 20]);
      await refreshProfile();
      showToast(confirmedToast(result));
    } else {
      await rejectMatch(id, withdraw ? "withdrawn_by_submitter" : null);
      showToast(withdraw ? "Resultado retirado." : "Resultado rechazado · queda archivado para el admin.");
    }
    ["#leaderboard", "#history-feed", "#specialists", "#tournament-list"].forEach((sel) => ($(sel).innerHTML = ""));
    refreshTicker?.();
    loadPlayPanel();
  } catch (err) {
    showToast(err.message);
    btns.forEach((b) => (b.disabled = false));
  }
});

/* =========================================================
   LOCKER ROOM · monedas, compras y equipamiento
   ========================================================= */
function lockerMessage(text, isError = false) {
  const ok = $("#locker-toast");
  const err = $("#locker-error");
  ok.classList.add("hidden");
  err.classList.add("hidden");
  if (!text) return;
  const el = isError ? err : ok;
  el.textContent = text;
  el.classList.remove("hidden");
}

async function loadLocker() {
  const box = $("#locker-content");
  const req = nextRequest("locker");
  if (!box.children.length) box.innerHTML = skeleton(4);
  try {
    // La vitrina VIP solo existe para miembros admitidos (estado fresco del servidor)
    const [data] = await Promise.all([fetchLocker(state.user?.id), refreshGmMembership()]);
    if (!isLatest("locker", req)) return;
    renderLocker(box, data, { vip: renderGmVipShop(state.gm) });
    if (state.profile) {
      state.profile = { ...state.profile, coins: data.coins, equipped_title: data.equipped.title, equipped_frame: data.equipped.frame, equipped_emote: data.equipped.emote, equipped_sticker: data.equipped.sticker };
      writeCache(`profile.${state.user.id}`, state.profile); // el sticker equipado queda también en el teléfono
      renderProfile(state.profile);
    }
  } catch (err) {
    if (isLatest("locker", req)) box.innerHTML = `<div class="empty-state">${escapeHTML(err.message)}</div>`;
  }
}

$("#locker-content").addEventListener("click", async (e) => {
  // ---------- Boosts Grand Masters (Fichas Moradas) ----------
  const boostBtn = e.target.closest("[data-gm-boost]");
  if (boostBtn) {
    const boost = GM_BOOSTS.find((b) => b.id === boostBtn.dataset.gmBoost);
    if (!boost || !gmApproved(state.gm)) return;
    if (!confirm(`¿Comprar «${boost.name}» por ${boost.cost} Fichas Moradas?\n${boost.desc}`)) return;
    boostBtn.disabled = true;
    lockerMessage("");
    try {
      const res = await buyGmBoost(boost.id);
      state.gm = { ...state.gm, row: { ...state.gm.row, purple_coins: res.purple_coins, gm_elo: res.gm_elo, active_boosts: res.active_boosts } };
      writeCache(`gm.me.${state.user.id}`, state.gm);
      lockerMessage(boost.id === "tier_leap" ? `¡Salto de Peldaño! Tu ELO GM ahora es ${fmt(res.gm_elo)}.` : `${boost.name} activado para tu siguiente serie.`);
      vibrate([15, 40, 15]);
      await loadLocker();
    } catch (err) {
      lockerMessage(err.message, true);
      boostBtn.disabled = false;
    }
    return;
  }

  const buy = e.target.closest("[data-buy]");
  const equip = e.target.closest("[data-equip]");
  const unequip = e.target.closest("[data-unequip]");
  const btn = buy || equip || unequip;
  if (!btn) return;
  btn.disabled = true;
  lockerMessage("");
  try {
    if (buy) {
      const name = (ITEM_CATALOG[buy.dataset.buy] || VICTORY_STICKERS[buy.dataset.buy])?.name || "artículo";
      if (!confirm(`¿Comprar «${name}»?`)) { btn.disabled = false; return; }
      await buyItem(buy.dataset.buy);
      await equipItem(buy.dataset.buy); // se equipa al comprar
      lockerMessage(`¡${name} desbloqueado y equipado!`);
      vibrate([15, 40, 15]);
    } else if (equip) {
      await equipItem(equip.dataset.equip);
      lockerMessage(`${(ITEM_CATALOG[equip.dataset.equip] || VICTORY_STICKERS[equip.dataset.equip])?.name || "Artículo"} equipado.`);
    } else {
      await unequipItem(unequip.dataset.unequip);
      lockerMessage("Artículo quitado.");
    }
    $("#leaderboard").innerHTML = ""; // el ranking muestra títulos y marcos
    await loadLocker();
  } catch (err) {
    lockerMessage(err.message, true);
    btn.disabled = false;
  }
});

/** Columna derecha: tu próximo partido de liga / torneo, con acceso directo al marcador. */
async function loadNextMatch() {
  const box = $("#next-match");
  const req = nextRequest("next-match");
  try {
    const next = await fetchMyNextMatch(state.user?.id);
    if (!isLatest("next-match", req)) return;
    if (!next || !next.rival) {
      box.innerHTML = `<p class="nm-empty">No tienes partidos de liga pendientes. Cuando el admin inicie la Liga Semestral, tu siguiente rival aparecerá aquí.</p>`;
      return;
    }
    const { competition: c, match: m, me, rival } = next;
    const side = (entry) => `${entry.players.map((p) => renderAvatarBadge(p, 34)).join("")}<span>${escapeHTML(entryName(entry))}</span>`;
    box.innerHTML = `
      <div class="next-match">
        <span class="nm-side">${side(me)}</span>
        <span class="nm-vs">VS</span>
        <span class="nm-side">${side(rival)}</span>
      </div>
      <div class="nm-meta">
        <span>${escapeHTML(c.name)} · ${c.format === FORMATS.LEAGUE ? `Jornada ${m.round}` : `Ronda ${m.round}`} · a ${c.max_goals}</span>
        <button class="nm-play" type="button" data-play-match="${m.id}" data-competition="${c.id}">▶ Jugar</button>
      </div>`;
  } catch {
    if (isLatest("next-match", req)) box.innerHTML = `<p class="nm-empty">No se pudo cargar tu próximo partido.</p>`;
  }
}

/* =========================================================
   GOLDEN BALL · banner global, boleta, altar y ceremonia
   ========================================================= */
const galaState = { data: null, seasonId: null, ballot: null, sending: false, status: { season: null, voted: false } };
const draftKey = () => `f247.ballot.${galaState.data?.voting?.id}.${state.user?.id}`;

/** ¿Hay votación abierta? Se consulta al entrar y cada minuto; la última respuesta queda en el teléfono. */
async function refreshGalaStatus() {
  const uid = state.user?.id;
  if (!uid) return;
  const key = `gala.status.${uid}`;
  if (!galaState.status.season) {
    const copy = readCache(key);
    if (copy) { galaState.status = copy; updateGalaBanner(); }
  }
  try {
    const status = await fetchGalaStatus(uid);
    if (state.user?.id !== uid) return;
    galaState.status = status;
    writeCache(key, status);
  } catch { /* sin red o sin update_v8: se mantiene lo último conocido */ }
  updateGalaBanner();
}

function updateGalaBanner() {
  const el = $("#gala-global");
  const visible = Boolean(state.user && galaState.status.season)
    && (state.view === "tournamentDetail" || (state.view === "dashboard" && state.panel !== "view-golden-ball"));
  if (visible) renderGalaBanner(el, galaState.status);
  el.classList.toggle("hidden", !visible);
}

document.addEventListener("click", (e) => {
  const go = e.target.closest("[data-panel-go]");
  if (!go) return;
  if (state.view === "dashboard") { showPanel(go.dataset.panelGo); window.scrollTo({ top: 0, behavior: "instant" }); }
  else backToDashboard({ panel: go.dataset.panelGo });
});

function galaToast(text, isError = false) {
  const t = $("#gala-toast");
  t.textContent = text || "";
  t.classList.toggle("is-error", isError);
  t.classList.toggle("hidden", !text);
  clearTimeout(galaToast._t);
  if (text) galaToast._t = setTimeout(() => t.classList.add("hidden"), 6000);
}

/** Mensaje junto a la barra de la boleta (siempre a la vista mientras se vota). */
function ballotHint(text, isError = false) {
  const el = $("[data-ballot-hint]");
  if (!el) return;
  el.textContent = text;
  el.classList.toggle("is-error", isError);
  el.classList.remove("hidden");
  clearTimeout(ballotHint._t);
  ballotHint._t = setTimeout(() => el.classList.add("hidden"), 5000);
}

async function loadGala() {
  const main = $("#gala-main");
  const req = nextRequest("gala");
  if (!main.children.length) main.innerHTML = skeleton(3);
  try {
    const data = await fetchGala(state.user?.id);
    if (!isLatest("gala", req)) return;
    galaState.data = data;
    renderGala();
    maybeAutoCeremony();
  } catch (err) {
    if (!isLatest("gala", req)) return;
    main.innerHTML = `<div class="empty-state">${escapeHTML(isNetworkFailure(err) ? "Sin conexión. La gala se carga en cuanto vuelva la señal." : err.message)}</div>`;
    $("#gala-hof").innerHTML = "";
  }
}

/** Borrador guardado en el teléfono, sin nominados que ya no existan. */
function loadBallotDraft(data) {
  const ballot = emptyBallot();
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(draftKey()) || "null"); } catch { /* borrador ilegible */ }
  AWARD_CATEGORIES.forEach((c) => {
    const valid = new Set(data.nominees.filter((n) => n.category === c.key && (c.key === DUO || n.profile_id !== state.user?.id)).map((n) => n.id));
    (saved?.[c.key] || []).slice(0, 3).forEach((id, i) => {
      if (valid.has(id) && !ballot[c.key].includes(id)) ballot[c.key][i] = id;
    });
  });
  return ballot;
}

function renderGala() {
  const data = galaState.data;
  if (!data) return;
  const main = $("#gala-main");
  const hof = $("#gala-hof");
  const ctx = { meId: state.user?.id, isAdmin: isAdmin(state.profile) };
  if (!data.voting) {
    renderAltar(main, data, { ...ctx, seasonId: galaState.seasonId });
    hof.innerHTML = "";
    return;
  }
  if (data.myVotes) renderReceipt(main, data, ctx);
  else {
    galaState.ballot = loadBallotDraft(data);
    renderBallot(main, data, ctx);
    syncBallot(main, galaState.ballot);
  }
  if (data.closed.length) renderAltar(hof, data, { ...ctx, seasonId: galaState.seasonId, compact: true });
  else hof.innerHTML = "";
}

/** La ceremonia se reproduce sola una vez por gala recién cerrada. */
function maybeAutoCeremony() {
  const last = galaState.data?.closed[0];
  if (!last || galaState.data.voting || isLayerOpen() || state.panel !== "view-golden-ball" || state.view !== "dashboard") return;
  const flag = `f247.ceremony.${last.id}`;
  if (localStorage.getItem(flag) || Date.now() - Date.parse(last.closed_at || 0) > 21 * 864e5) return;
  const awards = ceremonyAwards(galaState.data, last.id);
  if (!awards.length) return;
  try { localStorage.setItem(flag, "1"); } catch { return; }
  launchAwardCeremony({ awards, label: `Gala ${last.season_label}` });
}

async function sendBallot(btn) {
  if (galaState.sending || !AWARD_CATEGORIES.every((c) => isCategoryReady(galaState.ballot?.[c.key]))) return;
  if (!confirm("¿Enviar tu votación oficial?\nEs definitiva: después no podrás cambiarla.")) return;
  galaState.sending = true;
  btn.disabled = true;
  btn.textContent = "Enviando…";
  try {
    await submitBallot(galaState.data.voting.id, galaState.ballot);
    localStorage.removeItem(draftKey());
    vibrate([20, 60, 20]);
    launchConfetti();
    await loadGala();
    window.scrollTo({ top: 0, behavior: "instant" });
    refreshGalaStatus();
  } catch (err) {
    btn.textContent = "ENVIAR MI VOTACIÓN OFICIAL";
    btn.disabled = false;
    ballotHint(err.message, true);
    if (/Ya enviaste|cerrada|cambiaron/.test(err.message)) loadGala();
  } finally {
    galaState.sending = false;
  }
}

$("#view-golden-ball").addEventListener("click", (e) => {
  const card = e.target.closest(".vote-card");
  if (card && !card.disabled && galaState.ballot && !galaState.sending) {
    const picks = galaState.ballot[card.dataset.category];
    const at = picks.indexOf(card.dataset.nominee);
    const free = picks.indexOf(null);
    if (at >= 0) picks[at] = null;            // segundo toque: libera su lugar
    else if (free >= 0) picks[free] = card.dataset.nominee; // el lugar libre más alto
    else {
      ballotHint("Ya elegiste tu Top 3 en esta categoría. Toca uno de tus elegidos para quitarlo si deseas cambiarlo");
      vibrate([10, 40, 10]);
      return;
    }
    vibrate(12);
    try { localStorage.setItem(draftKey(), JSON.stringify(galaState.ballot)); } catch { /* sin espacio */ }
    syncBallot($("#gala-main"), galaState.ballot);
    return;
  }
  const goto = e.target.closest("[data-goto-cat]");
  if (goto) { $(`#cat-${goto.dataset.gotoCat}`)?.scrollIntoView({ block: "start", behavior: "smooth" }); return; }
  const send = e.target.closest("[data-ballot-send]");
  if (send) { sendBallot(send); return; }
  const tab = e.target.closest("[data-gala-season]");
  if (tab) { galaState.seasonId = tab.dataset.galaSeason; renderGala(); return; }
  const cer = e.target.closest("[data-ceremony]");
  if (cer) {
    const season = galaState.data.closed.find((s) => s.id === cer.dataset.ceremony);
    launchAwardCeremony({ awards: ceremonyAwards(galaState.data, season.id), label: `Gala ${season.season_label}` });
  }
});

// Foto del campeón en su marco dorado
$("#view-golden-ball").addEventListener("change", async (e) => {
  const input = e.target.closest("[data-champion-photo]");
  const file = input?.files?.[0];
  if (!file) return;
  galaToast("Subiendo tu foto…");
  try {
    await uploadChampionPhoto(state.user.id, input.dataset.championPhoto, await compressProfilePhoto(file, 720));
    galaToast("Tu foto ya está en el altar de campeones.");
    await loadGala();
  } catch (err) {
    galaToast(err.message, true);
    input.value = "";
  }
});

/** Cambiaron los campeones vigentes: se repinta lo que esté a la vista. */
window.addEventListener("fooslea:reigning", () => {
  if (!state.user) return;
  renderProfile(state.profile);
  refreshTicker?.();
  ["#leaderboard", "#specialists", "#history-feed"].forEach((s) => ($(s).innerHTML = ""));
  if (state.view === "dashboard" && !["view-golden-ball", "view-admin"].includes(state.panel)) showPanel(state.panel);
});

/* =========================================================
   RESULTADO DE APUESTAS (aviso automático)
   ========================================================= */
const betNotice = { el: null, busy: false, seen: new Set(), focus: null };

function closeBetResult() {
  if (!betNotice.el) return;
  betNotice.el.remove();
  betNotice.el = null;
  if (betNotice.focus?.isConnected) betNotice.focus.focus({ preventScroll: true });
}

/** Nunca interrumpe un marcador, una rotación ni un sorteo en curso. */
async function checkBetResults() {
  const uid = state.user?.id;
  if (!uid || betNotice.busy || betNotice.el || isLayerOpen()) return;
  if (!["dashboard", "tournamentDetail"].includes(state.view)) return;
  betNotice.busy = true;
  try {
    const pending = (await fetchBetNotifications()).filter((b) => !betNotice.seen.has(b.id));
    if (pending.length && state.user?.id === uid && ["dashboard", "tournamentDetail"].includes(state.view) && !isLayerOpen()) showBetResult(pending[0]);
  } catch { /* sin red: se intenta en la próxima sincronización */ } finally {
    betNotice.busy = false;
  }
}

function showBetResult(b) {
  betNotice.focus = document.activeElement;
  const el = document.createElement("div");
  el.className = "br-backdrop";
  el.innerHTML = renderBetResult(b);
  document.body.append(el);
  betNotice.el = el;
  el.querySelector(".br-card").focus({ preventScroll: true });
  vibrate(b.status === "won" ? [20, 50, 20, 50, 40] : 25);
  const done = async () => {
    betNotice.seen.add(b.id); // aunque falle la red no se repite en esta sesión
    closeBetResult();
    try { await acknowledgeBets([b.id]); } catch { /* reaparece en la próxima visita */ }
    refreshProfile(); // saldo al día y, si hay otra apuesta resuelta, la siguiente tarjeta
  };
  el.querySelector("[data-bet-ack]").addEventListener("click", done);
  el.addEventListener("keydown", (e) => {
    if (e.key === "Escape") { e.stopPropagation(); done(); }
    if (e.key === "Tab") { e.preventDefault(); el.querySelector("[data-bet-ack]").focus(); }
  });
}

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState !== "visible" || !state.user) return;
  checkBetResults();
  refreshGalaStatus();
});

async function loadSeasonStats() {
  const req = nextRequest("season");
  try {
    const rows = await fetchRankings("combined");
    if (!isLatest("season", req)) return;
    const me = rows.find((r) => r.id === state.user?.id);
    const played = me?.played || 0;
    // Sin partidos no hay guiones huérfanos: badges de estado
    if (played) $("#stat-position").textContent = `#${me.position} de ${rows.length} en el ranking`;
    else $("#stat-position").innerHTML = `<span class="status-badge">Pendiente de clasificación</span>`;
    $("#welcome-rank").innerHTML = renderRankBadge(me?.rank, { size: "md", showPercentile: true });
    $("#stat-played").textContent = played;
    $("#stat-record").textContent = me ? `${me.wins}-${me.losses}` : "0-0";
    if (played) $("#stat-pct").textContent = `${me.winPct}%`;
    else $("#stat-pct").textContent = "—";
    const streak = $("#stat-streak");
    if (me?.streak) streak.textContent = me.streak > 0 ? `${me.streak}V` : `${Math.abs(me.streak)}D`;
    else streak.innerHTML = played ? `<span class="status-badge">Sin racha</span>` : "—";
    streak.classList.toggle("is-hot", Boolean(me && me.streak >= 2));
    state.hudStreak = me?.streak || 0;
    renderHud();
  } catch {
    if (isLatest("season", req)) $("#stat-position").innerHTML = `<span class="status-badge">Sin conexión</span>`;
  }
}

/* =========================================================
   Panel: Rankings
   ========================================================= */
async function loadLeaderboard() {
  const container = $("#leaderboard");
  const mode = state.rankMode;
  const req = nextRequest("rankings");

  $("#rank-subtitle").textContent = RANK_SUBTITLES[mode];
  container.setAttribute("aria-busy", "true");
  if (!container.children.length) container.innerHTML = skeleton(5);

  try {
    const rows = await fetchRankings(mode);
    if (!isLatest("rankings", req)) return;
    renderLeaderboard(container, rows, { mode, meId: state.user?.id });
  } catch (err) {
    if (isLatest("rankings", req)) container.innerHTML = `<div class="empty-state">${escapeHTML(err.message)}</div>`;
  } finally {
    if (isLatest("rankings", req)) container.setAttribute("aria-busy", "false");
  }
}

$$("[data-filter]").forEach((b) =>
  b.addEventListener("click", () => {
    if (state.rankMode === b.dataset.filter) return;
    state.rankMode = b.dataset.filter;
    pressInGroup($$("[data-filter]"), (x) => x === b);
    $("#leaderboard").innerHTML = skeleton(5);
    loadLeaderboard();
  })
);

/* =========================================================
   Panel: Especialistas
   ========================================================= */
async function loadSpecialists() {
  const container = $("#specialists");
  const req = nextRequest("specialists");
  if (!container.children.length) container.innerHTML = skeleton(3);
  try {
    const cards = await fetchShotSpecialists();
    if (!isLatest("specialists", req)) return;
    renderSpecialists(container, cards, { meId: state.user?.id });
  } catch (err) {
    if (isLatest("specialists", req)) container.innerHTML = `<div class="empty-state">${escapeHTML(err.message)}</div>`;
  }
  // Salón de Récords (V3); se oculta si la migración no está
  fetchRecords().then((rows) => renderRecords($("#records"), rows)).catch(() => renderRecords($("#records"), null));
}

/* =========================================================
   V3 · REY DE LA MESA
   ========================================================= */
async function loadKoth() {
  const box = $("#koth-content");
  const req = nextRequest("koth");
  if (!box.children.length) box.innerHTML = skeleton(3);
  try {
    const data = await fetchKoth(state.user?.id);
    if (isLatest("koth", req)) renderKoth(box, data, { meId: state.user?.id });
  } catch (err) {
    if (isLatest("koth", req)) box.innerHTML = `<div class="empty-state">${escapeHTML(err.message)}</div>`;
  }
}

function kothToast(text) {
  const t = $("#koth-toast");
  t.textContent = text;
  t.classList.remove("hidden");
  clearTimeout(kothToast._t);
  kothToast._t = setTimeout(() => t.classList.add("hidden"), 5000);
}

$("#koth-content").addEventListener("click", async (e) => {
  const act = e.target.closest("[data-koth]");
  const duel = e.target.closest("[data-koth-challenge]");
  if (duel) {
    // Abre el setup 1v1 con el rey como rival (el reto pasa por aceptación y volado)
    state.setup.presetRival = duel.dataset.kothChallenge;
    openSetup();
    return;
  }
  if (!act) return;
  act.disabled = true;
  try {
    if (act.dataset.koth === "join") {
      const res = await joinQueue();
      kothToast(`Estás en la fila · posición ${res?.position ?? "?"}.`);
    } else {
      await leaveQueue();
      kothToast("Saliste de la fila.");
    }
    loadKoth();
  } catch (err) {
    kothToast(err.message);
    act.disabled = false;
  }
});

/* =========================================================
   Panel: Historial (+ feed corto del panel Partidos)
   ========================================================= */
async function loadFeed(container, limit, key) {
  const req = nextRequest(key);
  if (!container.children.length) container.innerHTML = skeleton(Math.min(limit, 3));
  try {
    const matches = await fetchRecentMatches(limit);
    if (!isLatest(key, req)) return;
    if (matches[0]) Object.assign(state.feedProfiles, matches[0].profiles);
    renderRecentMatches(container, matches, { meId: state.user?.id });
  } catch (err) {
    if (isLatest(key, req)) container.innerHTML = `<div class="empty-state">${escapeHTML(err.message)}</div>`;
  }
}

function loadHistory() {
  return loadFeed($("#history-feed"), 25, "history");
}

// Desplegar / plegar la cronología de goles (delegado, sirve para ambos feeds)
document.addEventListener("click", async (e) => {
  const btn = e.target.closest("[data-toggle-goals]");
  if (!btn) return;
  const card = btn.closest(".match-card");
  const box = $(".mc-goals", card);
  const label = $("span", btn);
  const open = btn.getAttribute("aria-expanded") === "true";

  if (open) {
    btn.setAttribute("aria-expanded", "false");
    label.textContent = "Ver cronología de goles";
    box.hidden = true;
    return;
  }

  btn.setAttribute("aria-expanded", "true");
  label.textContent = "Ocultar cronología";
  box.hidden = false;

  const matchId = btn.dataset.toggleGoals;
  if (!state.goalsCache.has(matchId)) {
    box.innerHTML = `<div class="skeleton-row" style="height:40px"></div>`;
    try {
      state.goalsCache.set(matchId, await fetchMatchGoals(matchId));
    } catch (err) {
      box.innerHTML = `<p class="muted">${escapeHTML(err.message)}</p>`;
      return;
    }
  }
  renderGoalTimeline(box, state.goalsCache.get(matchId), state.feedProfiles);
});

/* =========================================================
   TORNEOS · Lista
   ========================================================= */
async function loadTournaments() {
  const container = $("#tournament-list");
  const req = nextRequest("tournaments");
  if (!container.children.length) container.innerHTML = skeleton(3);
  try {
    const list = await fetchTournaments();
    if (!isLatest("tournaments", req)) return;
    renderTournamentList(container, list, { meId: state.user?.id });
  } catch (err) {
    if (isLatest("tournaments", req)) container.innerHTML = `<div class="empty-state">${escapeHTML(err.message)}</div>`;
  }
}

document.addEventListener("click", (e) => {
  const card = e.target.closest("[data-open-tournament]");
  if (card) openTournament(card.dataset.openTournament);
});

/* =========================================================
   TORNEOS · Detalle
   ========================================================= */
async function openTournament(id, { toast = null } = {}) {
  const changed = state.tournament.currentId !== id;
  state.tournament.currentId = id;
  if (changed) {
    state.tournament.details = null;
    state.tournament.tab = "standings";
    $("#td-title").textContent = "Cargando…";
    $("#td-meta").innerHTML = "";
    $("#td-progress").innerHTML = "";
    $("#td-standings").innerHTML = skeleton(4);
    $("#td-fixtures").innerHTML = "";
    renderChampionBanner($("#td-champion"), { competition: { status: "active" } });
  }
  showView("tournamentDetail");
  applyTournamentTab(state.tournament.tab);
  if (toast) showTournamentToast(toast);
  else $("#tournament-toast").classList.add("hidden");
  await refreshTournament();
}

async function refreshTournament() {
  const id = state.tournament.currentId;
  if (!id) return;
  const req = nextRequest("tournament-detail");
  try {
    const details = await fetchTournamentDetails(id);
    if (!isLatest("tournament-detail", req)) return;
    state.tournament.details = details;
    renderTournamentDetail(details);
  } catch (err) {
    if (!isLatest("tournament-detail", req)) return;
    $("#td-title").textContent = "Torneo";
    $("#td-standings").innerHTML = `<div class="empty-state">${escapeHTML(err.message)}</div>`;
  }
}

/** Monster DYP: los dos primeros empatados en puntos, diferencia y goles (o null). */
function dypTopTie(details) {
  const table = calculateDypTable(details.matches, details.entries);
  const [a, b] = table;
  return a && b && a.played && a.pts === b.pts && a.gd === b.gd && a.gf === b.gf ? [a, b] : null;
}

function renderTournamentDetail(details) {
  const { competition: c, matches } = details;
  const meId = state.user?.id;
  const done = matches.filter((m) => m.status === "finished").length;
  const pct = matches.length ? Math.round((done / matches.length) * 100) : 0;
  const isLeague = c.format === FORMATS.LEAGUE;
  const isDyp = c.format === FORMATS.DYP;
  const isSeason = c.kind === "season";

  $("#td-title").textContent = c.name;
  $("#td-meta").innerHTML = `
    ${isSeason ? `<span class="chip chip-season">★ Liga Oficial</span>` : `<span class="chip chip-mode">${FORMAT_LABELS[c.format] || c.format}</span>`}
    <span class="chip chip-cold">${MODALITY_LABELS[c.modality] || c.modality}</span>
    <span class="chip chip-cold">A ${c.max_goals} goles</span>
    <span class="chip ${c.status === "finished" ? "chip-gold" : "chip-win"}">${c.status === "finished" ? "Finalizado" : "En juego"}</span>
    <span class="chip chip-cold">${details.entries.length} ${c.modality === MODALITY.DOUBLES && !isDyp ? "parejas" : "jugadores"}</span>`;

  // Monster DYP · rotación completa: el calendario cubre todas las parejas posibles.
  // (dypTopTie: empate total en el 1.º → desempate directo)
  // Candado: no se puede cerrar con partidos pendientes; con empate en el 1.º, desempate directo.
  const canOrganize = isDyp && c.status === "active" && (c.created_by === meId || isAdmin(state.profile));
  $("#td-dyp-controls").classList.toggle("hidden", !canOrganize);
  if (canOrganize) {
    const open = matches.filter((m) => ["scheduled", "pending", "waiting", "in_progress"].includes(m.status)).length;
    const tie = !open && matches.length ? dypTopTie(details) : null;
    const roundBtn = $("#btn-dyp-round");
    const finishBtn = $('[data-action="dyp-finish"]');
    roundBtn.classList.toggle("hidden", matches.length > 0 && !tie);
    roundBtn.textContent = matches.length ? "⚔ Jugar desempate directo" : "🎲 Generar rotación completa";
    roundBtn.dataset.mode = matches.length ? "tiebreak" : "rotation";
    roundBtn.disabled = false;
    finishBtn.disabled = open > 0 || Boolean(tie) || !matches.length;
    $("#td-dyp-hint").textContent = !matches.length
      ? `Rotación completa: cada pareja posible de los ${details.entries.length} inscritos juega junta al menos una vez (${Math.ceil((details.entries.length * (details.entries.length - 1)) / 4)}+ partidos).`
      : open > 0
        ? `🔒 ${open === 1 ? "Queda 1 partido" : `Quedan ${open} partidos`} de la rotación. El torneo no se puede cerrar hasta jugarlos y confirmarlos todos.`
        : tie
          ? `Empate en el primer lugar entre ${tie.map((r) => shortName(r.player)).join(" y ")}: se define con un desempate directo.`
          : "Rotación completa jugada. El campeón se corona al confirmar el último partido.";
  }

  $("#td-progress").innerHTML = `
    <span class="tc-progress${c.status === "finished" ? " is-finished" : ""}" aria-label="${done} de ${matches.length} partidos jugados">
      <span class="tc-bar"><span style="width:${pct}%"></span></span>
      <span class="tc-count">${done}/${matches.length} partidos</span>
    </span>`;

  renderChampionBanner($("#td-champion"), details);

  $("#td-tab-standings").textContent = isLeague || isDyp ? "Tabla de Posiciones" : "Cuadro de Llaves";
  $("#td-tab-fixtures").textContent = isLeague ? "Jornadas" : isDyp ? "Rondas" : "Partidos / Fixture";
  requestAnimationFrame(syncAllIndicators);

  if (isDyp) {
    // Clasificación individual (cada ronda cambia de pareja)
    const table = calculateDypTable(matches, details.entries);
    renderLeagueTable($("#td-standings"), table, { meId, finished: c.status === "finished" });
    if (!matches.length) {
      $("#td-standings").insertAdjacentHTML("afterbegin", `<p class="nm-empty">Aún no hay rondas. ${canOrganize ? "Pulsa «Sortear Ronda» para pasar lista y formar las parejas." : "El organizador sorteará la primera ronda."}</p>`);
    }
  } else if (isLeague) {
    const table = calculateLeagueTable(matches, details.entries, c.modality);
    renderLeagueTable($("#td-standings"), table, { meId, finished: c.status === "finished" });
  } else {
    renderBracket($("#td-standings"), details, { meId });
  }

  // Filtro "Solo mis partidos": útil en la Liga Semestral (cientos de partidos)
  const amIn = details.entries.some((e) => e.player_ids?.includes(meId));
  const showFilter = amIn && (isSeason || matches.length > 20);
  $("#td-only-mine-wrap").classList.toggle("hidden", !showFilter);
  if (state.tournament.onlyMineFor !== c.id) {
    state.tournament.onlyMineFor = c.id;
    $("#td-only-mine").checked = showFilter && isSeason; // por defecto activo en la temporada oficial
  }
  renderFixtures($("#td-fixtures"), details, { meId, onlyMine: showFilter && $("#td-only-mine").checked });
}

$("#td-only-mine").addEventListener("change", () => {
  const details = state.tournament.details;
  if (details) renderFixtures($("#td-fixtures"), details, { meId: state.user?.id, onlyMine: $("#td-only-mine").checked });
});

function applyTournamentTab(tab) {
  state.tournament.tab = tab;
  pressInGroup($$("[data-td-tab]"), (b) => b.dataset.tdTab === tab);
  $("#td-standings").classList.toggle("hidden", tab !== "standings");
  $("#td-fixtures").classList.toggle("hidden", tab !== "fixtures");
}

$$("[data-td-tab]").forEach((b) => b.addEventListener("click", () => applyTournamentTab(b.dataset.tdTab)));

function showTournamentToast(text) {
  const toast = $("#tournament-toast");
  toast.textContent = text;
  toast.classList.remove("hidden");
  clearTimeout(showTournamentToast._t);
  showTournamentToast._t = setTimeout(() => toast.classList.add("hidden"), 7000);
}

async function backToTournaments() {
  showView("dashboard");
  await refreshProfile();
  showPanel("view-tournaments");
}

/* ---------- "Jugar" un partido del torneo → marcador ---------- */
document.addEventListener("click", async (e) => {
  const btn = e.target.closest("[data-play-match]");
  if (!btn) return;
  e.stopPropagation();
  btn.disabled = true;
  try {
    // Desde el dashboard el botón indica también el torneo
    await playTournamentMatch(btn.dataset.competition || state.tournament.currentId, btn.dataset.playMatch);
  } finally {
    btn.disabled = false;
  }
});

/** Carga el torneo con datos frescos (ELO actual, estado real) y abre el marcador del partido. */
async function playTournamentMatch(competitionId, matchId) {
  if (!competitionId || !matchId) return;
  if (state.tournament.currentId !== competitionId) {
    state.tournament.currentId = competitionId;
    state.tournament.details = null;
  }
  await refreshTournament();
  const details = state.tournament.details;
  const m = details?.matches.find((x) => x.id === matchId);
  if (!details || !m) return;

  if (m.status !== "scheduled" || !m.a || !m.b) {
    showTournamentToast("Ese partido ya no está disponible.");
    return;
  }
  if (details.competition.status !== "active") {
    showTournamentToast("El torneo ya terminó.");
    return;
  }

  const c = details.competition;
  const label = c.format === FORMATS.LEAGUE ? `Jornada ${m.round}`
    : c.format === FORMATS.DYP ? `Ronda ${m.round} · DYP`
    : roundLabel(m.round, details.totalRounds);
  startMatch({
    modality: c.modality,
    maxGoals: c.max_goals,
    teamA: m.a.players,
    teamB: m.b.players,
    competition: {
      id: c.id,
      matchId: m.id,
      name: c.name,
      label,
      entryA: entryName(m.a),
      entryB: entryName(m.b),
    },
  });
}

/* =========================================================
   TORNEOS · Crear (modal) + Participantes (modal)
   ========================================================= */
const tmForm = $("#form-tournament");

const FORMAT_HINTS = {
  league: "Todos contra todos por jornadas, sin tope de participantes (mínimo 3). Victoria = 3 pts.",
  knockout: "Cuadro de llaves con 4, 8 o 16 participantes. El ganador avanza automáticamente.",
  dyp: "Draw Your Partner: inscripción individual y rotación completa (todos con todos). Mínimo 4.",
  rotation: "Rotación por Gol (1v1 o 2v2): elige en orden quién entra a la mesa (mínimo 3). Quien anota sale al final de la fila; gana el primero en llegar a la meta.",
};

async function openCreateTournament() {
  const cr = state.create;
  cr.selected = [];
  tmForm.reset();
  $("#tm-message").classList.add("hidden");
  openModal("#tournament-modal");
  applyCreateFormat(cr.format);
  applyCreateModality(cr.modality);
  applyCreateGoals(cr.goals);
  updateCreateSummary();
  requestAnimationFrame(syncAllIndicators);
  $("#tm-name").focus();

  try {
    cr.players = await getPlayers();
  } catch (err) {
    setCreateMessage(err.message);
  }
}

function setCreateMessage(text) {
  const el = $("#tm-message");
  el.textContent = text || "";
  el.classList.toggle("hidden", !text);
}

function applyCreateFormat(format) {
  state.create.format = format;
  pressInGroup($$("[data-tm-format]"), (b) => b.dataset.tmFormat === format);
  $("#tm-format-hint").textContent = FORMAT_HINTS[format];
  // Monster DYP: siempre Doubles con parejas sorteadas → no se elige modalidad (Rotación sí: 1v1 o 2v2)
  $("#tm-modality-block").classList.toggle("hidden", format === FORMATS.DYP);
  updateCreateSummary();
}

function applyCreateModality(modality) {
  state.create.modality = modality;
  pressInGroup($$("[data-tm-modality]"), (b) => b.dataset.tmModality === modality);
  updateCreateSummary();
}

function applyCreateGoals(goals) {
  state.create.goals = goals;
  pressInGroup($$("[data-tm-goals]"), (b) => Number(b.dataset.tmGoals) === goals);
}

$$("[data-tm-format]").forEach((b) => b.addEventListener("click", () => applyCreateFormat(b.dataset.tmFormat)));
$$("[data-tm-modality]").forEach((b) => b.addEventListener("click", () => applyCreateModality(b.dataset.tmModality)));
$$("[data-tm-goals]").forEach((b) => b.addEventListener("click", () => applyCreateGoals(Number(b.dataset.tmGoals))));
$("#tm-name").addEventListener("input", () => updateCreateSummary());

function selectedPlayers() {
  const byId = Object.fromEntries(state.create.players.map((p) => [p.id, p]));
  return state.create.selected.map((id) => byId[id]).filter(Boolean);
}

/** Recalcula equipos, validación, resumen y el botón de crear. */
function updateCreateSummary() {
  const cr = state.create;
  const players = selectedPlayers();

  // ---------- Rotación por Gol: fila ordenada de jugadores o duplas ----------
  if (cr.format === FORMATS.ROTATION) {
    const teams = buildTeams(players, cr.modality);
    const doubles = cr.modality === MODALITY.DOUBLES;
    $("#tm-open-picker").classList.toggle("has-players", players.length > 0);
    $("#tm-participants-figs").innerHTML = players.slice(0, 8).map((p) => renderAvatarBadge(p, 32)).join("");
    $("#tm-participants-text").textContent = players.length
      ? `${doubles ? `${teams.length} dupla${teams.length === 1 ? "" : "s"}` : `${players.length} jugador${players.length === 1 ? "" : "es"}`} · en orden de entrada`
      : "Elegir en orden de entrada";
    const preview = $("#tm-teams-preview");
    preview.innerHTML = teams.map((t, i) => `<span class="team-chip">${t.map((p) => renderAvatarBadge(p, 24)).join("")} ${i + 1}. ${escapeHTML(t.map(shortName).join(" & "))}</span>`).join("");
    preview.classList.toggle("hidden", !teams.length);
    const problem = players.length ? validateParticipants(cr.format, cr.modality, teams, players.length) : null;
    const summary = $("#tm-summary");
    if (teams.length >= 2 && !problem) {
      summary.innerHTML = `
        <p class="kicker">Rotación por Gol</p>
        <div class="elo-row"><span>Abren la mesa</span><strong>${escapeHTML(teams[0].map(shortName).join(" & "))} vs ${escapeHTML(teams[1].map(shortName).join(" & "))}</strong></div>
        <div class="elo-row"><span>Siguiente en entrar</span><strong>${escapeHTML((teams[2] || []).map(shortName).join(" & ") || "—")}</strong></div>
        <div class="elo-row muted"><span>Meta: ${cr.goals} goles acumulados · modo casual (no mueve ELO)</span></div>`;
      summary.classList.remove("hidden");
    } else summary.classList.add("hidden");
    setCreateMessage(players.length ? problem : "");
    $("#btn-submit-tournament").textContent = "🎲 Volado · Iniciar Rotación";
    $("#btn-submit-tournament").disabled = !players.length || Boolean(problem);
    return;
  }
  $("#btn-submit-tournament").textContent = "Crear torneo";

  // ---------- Monster DYP: inscripción individual ----------
  if (cr.format === FORMATS.DYP) {
    $("#tm-open-picker").classList.toggle("has-players", players.length > 0);
    $("#tm-participants-figs").innerHTML = players.slice(0, 8).map((p) => renderAvatarBadge(p, 32)).join("");
    $("#tm-participants-text").textContent = players.length ? `${players.length} jugador${players.length === 1 ? "" : "es"} inscritos` : "Elegir jugadores";
    $("#tm-teams-preview").classList.add("hidden");
    const okCount = players.length >= DYP_TOURNAMENT_MIN;
    const summary = $("#tm-summary");
    if (players.length && okCount) {
      summary.innerHTML = `
        <p class="kicker">Monster DYP</p>
        <div class="elo-row"><span>Inscritos</span><strong>${players.length}</strong></div>
        <div class="elo-row"><span>Partidos por ronda</span><strong>${Math.floor(players.length / 4)}</strong></div>
        <div class="elo-row muted"><span>Cada ronda: pase de lista y parejas al azar. Clasificación individual; suma a ELO Doubles.</span></div>`;
      summary.classList.remove("hidden");
    } else {
      summary.classList.add("hidden");
    }
    setCreateMessage(players.length && !okCount ? `Un Monster DYP necesita al menos ${DYP_TOURNAMENT_MIN} jugadores.` : "");
    $("#btn-submit-tournament").disabled = $("#tm-name").value.trim().length < 3 || !okCount;
    return;
  }

  const teams = buildTeams(players, cr.modality);
  const doubles = cr.modality === MODALITY.DOUBLES;

  // Botón resumen
  const summaryBtn = $("#tm-open-picker");
  summaryBtn.classList.toggle("has-players", players.length > 0);
  $("#tm-participants-figs").innerHTML = players.slice(0, 8).map((p) => renderAvatarBadge(p, 32)).join("");
  $("#tm-participants-text").textContent = players.length
    ? `${players.length} jugador${players.length === 1 ? "" : "es"}${doubles ? ` · ${teams.length} pareja${teams.length === 1 ? "" : "s"}` : ""}`
    : "Elegir jugadores";

  // Parejas (2v2)
  const preview = $("#tm-teams-preview");
  if (doubles && players.length) {
    const loose = players.length % 2 === 1 ? players[players.length - 1] : null;
    preview.innerHTML = teams.map((t, i) => `
      <span class="team-chip">${t.map((p) => renderAvatarBadge(p, 24)).join("")} ${i + 1}. ${escapeHTML(t.map(shortName).join(" & "))}</span>`).join("") +
      (loose ? `<span class="team-chip is-incomplete">${renderAvatarBadge(loose, 24)} ${escapeHTML(shortName(loose))} · sin pareja</span>` : "");
    preview.classList.remove("hidden");
  } else {
    preview.classList.add("hidden");
    preview.innerHTML = "";
  }

  // Validación y resumen del calendario
  const problem = players.length ? validateParticipants(cr.format, cr.modality, teams, players.length) : null;
  const nameOk = $("#tm-name").value.trim().length >= 3;
  const summary = $("#tm-summary");

  if (players.length && !problem) {
    const n = teams.length;
    if (cr.format === FORMATS.LEAGUE) {
      const rounds = n % 2 === 0 ? n - 1 : n;
      summary.innerHTML = `
        <p class="kicker">Calendario</p>
        <div class="elo-row"><span>Partidos</span><strong>${(n * (n - 1)) / 2}</strong></div>
        <div class="elo-row"><span>Jornadas</span><strong>${rounds}</strong></div>
        ${n % 2 === 1 ? `<div class="elo-row muted"><span>Con número impar, cada jornada descansa uno.</span></div>` : ""}`;
    } else {
      const rounds = Math.log2(n);
      summary.innerHTML = `
        <p class="kicker">Cuadro</p>
        <div class="elo-row"><span>Rondas</span><strong>${Array.from({ length: rounds }, (_, i) => roundLabel(i + 1, rounds)).join(" → ")}</strong></div>
        <div class="elo-row"><span>Partidos</span><strong>${n - 1}</strong></div>
        <div class="elo-row muted"><span>Cabezas de serie por ELO: el 1.º y el 2.º solo pueden cruzarse en la final.</span></div>`;
    }
    summary.classList.remove("hidden");
  } else {
    summary.classList.add("hidden");
  }

  setCreateMessage(players.length ? problem : "");
  $("#btn-submit-tournament").disabled = !nameOk || !players.length || Boolean(problem);
}

/* ---------- Picker de participantes ---------- */
function openParticipantsPicker() {
  $("#pm-search").value = "";
  renderParticipantsList();
  openModal("#participants-modal");
}

function renderParticipantsList() {
  const cr = state.create;
  const q = $("#pm-search").value.trim().toLowerCase();
  const field = eloField(cr.modality);
  const list = cr.players.filter((p) =>
    !q || [p.full_name, p.nickname, p.username].some((v) => String(v || "").toLowerCase().includes(q))
  );

  $("#pm-count").textContent = `${cr.selected.length} elegido${cr.selected.length === 1 ? "" : "s"}`;
  $("#pm-list").innerHTML = list.length
    ? list.map((p) => {
        const order = cr.selected.indexOf(p.id);
        const on = order !== -1;
        return `
          <button class="pm-item" type="button" data-pick="${p.id}" aria-pressed="${on}">
            ${renderAvatarBadge(p, 42)}
            <span class="pm-name">${escapeHTML(p.full_name)}<small>${p.nickname ? `“${escapeHTML(p.nickname)}” · ` : ""}ELO ${fmt(p[field])}</small></span>
            <span class="pm-order">${on ? order + 1 : ""}</span>
          </button>`;
      }).join("")
    : `<div class="empty-state">Ningún jugador coincide.</div>`;
}

$("#pm-list").addEventListener("click", (e) => {
  const item = e.target.closest("[data-pick]");
  if (!item) return;
  const id = item.dataset.pick;
  const sel = state.create.selected;
  const i = sel.indexOf(id);
  if (i === -1) sel.push(id);
  else sel.splice(i, 1);
  vibrate(8);
  renderParticipantsList();
  updateCreateSummary();
});

$("#pm-search").addEventListener("input", renderParticipantsList);
$("#tm-open-picker").addEventListener("click", openParticipantsPicker);
$("#btn-create-tournament").addEventListener("click", openCreateTournament);

function shuffle(list) {
  const a = list.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

tmForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const cr = state.create;
  const players = selectedPlayers();
  const teams = buildTeams(players, cr.modality);
  const btn = $("#btn-submit-tournament");

  // Rotación por Gol: no crea calendario; volado entre los dos primeros y a la mesa
  if (cr.format === FORMATS.ROTATION) {
    let rot;
    try {
      rot = createRotation({ entries: teams.map((players) => ({ players })), target: cr.goals, mode: cr.modality });
    } catch (err) { setCreateMessage(err.message); return; }
    closeModal("#tournament-modal");
    closeModal("#participants-modal");
    openCoinToss({
      teamA: rot.entries[0].players,
      teamB: rot.entries[1].players,
      onDone: (toss) => {
        rot.toss = toss;
        state.rotation = { current: rot, history: [] };
        saveRotation(state.user?.id, state.rotation);
        openRotationView();
      },
    });
    return;
  }

  btn.disabled = true;
  btn.textContent = "Creando…";
  setCreateMessage("");
  try {
    const id = cr.format === FORMATS.DYP
      ? await createDypTournament({ name: $("#tm-name").value, goalLimit: cr.goals, players }).then(async (compId) => {
          // Rotación completa desde el inicio (si falla, el organizador la genera desde el torneo)
          try { await createDypRotation(compId, buildFullRotation(players.map((p) => p.id))); } catch { /* se reintenta en el detalle */ }
          return compId;
        })
      : await createTournament({
          name: $("#tm-name").value,
          format: cr.format,
          modality: cr.modality,
          goalLimit: cr.goals,
          participants: teams,
        });
    closeModal("#tournament-modal");
    closeModal("#participants-modal");
    vibrate([20, 40, 20]);
    $("#tournament-list").innerHTML = "";
    await openTournament(id, { toast: "¡Torneo creado! Pulsa «Jugar» en cualquier partido pendiente." });
  } catch (err) {
    setCreateMessage(err.message);
  } finally {
    btn.textContent = "Crear torneo";
    updateCreateSummary();
  }
});

/* =========================================================
   ADMINISTRACIÓN (solo role = 'admin')
   ========================================================= */
const adminState = { goals: 5, busy: false };

function adminMessage(text, type = "ok") {
  const toast = $("#admin-toast");
  const error = $("#admin-error");
  toast.classList.add("hidden");
  error.classList.add("hidden");
  if (!text) return;
  const el = type === "ok" ? toast : error;
  el.textContent = text;
  el.classList.remove("hidden");
  if (type === "ok") {
    clearTimeout(adminMessage._t);
    adminMessage._t = setTimeout(() => toast.classList.add("hidden"), 8000);
  }
}

async function loadAdmin() {
  if (!isAdmin(state.profile)) {
    showPanel("panel-play");
    return;
  }
  const req = nextRequest("admin");
  const season = $("#admin-season");
  const list = $("#admin-matches");
  if (!season.children.length) season.innerHTML = skeleton(2);
  if (!list.children.length) list.innerHTML = skeleton(3);
  try {
    const overview = await fetchAdminOverview();
    if (!isLatest("admin", req)) return;
    renderAdminSeason(season, overview);
    renderModerationList(list, overview.recent);
    adminState.goals = 5;
    requestAnimationFrame(syncAllIndicators);
  } catch (err) {
    if (!isLatest("admin", req)) return;
    season.innerHTML = `<div class="empty-state">${escapeHTML(err.message)}</div>`;
    list.innerHTML = "";
  }
  loadAwardAdmin();
  loadGmAdmin();
  loadPasswordAdmin();
}

async function loadPasswordAdmin({ keepResult = false } = {}) {
  const box = $("#admin-passwords");
  const req = nextRequest("admin-pw");
  const result = keepResult ? $("#adm-pw-result")?.outerHTML : "";
  if (!box.children.length) box.innerHTML = skeleton(2);
  try {
    const data = await fetchPasswordRequests();
    if (!isLatest("admin-pw", req)) return;
    renderPasswordAdmin(box, data);
    if (result) $("#adm-pw-result").outerHTML = result;
  } catch (err) {
    if (isLatest("admin-pw", req)) box.innerHTML = `<div class="empty-state">${escapeHTML(err.message)}</div>`;
  }
}

/* =========================================================
   CONTRASEÑAS · cambio, clave temporal y enlace de recuperación
   ========================================================= */
let passwordModalForced = false;

function setAlert(el, text, type = "error") {
  el.textContent = text || "";
  el.className = `alert alert--${type}${text ? "" : " hidden"}`;
}

/**
 * @param {"change"|"temporary"|"recovery"} mode
 *  temporary/recovery: no se puede cerrar hasta guardar una contraseña nueva
 */
function openPasswordModal(mode = "change") {
  passwordModalForced = mode !== "change";
  $("#pw-title").textContent = mode === "change" ? "Cambiar contraseña" : "Crea tu nueva contraseña";
  $("#pw-sub").textContent = mode === "temporary"
    ? "Entraste con una contraseña temporal del administrador. Crea una propia para seguir (mínimo 6 caracteres)."
    : mode === "recovery"
      ? "Abriste un enlace de recuperación. Escribe tu nueva contraseña (mínimo 6 caracteres)."
      : "Mínimo 6 caracteres.";
  $("#btn-pw-close").classList.toggle("hidden", passwordModalForced);
  $("#pw-new").value = "";
  $("#pw-confirm").value = "";
  setAlert($("#pw-message"), "");
  $("#btn-pw-save").disabled = false;
  openModal("#password-modal");
  $("#pw-new").focus();
}

$("#form-password").addEventListener("submit", async (e) => {
  e.preventDefault();
  const btn = $("#btn-pw-save");
  btn.disabled = true;
  btn.textContent = "Guardando…";
  try {
    await changePassword($("#pw-new").value, $("#pw-confirm").value);
    passwordModalForced = false;
    if (state.profile) state.profile = { ...state.profile, must_change_password: false };
    closeModal("#password-modal");
    showToast("Contraseña actualizada.");
  } catch (err) {
    setAlert($("#pw-message"), err.message);
  } finally {
    btn.disabled = false;
    btn.textContent = "Guardar contraseña";
  }
});

$("#form-forgot").addEventListener("submit", async (e) => {
  e.preventDefault();
  const btn = $("#btn-forgot-send");
  btn.disabled = true;
  try {
    await requestPasswordReset($("#forgot-username").value);
    setAlert($("#forgot-message"), "Solicitud enviada. Pídele al administrador tu contraseña temporal.", "ok");
  } catch (err) {
    setAlert($("#forgot-message"), err.message);
    btn.disabled = false;
  }
});

/** Tras entrar: si el admin asignó una clave temporal, se exige cambiarla. */
function enforcePasswordChange() {
  if (state.profile?.must_change_password && $("#password-modal").classList.contains("hidden")) openPasswordModal("temporary");
}

async function loadGmAdmin() {
  const box = $("#admin-gm");
  const req = nextRequest("admin-gm");
  if (!box.children.length) box.innerHTML = skeleton(2);
  try {
    const data = await fetchGmAdmin();
    if (isLatest("admin-gm", req)) renderGmModeration(box, data);
  } catch (err) {
    if (!isLatest("admin-gm", req)) return;
    if (/update_v5/.test(err.message)) renderGmModeration(box, null);
    else box.innerHTML = `<div class="empty-state">${escapeHTML(err.message)}</div>`;
  }
}

async function loadAwardAdmin() {
  const box = $("#admin-awards");
  const req = nextRequest("admin-awards");
  if (!box.children.length) box.innerHTML = skeleton(2);
  try {
    const award = await fetchAwardAdmin();
    if (isLatest("admin-awards", req)) renderAwardAdmin(box, award);
  } catch (err) {
    if (isLatest("admin-awards", req)) box.innerHTML = `<div class="empty-state">${escapeHTML(err.message)}</div>`;
  }
}

/** Tras cambiar datos: se invalidan las vistas en caché y se recarga el panel. */
function afterAdminChange() {
  ["#leaderboard", "#specialists", "#history-feed", "#play-recent", "#tournament-list"].forEach((s) => ($(s).innerHTML = ""));
  state.goalsCache.clear();
  refreshProfile();
  loadAdmin();
}

async function runAdminAction(btn, fn) {
  if (adminState.busy) return;
  adminState.busy = true;
  const label = btn.textContent;
  btn.disabled = true;
  btn.textContent = "Procesando…";
  adminMessage("");
  try {
    await fn();
  } catch (err) {
    adminMessage(err.message, "error");
  } finally {
    adminState.busy = false;
    if (btn.isConnected) {
      btn.disabled = false;
      btn.textContent = label;
    }
  }
}

document.addEventListener("click", (e) => {
  const goalBtn = e.target.closest("[data-adm-goals]");
  if (goalBtn) {
    adminState.goals = Number(goalBtn.dataset.admGoals);
    pressInGroup($$("[data-adm-goals]"), (b) => b === goalBtn);
    return;
  }

  // Dupla nominada: Integrante 2 registrado o invitado
  const modeBtn = e.target.closest("[data-aw-mode]");
  if (modeBtn) {
    const form = modeBtn.closest("[data-aw-form]");
    form.dataset.mode = modeBtn.dataset.awMode;
    pressInGroup($$("[data-aw-mode]", form), (b) => b === modeBtn);
    return;
  }
  if (e.target.closest("[data-trophy-hall]") && isAdmin(state.profile)) { openTrophyHall(); return; }

  const btn = e.target.closest("[data-admin-action]");
  if (!btn || !isAdmin(state.profile)) return;
  const action = btn.dataset.adminAction;

  if (action === "start-season") {
    const name = $("#adm-season-name")?.value || "";
    if (!confirm(`¿Iniciar «${name.trim()}» con TODOS los alumnos registrados?\nSe generará el calendario completo de Singles (1v1).`)) return;
    runAdminAction(btn, async () => {
      const res = await startSemesterLeague({ name, goalLimit: adminState.goals });
      adminMessage(`Liga Semestral iniciada: ${res.players} alumnos · ${res.matches} partidos en ${res.rounds} jornadas.`);
      afterAdminChange();
    });
  }

  if (action === "finish-season") {
    if (!confirm("¿Finalizar la temporada?\nSe coronará al líder actual y los partidos no disputados quedarán archivados como «No disputado».")) return;
    runAdminAction(btn, async () => {
      const res = await finishSeason(btn.dataset.id);
      adminMessage(`Temporada finalizada y archivada. Partidos no disputados: ${res?.cancelled_matches ?? 0}.`);
      afterAdminChange();
    });
  }

  if (action === "pw-temp" || action === "pw-temp-any") {
    const userId = action === "pw-temp" ? btn.dataset.id : $("#adm-pw-user")?.value;
    if (!userId) { adminMessage("Elige un jugador.", "error"); return; }
    const name = btn.dataset.name || $("#adm-pw-user")?.selectedOptions[0]?.textContent || "el jugador";
    const temp = generateTempPassword();
    if (!confirm(`¿Asignar una contraseña temporal a ${name}?\nSu contraseña actual dejará de funcionar.`)) return;
    runAdminAction(btn, async () => {
      await adminSetTempPassword(userId, temp);
      const out = $("#adm-pw-result");
      out.innerHTML = `Clave temporal de <b>${escapeHTML(name)}</b>: <code class="temp-pass">${temp}</code><br><small>Díctasela en persona. Al entrar tendrá que crear una nueva. No se vuelve a mostrar.</small>`;
      out.classList.remove("hidden");
      loadPasswordAdmin({ keepResult: true });
    });
    return;
  }
  if (action === "pw-dismiss") {
    runAdminAction(btn, async () => { await adminDismissPasswordRequest(btn.dataset.id); loadPasswordAdmin(); });
    return;
  }

  if (action.startsWith("gm-")) {
    const verb = action.slice(3); // approve | reject | remove | add
    const userId = verb === "add" ? $("#adm-gm-user")?.value : btn.dataset.id;
    if (!userId) { adminMessage("Elige un jugador para agregar a Grand Masters.", "error"); return; }
    if (verb === "remove" && !confirm(`¿Remover a ${btn.dataset.name || "este jugador"} de Grand Masters?\nPierde su ELO GM, sus Fichas Moradas y sus boosts.`)) return;
    runAdminAction(btn, async () => {
      await adminManageGm(userId, verb);
      adminMessage({ approve: "Solicitud aprobada: arranca con 0 ELO GM.", add: "Jugador agregado al circuito con 0 ELO GM.",
        reject: "Solicitud rechazada.", remove: "Jugador removido de Grand Masters." }[verb]);
      loadGmAdmin();
    });
    return;
  }

  if (action === "rollback") {
    if (!confirm("¿Anular este partido?\nSe borrará el resultado y se revertirá el ELO de sus jugadores.")) return;
    runAdminAction(btn, async () => {
      const res = await rollbackMatch(btn.dataset.id);
      adminMessage(res?.deleted
        ? `Partido anulado. ELO revertido a ${res.players_reverted} jugador(es).`
        : `Partido anulado y devuelto a «pendiente» en su torneo. ELO revertido a ${res?.players_reverted ?? 0} jugador(es).`);
      afterAdminChange();
    });
  }

  // ---------- Gala Golden Ball ----------
  if (action.startsWith("aw-")) {
    const id = btn.dataset.id;
    const after = () => { loadAwardAdmin(); refreshGalaStatus(); };
    if (action === "aw-init") {
      const term = $("#aw-term").value;
      const year = $("#aw-year").value;
      runAdminAction(btn, async () => { await initAwardSeason(term, year); adminMessage(`Gala ${term} ${year} en preparación. Agrega a los nominados.`); after(); });
    }
    if (action === "aw-cancel") {
      if (!confirm("¿Descartar esta gala?\nSe borrará la lista de nominados. Todavía no hay votos.")) return;
      runAdminAction(btn, async () => { await cancelAwardSeason(id); adminMessage("Gala descartada."); after(); });
    }
    if (action === "aw-add") {
      const form = btn.closest("[data-aw-form]");
      const category = btn.dataset.category;
      const profileId = $("[data-aw-player]", form).value;
      const guest = form.dataset.mode === "guest";
      const partnerId = category === DUO && !guest ? $("[data-aw-partner]", form).value : "";
      const guestName = category === DUO && guest ? $("[data-aw-guest]", form).value.trim() : "";
      if (!profileId) { adminMessage("Elige un jugador para nominar.", "error"); return; }
      if (category === DUO && !partnerId && !guestName) { adminMessage("Elige un Integrante 2 o escribe el nombre del invitado.", "error"); return; }
      runAdminAction(btn, async () => {
        await addNominee({ seasonId: id, category, profileId, partnerId: partnerId || null, guestName: guestName || null });
        adminMessage("Nominación agregada.");
        loadAwardAdmin();
      });
    }
    if (action === "aw-remove") runAdminAction(btn, async () => { await removeNominee(id); loadAwardAdmin(); });
    if (action === "aw-open") {
      if (!confirm("¿Abrir la votación?\nTodos los jugadores podrán votar y la lista de nominados ya no se podrá cambiar.")) return;
      runAdminAction(btn, async () => { await openAwardVoting(id); adminMessage("¡Votación abierta! El banner ya aparece en toda la app."); after(); });
    }
    if (action === "aw-adjust") runAdminAction(btn, async () => { await adjustNomineePoints(id, Number(btn.dataset.delta)); await loadAwardAdmin(); });
    if (action === "aw-void") {
      if (!confirm(`¿Anular la boleta de ${btn.dataset.name}?\nSus votos dejan de contar y podrá volver a votar.`)) return;
      runAdminAction(btn, async () => { await deleteBallot(id, btn.dataset.voter); adminMessage("Boleta anulada."); loadAwardAdmin(); });
    }
    if (action === "aw-close") {
      if (!confirm("¿Cerrar la gala y proclamar a los ganadores?\nSe congelan los puntos, se entregan los trofeos y no se puede deshacer.")) return;
      runAdminAction(btn, async () => {
        const res = await closeAndTallyAwards(id);
        adminMessage(`Gala ${res?.season_label ?? ""} cerrada: ${res?.winners ?? 0} premios entregados.`);
        after();
        refreshReigning();
        // Entrega real: la ceremonia arranca aquí mismo con los ganadores recién proclamados
        try {
          const data = await fetchGala(state.user?.id);
          const awards = ceremonyAwards(data, id);
          const season = data.closed.find((s) => s.id === id);
          if (awards.length && season && !isLayerOpen()) {
            try { localStorage.setItem(`f247.ceremony.${id}`, "1"); } catch { /* se repetirá sola al abrir la pestaña */ }
            launchAwardCeremony({ awards, label: `Gala ${season.season_label}` });
          }
        } catch { /* sin red: la ceremonia sale al abrir la pestaña Golden Ball */ }
      });
    }
    return;
  }

  if (action === "purge") {
    const text = $("#adm-purge-confirm").value.trim();
    if (text !== PURGE_CONFIRMATION) return;
    if (!confirm("ÚLTIMA CONFIRMACIÓN: se borrarán todos los partidos, torneos y temporadas, y el ELO de todos volverá a 1200. ¿Continuar?")) return;
    runAdminAction(btn, async () => {
      const res = await cleanTestData(text);
      $("#adm-purge-confirm").value = "";
      $("#btn-purge").disabled = true;
      adminMessage(`Base de datos limpia: ${res?.matches_deleted ?? 0} partidos y ${res?.competitions_deleted ?? 0} torneos eliminados. ¡Lista para el lanzamiento!`);
      afterAdminChange();
    });
  }
});

$("#adm-purge-confirm").addEventListener("input", (e) => {
  $("#btn-purge").disabled = e.target.value.trim() !== PURGE_CONFIRMATION;
});

/* =========================================================
   SETUP DE PARTIDO
   ========================================================= */
const setupForm = $("#form-match-setup");
const selects = {
  a1: $("#sel-a1"),
  a2: $("#sel-a2"),
  b1: $("#sel-b1"),
  b2: $("#sel-b2"),
};

function activeSlots() {
  return state.setup.modality === MODALITY.DOUBLES ? ["a1", "a2", "b1", "b2"] : ["a1", "b1"];
}

function playerById(id) {
  return state.setup.players.find((p) => p.id === id) || null;
}

function setSetupMessage(text) {
  const el = $("#setup-message");
  el.textContent = text || "";
  el.classList.toggle("hidden", !text);
}

async function openSetup() {
  showView("setup");
  setSetupMessage("");
  Object.values(selects).forEach((s) => {
    s.innerHTML = `<option value="">Cargando jugadores…</option>`;
    s.disabled = true;
  });

  try {
    state.setup.players = await getPlayers();
  } catch (err) {
    setSetupMessage(err.message);
    return;
  }

  if (state.setup.players.length < 2) {
    setSetupMessage("Se necesitan al menos 2 jugadores registrados para crear un partido.");
  }

  fillSelects();
  // Por comodidad, el usuario actual arranca como Jugador 1 del Equipo A
  if (!selects.a1.value && playerById(state.user?.id)) selects.a1.value = state.user.id;
  // Pase de lista anterior: solo se conservan perfiles que siguen existiendo
  state.setup.dypPresent = new Set([...state.setup.dypPresent].filter((id) => playerById(id)));
  // Quien tiene el celular suele estar en la mesa: arranca marcado (sin rol; se puede desmarcar)
  if (!state.setup.dypPresent.size && playerById(state.user?.id)) state.setup.dypPresent.add(state.user.id);
  applyModality(state.setup.modality);
  applyGoals(state.setup.maxGoals);
  applySeries(state.setup.series);
  // V3: apuesta y reto previo
  $("#wager-block").classList.toggle("hidden", !state.v3);
  if (state.v3) applyWager(state.setup.wager || 0);

  // V5: circuito Grand Masters (solo miembros admitidos)
  applyGmVisibility();
  if (gmApproved(state.gm) && state.v3) {
    try { state.setup.gmIds = await cachedFetchGm("gm.ids", async () => [...(await fetchGmMemberIds())]); }
    catch { state.setup.gmIds = []; }
  }
  const circuit = state.setup.presetCircuit || (state.setup.presetRival ? "normal" : state.setup.circuit || "normal");
  state.setup.presetCircuit = null;
  applyCircuit(gmApproved(state.gm) && state.v3 ? circuit : "normal");

  if (state.setup.presetRival && selects.b1) {
    applyModality(MODALITY.SINGLES);
    selects.b1.value = state.setup.presetRival;
    state.setup.presetRival = null;
    updateSetupState();
  }
}

/* ---------- Circuito: Ranking normal | Grand Masters ---------- */
const isGmSetup = () => state.setup.circuit === "gm";

function applyCircuit(circuit) {
  state.setup.circuit = circuit;
  const gm = circuit === "gm";
  pressInGroup($$("[data-circuit]"), (b) => b.dataset.circuit === circuit);
  $("#circuit-hint").textContent = gm
    ? "Grand Masters: solo Best of 3 / Best of 5 entre miembros. Suma ELO GM y 1 Ficha Morada por serie ganada."
    : "Partido normal: suma a tu ELO Singles / Doubles.";
  // Reglamento GM: sin Single Game ni apuesta; el DYP sí existe (rotación completa, V6).
  // La Rotación por Gol es casual: no aplica en el circuito.
  $('[data-modality="rotation"]')?.classList.toggle("hidden", gm);
  $('[data-series="single"]').classList.toggle("hidden", gm);
  if (gm && state.setup.modality === "rotation") applyModality(MODALITY.SINGLES);
  if (gm && state.setup.series === "single") applySeries("bo3");
  $("#wager-block").classList.toggle("hidden", gm || !state.v3);
  if (gm) applyWager(0);
  document.body.classList.toggle("setup-gm", gm);
  if (state.setup.players.length) fillSelects();
  if (isDypSetup()) renderDypSetup();
  updateSetupState();
  requestAnimationFrame(syncAllIndicators);
}
$$("[data-circuit]").forEach((b) => b.addEventListener("click", () => applyCircuit(b.dataset.circuit)));

/** Jugadores elegibles en el setup (en GM, solo miembros admitidos). */
function setupPool() {
  if (!isGmSetup()) return state.setup.players;
  const ids = new Set(state.setup.gmIds || []);
  return state.setup.players.filter((p) => ids.has(p.id));
}

/** Cooldown anti-farming en vivo (el servidor lo vuelve a validar al crear el reto). */
async function checkGmCooldown(teamA, teamB) {
  const box = $("#gm-cooldown");
  const key = [...teamA, ...teamB].map((p) => p.id).join(",");
  state.setup.cooldownKey = key;
  try {
    const status = await fetchGmPairStatus(teamA.map((p) => p.id), teamB.map((p) => p.id));
    if (state.setup.cooldownKey !== key || !isGmSetup()) return;
    state.setup.cooldownBlocked = !status.allowed;
    const rival = teamB.map((p) => `@${p.username}`).join(" y ");
    renderGmCooldownAlert(box, status, rival);
    if (!status.allowed) $("#btn-start-match").disabled = true;
  } catch {
    // Sin red: no se bloquea en el cliente; el servidor decide al crear el reto
    if (state.setup.cooldownKey === key) { state.setup.cooldownBlocked = false; renderGmCooldownAlert(box, null); }
  }
}

/** Modalidad real para ELO: DYP juega y puntúa como Doubles (2v2). */
const setupModality = () => (state.setup.modality === "dyp" ? MODALITY.DOUBLES
  : state.setup.modality === "rotation" ? (state.setup.rotMode || MODALITY.SINGLES) : state.setup.modality);
const isDypSetup = () => state.setup.modality === "dyp";
const isRotationSetup = () => state.setup.modality === "rotation";

function fillSelects() {
  const field = eloField(setupModality());
  const pool = setupPool();
  const options = pool
    .map((p) => {
      const nick = p.nickname ? ` “${p.nickname}”` : "";
      return `<option value="${p.id}">${escapeHTML(p.full_name)}${escapeHTML(nick)} · ${fmt(p[field])}</option>`;
    })
    .join("");

  Object.values(selects).forEach((s) => {
    const keep = s.value;
    s.innerHTML = `<option value="">Elegir jugador…</option>${options}`;
    s.value = pool.some((p) => p.id === keep) ? keep : "";
    s.disabled = false;
  });
}

const MODALITY_HINTS = {
  "1v1": "Singles (1v1): suma a tu ELO individual.",
  "2v2": "Doubles (2v2): eliges a las cuatro personas. Suma a ELO Doubles.",
  dyp: "DYP (Draw Your Partner): la ruleta sortea el primer partido y luego se juega la rotación completa (todos con todos). Suma a ELO Doubles.",
  rotation: "Rotación por Gol: quien anota sale de la mesa y entra el siguiente. Gana quien llegue primero a la meta. Modo casual (no mueve ELO).",
};

function applyModality(modality) {
  state.setup.modality = modality;
  pressInGroup($$("[data-modality]"), (b) => b.dataset.modality === modality);
  const doubles = modality === MODALITY.DOUBLES;
  const dyp = modality === "dyp";
  const rot = modality === "rotation";
  $$(".slot-doubles").forEach((el) => el.classList.toggle("hidden", !doubles));
  $("#teams-grid").classList.toggle("hidden", dyp || rot);
  $("#dyp-block").classList.toggle("hidden", !dyp);
  $("#rotation-block").classList.toggle("hidden", !rot);
  // La Rotación por Gol no es una serie ni lleva apuesta: solo meta de goles acumulados
  $("#series-block").classList.toggle("hidden", rot);
  $("#goals-block").classList.toggle("hidden", !rot && state.setup.series !== "single");
  $("#wager-block").classList.toggle("hidden", rot || !state.v3 || isGmSetup());
  $("#modality-hint").textContent = MODALITY_HINTS[modality];
  if (!doubles) {
    selects.a2.value = "";
    selects.b2.value = "";
  }
  if (state.setup.players.length) fillSelects(); // actualiza el ELO mostrado (singles/doubles)
  if (dyp) renderDypSetup();
  if (rot) renderRotationSetup();
  updateSetupState();
  requestAnimationFrame(syncAllIndicators);
}

function applyGoals(goals) {
  state.setup.maxGoals = goals;
  pressInGroup($$("[data-goals]"), (b) => Number(b.dataset.goals) === goals);
}

const SERIES_HINTS = {
  single: "Un solo set con Win by 2: empatados cerca de la meta se gana por 2 goles (tope 10; en 9–9, Gol de Oro).",
  bo3: "Gana quien se lleve 2 sets. Sets a 5 directos; solo el Set 3 (1–1) se juega con Win by 2.",
  bo5: "Gana quien se lleve 3 sets. Sets a 5 directos; solo el Set 5 (2–2) se juega con Win by 2.",
};

function applySeries(series) {
  state.setup.series = series;
  pressInGroup($$("[data-series]"), (b) => b.dataset.series === series);
  $("#series-hint").textContent = SERIES_HINTS[series];
  $("#goals-block").classList.toggle("hidden", series !== "single" && !isRotationSetup());
  requestAnimationFrame(syncAllIndicators);
}

/* ---------- DYP en el setup: pase de lista SIN roles (todos entran al pozo como iguales) ---------- */
function renderDypSetup() {
  // En Grand Masters solo entran al pozo los miembros admitidos
  if (isGmSetup()) {
    const ids = new Set(setupPool().map((p) => p.id));
    [...state.setup.dypPresent].forEach((id) => { if (!ids.has(id)) state.setup.dypPresent.delete(id); });
  }
  renderCheckinList($("#dyp-checkin-list"), setupPool(), state.setup.dypPresent, { query: $("#dyp-search").value });
  updateDypPresentSummary();
}

function updateDypPresentSummary() {
  const n = state.setup.dypPresent.size;
  const count = $("#dyp-present-count");
  count.textContent = n;
  count.classList.toggle("is-ready", n >= DYP_MIN_PLAYERS);
  $("#dyp-present-hint").textContent = n >= DYP_MIN_PLAYERS
    ? `${n} en el pozo · la ruleta sortea el 1.er partido y luego rotación completa (${rotationMatchCount(buildFullRotation([...state.setup.dypPresent]))} partidos aprox.)`
    : `Marca a todos los presentes (mínimo ${DYP_MIN_PLAYERS}; faltan ${DYP_MIN_PLAYERS - n})`;
  $("#btn-dyp-clear").classList.toggle("hidden", n === 0);
}

$("#dyp-checkin-list").addEventListener("click", (e) => {
  const chip = e.target.closest("[data-checkin]");
  if (!chip) return;
  const id = chip.dataset.checkin;
  const present = state.setup.dypPresent;
  present.has(id) ? present.delete(id) : present.add(id);
  // Se actualiza solo la casilla tocada: la lista no salta ni pierde el scroll
  const on = present.has(id);
  chip.classList.toggle("is-on", on);
  chip.setAttribute("aria-pressed", String(on));
  $(".ci-tick", chip).textContent = on ? "✓" : "+";
  vibrate(8);
  setSetupMessage("");
  updateDypPresentSummary();
  updateSetupState();
});
$("#dyp-search").addEventListener("input", renderDypSetup);
$("#btn-dyp-clear").addEventListener("click", () => {
  state.setup.dypPresent.clear();
  renderDypSetup();
  updateSetupState();
});

/** Deshabilita en cada selector a los jugadores ya elegidos en otro. */
function syncSelectOptions() {
  const slots = activeSlots();
  const chosen = slots.map((k) => selects[k].value).filter(Boolean);

  slots.forEach((k) => {
    const own = selects[k].value;
    $$("option", selects[k]).forEach((opt) => {
      if (!opt.value) return;
      opt.disabled = opt.value !== own && chosen.includes(opt.value);
    });
  });
}

function readSetupTeams() {
  const doubles = state.setup.modality === MODALITY.DOUBLES;
  const ids = {
    A: doubles ? [selects.a1.value, selects.a2.value] : [selects.a1.value],
    B: doubles ? [selects.b1.value, selects.b2.value] : [selects.b1.value],
  };
  return {
    teamA: ids.A.map(playerById),
    teamB: ids.B.map(playerById),
    ids: [...ids.A, ...ids.B],
  };
}

function validateSetup() {
  const { teamA, teamB, ids } = readSetupTeams();
  if (ids.some((id) => !id) || [...teamA, ...teamB].some((p) => !p))
    return { ok: false, reason: "Completa todos los jugadores." };
  if (new Set(ids).size !== ids.length)
    return { ok: false, reason: "Un jugador no puede estar dos veces en el partido." };
  return { ok: true, teamA, teamB };
}

function updateSetupState() {
  syncSelectOptions();

  // Rotación por Gol: mínimo 3 jugadores o duplas completas
  if (isRotationSetup()) {
    const entries = rotationEntries();
    const pairsOk = state.setup.rotMode !== MODALITY.DOUBLES || state.setup.rotOrder.length % 2 === 0;
    $("#btn-start-match").disabled = entries.length < ROTATION_MIN || !pairsOk;
    $("#btn-start-match").textContent = "🎲 Volado · Iniciar Rotación";
    $("#elo-preview").classList.add("hidden");
    renderGmCooldownAlert($("#gm-cooldown"), null);
    return;
  }
  // DYP: basta con 4+ presentes; el ELO en juego se conoce tras la ruleta
  if (isDypSetup()) {
    const ok = state.setup.dypPresent.size >= DYP_MIN_PLAYERS && (!state.v3 || validateWager());
    $("#btn-start-match").disabled = !ok;
    $("#btn-start-match").textContent = "Ir a la Ruleta DYP";
    $("#elo-preview").classList.add("hidden");
    return;
  }
  const gm = isGmSetup();
  $("#btn-start-match").textContent = gm ? "✦ Desafiar en Grand Masters" : state.v3 ? "⚔ Desafiar" : "Iniciar Marcador";

  const { teamA, teamB, ids } = readSetupTeams();
  const modality = state.setup.modality;
  const fullA = teamA.every(Boolean);
  const fullB = teamB.every(Boolean);
  const avgLabel = modality === MODALITY.DOUBLES ? "promedio " : "";
  $("#team-a-elo").textContent = fullA ? `ELO ${avgLabel}${fmt(Math.round(teamElo(teamA, modality)))}` : "ELO —";
  $("#team-b-elo").textContent = fullB ? `ELO ${avgLabel}${fmt(Math.round(teamElo(teamB, modality)))}` : "ELO —";

  // Figuras de los jugadores elegidos
  $("#team-a-figs").innerHTML = teamA.filter(Boolean).map((p) => renderAvatar(p, 70, { title: "" })).join("");
  $("#team-b-figs").innerHTML = teamB.filter(Boolean).map((p) => renderAvatar(p, 70, { title: "" })).join("");

  // Marca visualmente duplicados (por si el navegador no respeta option[disabled])
  const dupes = ids.filter((id, i) => id && ids.indexOf(id) !== i);
  activeSlots().forEach((k) => selects[k].classList.toggle("is-invalid", dupes.includes(selects[k].value)));

  const result = validateSetup();
  const wagerOk = !state.v3 || validateWager();
  $("#btn-start-match").disabled = !result.ok || !wagerOk;

  const preview = $("#elo-preview");
  if (!result.ok) {
    preview.classList.add("hidden");
    renderGmCooldownAlert($("#gm-cooldown"), null);
    return;
  }
  if (gm) {
    // GM no toca el ELO normal: se muestra el candado anti-farming en su lugar
    preview.classList.add("hidden");
    const key = ids.join(",");
    if (state.setup.cooldownKey === key && state.setup.cooldownBlocked) $("#btn-start-match").disabled = true;
    else checkGmCooldown(result.teamA, result.teamB);
    return;
  }
  renderGmCooldownAlert($("#gm-cooldown"), null);
  const eloA = teamElo(result.teamA, modality);
  const eloB = teamElo(result.teamB, modality);
  const ifA = calculateEloChanges(eloA, eloB, "A");
  const ifB = calculateEloChanges(eloA, eloB, "B");
  preview.innerHTML = `
    <p class="kicker">Puntos en juego (K = 32)</p>
    <div class="elo-row"><span>Si gana <strong>Equipo A</strong></span><strong class="up">${signed(ifA.delta)} c/u</strong></div>
    <div class="elo-row"><span>Si gana <strong>Equipo B</strong></span><strong class="up">${signed(ifB.delta)} c/u</strong></div>
    <div class="elo-row muted"><span>Probabilidad estimada A / B</span><span>${Math.round(ifA.expectedA * 100)}% / ${Math.round(ifA.expectedB * 100)}%</span></div>`;
  preview.classList.remove("hidden");
}

$$("[data-modality]").forEach((b) => b.addEventListener("click", () => applyModality(b.dataset.modality)));
$$("[data-goals]").forEach((b) => b.addEventListener("click", () => applyGoals(Number(b.dataset.goals))));
$$("[data-series]").forEach((b) => b.addEventListener("click", () => applySeries(b.dataset.series)));
Object.values(selects).forEach((s) => s.addEventListener("change", () => {
  setSetupMessage("");
  updateSetupState();
}));

setupForm.addEventListener("submit", (e) => {
  e.preventDefault();
  if (isRotationSetup()) {
    openRotationFromSetup();
    return;
  }
  if (isDypSetup()) {
    openDypRoulette();
    return;
  }
  const result = validateSetup();
  if (!result.ok) {
    setSetupMessage(result.reason);
    return;
  }
  if (isGmSetup() && state.setup.cooldownBlocked) return; // candado anti-farming activo
  launchMatch({
    modality: state.setup.modality,
    maxGoals: state.setup.series === "single" ? state.setup.maxGoals : 5,
    series: state.setup.series,
    teamA: result.teamA,
    teamB: result.teamB,
    isGrandMasters: isGmSetup(),
  });
});

/* ---------- Apuesta directa ---------- */
function wagerProblem(wager, players) {
  if (!wager) return null;
  const short = players.filter((p) => typeof p?.coins === "number" && p.coins < wager);
  return short.length ? `${short.map((p) => `@${p.username}`).join(", ")} no tiene${short.length > 1 ? "n" : ""} ${wager} 🪙 para esta apuesta.` : null;
}

function applyWager(wager) {
  state.setup.wager = wager;
  pressInGroup($$("[data-wager]"), (b) => Number(b.dataset.wager) === wager);
  updateSetupState(); // revalida saldo y habilita/deshabilita "Desafiar"
}

/** Valida en vivo el saldo de los jugadores elegidos (el servidor lo vuelve a comprobar). */
function validateWager() {
  const hint = $("#wager-hint");
  const wager = state.setup.wager;
  const players = isDypSetup()
    ? [...state.setup.dypPresent].map(playerById)
    : readSetupTeams().ids.map(playerById);
  const problem = wagerProblem(wager, players.filter(Boolean));
  hint.classList.toggle("is-error", Boolean(problem));
  hint.textContent = problem || (wager
    ? `Cada jugador pone ${wager} 🪙${isDypSetup() ? " (todos los del pozo deben poder cubrirla)" : ""}. El equipo ganador se lleva el pozo; quien abandone lo pierde.`
    : "Partido sin apuesta: solo ELO, rango y monedas de participación.");
  return !problem;
}

$$("[data-wager]").forEach((b) => b.addEventListener("click", () => applyWager(Number(b.dataset.wager))));

/**
 * Arranca un partido libre:
 * - con V3 → reto 'challenge_pending' + aceptación del rival + volado
 * - sin V3 → marcador directo (comportamiento anterior)
 */
async function launchMatch({ modality, maxGoals, series, teamA, teamB, isDyp = false, note = null, isGrandMasters = false, dypSession = null }) {
  if (!state.v3) {
    startMatch({ modality, maxGoals, series, teamA, teamB, isDyp, dypSession });
    return;
  }
  if (!teamA.some((p) => p.id === state.user?.id)) {
    setSetupMessage("Para desafiar tienes que jugar en el Equipo A (Retador).");
    showView("setup");
    return;
  }
  const wager = isGrandMasters ? 0 : state.setup.wager || 0;
  const problem = wagerProblem(wager, [...teamA, ...teamB]);
  if (problem) {
    setSetupMessage(problem);
    showView("setup");
    return;
  }
  const btn = $("#btn-start-match");
  btn.disabled = true;
  try {
    const id = await createChallenge({ modality, teamA, teamB, seriesFormat: series, maxGoals, isDyp, wager, isGrandMasters });
    openLobby({ id, modality, maxGoals, series, teamA, teamB, isDyp, wager, note, isGm: isGrandMasters, dypSession });
  } catch (err) {
    setSetupMessage(err.message);
    showView("setup");
    if (err.cooldown) { state.setup.cooldownBlocked = true; updateSetupState(); }
  } finally {
    btn.disabled = Boolean(isGrandMasters && state.setup.cooldownBlocked);
  }
}

/* =========================================================
   V3 · LOBBY: el rival acepta antes de entrar al marcador
   ========================================================= */
function openLobby(challenge) {
  state.challenge = challenge;
  const c = challenge;
  const line = (p) => `<span class="lc-player">${renderAvatarBadge(p, 36)}<span title="${escapeHTML(p.full_name)}">${escapeHTML(p.full_name)}</span></span>`;
  $("#lobby-card").innerHTML = `
    <div class="lc-teams">
      <div class="lc-team"><p class="eyebrow">Retador · Equipo A</p>${c.teamA.map(line).join("")}</div>
      <span class="dyp-board-vs">VS</span>
      <div class="lc-team"><p class="eyebrow">Retado · Equipo B</p>${c.teamB.map(line).join("")}</div>
    </div>
    <div class="lc-meta">
      ${c.isGm ? `<span class="chip chip-gm">✦ Grand Masters</span>` : ""}
      <span class="chip chip-mode">${c.isDyp ? "DYP · Doubles" : MODALITY_LABELS[c.modality]}</span>
      <span class="chip chip-cold">${c.series === "single" ? `Single Game a ${c.maxGoals}` : SERIES_NAMES[c.series]}</span>
      ${c.isGm ? "" : c.wager ? `<span class="chip chip-gold">Apuesta ${c.wager} 🪙 por cabeza</span>` : `<span class="chip chip-cold">Sin apuesta</span>`}
    </div>
    ${c.note ? `<p class="hint lc-note">${escapeHTML(c.note)}</p>` : ""}`;
  $("#lobby-status").innerHTML = `<span class="live-dot" aria-hidden="true"></span> Esperando a que el rival acepte…`;
  $("#lobby-status").classList.remove("is-ready");
  showView("lobby");
  startLobbyPolling();
}

function startLobbyPolling() {
  stopLobbyPolling();
  if (!state.challenge) return;
  state.challenge.pollTimer = setInterval(async () => {
    const c = state.challenge;
    if (!c || document.visibilityState !== "visible") return;
    try {
      const row = await fetchChallenge(c.id);
      if (row?.status === "in_progress") onChallengeAccepted();
      else if (!row || row.status === "cancelled") {
        stopLobbyPolling();
        state.challenge = null;
        showView("setup");
        setSetupMessage("El rival rechazó el reto (o se canceló).");
      }
    } catch { /* red inestable: se reintenta en el siguiente ciclo */ }
  }, 3000);
}

function stopLobbyPolling() {
  if (state.challenge?.pollTimer) clearInterval(state.challenge.pollTimer);
  if (state.challenge) state.challenge.pollTimer = null;
}

/** Ambos lados aceptaron: 'in_progress' → volado → marcador. */
function onChallengeAccepted() {
  if (!state.challenge || state.challenge.accepted) return;
  state.challenge.accepted = true;
  stopLobbyPolling();
  $("#lobby-status").innerHTML = "✔ Reto aceptado · ¡a la mesa!";
  $("#lobby-status").classList.add("is-ready");
  refreshProfile(); // el escrow de la apuesta ya se descontó
  const c = state.challenge;
  openCoinToss({
    teamA: c.teamA,
    teamB: c.teamB,
    onDone: (toss) => {
      beginMatch({
        modality: c.modality, maxGoals: c.maxGoals, series: c.series, teamA: c.teamA, teamB: c.teamB,
        isDyp: c.isDyp, isGm: Boolean(c.isGm), challengeId: c.id, wager: c.wager, toss,
        dypSession: c.dypSession ?? null,
      });
      state.challenge = null;
    },
  });
}

$("#btn-lobby-sign").addEventListener("click", openAcceptSign);
$("#btn-lobby-cancel").addEventListener("click", async () => {
  const c = state.challenge;
  if (!c) return;
  try {
    await declineChallenge(c.id);
  } catch { /* si ya no estaba abierto, igual se sale */ }
  stopLobbyPolling();
  state.challenge = null;
  showView("setup");
  setSetupMessage("Reto cancelado.");
});

/* =========================================================
   V3 · VOLADO OFICIAL (Tornado vs Garlando)
   ========================================================= */
/**
 * Volado 3D obligatorio antes de CUALQUIER marcador (casual, ranked, DYP, GM, Rey de la Mesa,
 * torneos y Rotación por Gol). El Equipo A elige cara; el resultado sale de crypto al tocar.
 * @param {{ teamA: Array, teamB: Array, onDone: (toss:{winnerTeam:"A"|"B", choice:string}) => void }} opts
 */
function openCoinToss({ teamA, teamB, onDone }) {
  state.coin = { pick: null, result: null, busy: false, teamA, teamB, onDone };
  $("#coin-lift").innerHTML = renderCoin();
  $$("[data-coin-pick]").forEach((b) => { b.setAttribute("aria-pressed", "false"); b.disabled = false; });
  $("#coin-picks").classList.remove("is-locked");
  $("#coin-stage").disabled = true;
  $("#coin-hint").textContent = `${teamNames(teamA)} (Equipo A) elige cara para habilitar el lanzamiento`;
  $("#coin-result").classList.add("hidden");
  openModal("#coin-modal");
}

$("#coin-picks").addEventListener("click", (e) => {
  const b = e.target.closest("[data-coin-pick]");
  if (!b || state.coin.pick) return;
  // La elección queda bloqueada a la vista de todos
  state.coin.pick = b.dataset.coinPick;
  $$("[data-coin-pick]").forEach((x) => { x.setAttribute("aria-pressed", String(x === b)); x.disabled = true; });
  $("#coin-picks").classList.add("is-locked");
  $("#coin-stage").disabled = false;
  $("#coin-hint").textContent = "Toca la moneda para lanzar";
  vibrate(10);
});

$("#coin-stage").addEventListener("click", async () => {
  const coin = state.coin;
  if (!coin.pick || coin.busy || coin.result) return;
  coin.busy = true;
  coin.result = secureCoinResult(); // decidido AL TOCAR, con crypto.getRandomValues()
  $("#coin-stage").disabled = true;
  $("#coin-hint").textContent = "…";
  await flipCoin($(".coin", $("#coin-lift")), coin.result);
  const winnerTeam = coin.result === coin.pick ? "A" : "B";
  coin.winnerTeam = winnerTeam;
  const names = teamNames(winnerTeam === "A" ? coin.teamA : coin.teamB);
  $("#coin-hint").textContent = `Salió ${COIN_FACES[coin.result].label}`;
  $("#coin-winner").textContent = `Gana el volado: ${names} (Equipo ${winnerTeam})`;
  $("#coin-result").classList.remove("hidden");
  vibrate([30, 60, 30]);
  coin.busy = false;
});

$("#coin-modal").addEventListener("click", (e) => {
  const choice = e.target.closest("[data-coin-choice]");
  const coin = state.coin;
  if (!choice || !coin || coin.busy || !coin.result) return; // sin lanzar no se puede seguir
  closeModal("#coin-modal");
  const done = coin.onDone;
  state.coin = null;
  done?.({ winnerTeam: coin.winnerTeam, choice: choice.dataset.coinChoice });
});

/* =========================================================
   PASE DE LISTA (modal compartido)
   ========================================================= */
function openCheckin({ title, sub, players, selected, locked = [], lockedLabel = {}, min = DYP_MIN_PLAYERS, confirmLabel, onConfirm }) {
  Object.assign(state.checkin, { players, selected: new Set(selected), locked, lockedLabel, min, onConfirm });
  $("#ci-title").textContent = title;
  $("#ci-sub").textContent = sub;
  $("#ci-search").value = "";
  $("#btn-ci-confirm").textContent = confirmLabel || "Confirmar presentes";
  $("#ci-message").classList.add("hidden");
  renderCheckin();
  openModal("#checkin-modal");
}

function renderCheckin() {
  const ci = state.checkin;
  renderCheckinList($("#ci-list"), ci.players, ci.selected, { locked: ci.locked, query: $("#ci-search").value, lockedLabel: ci.lockedLabel });
  const n = ci.selected.size;
  $("#ci-count").textContent = `${n} presente${n === 1 ? "" : "s"}`;
  const ok = n >= ci.min;
  $("#btn-ci-confirm").disabled = !ok;
  const msg = $("#ci-message");
  msg.textContent = ok ? "" : `Se necesitan al menos ${ci.min} jugadores presentes para sortear (faltan ${ci.min - n}).`;
  msg.classList.toggle("hidden", ok || n === 0);
}

$("#ci-list").addEventListener("click", (e) => {
  const chip = e.target.closest("[data-checkin]");
  if (!chip) return;
  const id = chip.dataset.checkin;
  if (state.checkin.locked.includes(id)) return; // capitanes siempre presentes
  const sel = state.checkin.selected;
  sel.has(id) ? sel.delete(id) : sel.add(id);
  vibrate(8);
  renderCheckin();
});
$("#ci-search").addEventListener("input", renderCheckin);
$("#btn-ci-confirm").addEventListener("click", async () => {
  const ci = state.checkin;
  if (ci.selected.size < ci.min) return;
  closeModal("#checkin-modal");
  if (ci.onConfirm) await ci.onConfirm([...ci.selected]);
});
$("#checkin-modal").addEventListener("click", (e) => {
  if (e.target.id === "checkin-modal") closeModal("#checkin-modal");
});

/* =========================================================
   RULETA DYP · sorteo total en 4 giros: A1 → B1 → A2 → B2 (sin capitanes)
   ========================================================= */
let roulette = null;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function setDypStatus(text, result = false) {
  const el = $("#dyp-status");
  el.textContent = text;
  el.classList.toggle("is-result", result);
}

/** Pinta los 4 cupos; solo el cupo recién asignado anima su entrada. */
function renderDypSlots() {
  const d = state.dyp;
  const next = nextDrawStep(d.draw);
  DYP_DRAW_ORDER.forEach((step, i) => {
    const el = $(`#dyp-${step.key}`);
    const player = pickFor(d.draw, step.key);
    const pid = player?.id || "";
    el.classList.toggle("is-next", next?.key === step.key && !d.busy);
    el.classList.toggle("is-drawing", next?.key === step.key && Boolean(d.busy));
    if (el.dataset.pid === pid && el.innerHTML) return;
    el.dataset.pid = pid;
    el.classList.toggle("is-filled", Boolean(player));
    el.innerHTML = player
      ? `${renderAvatarBadge(player, 34)}<span title="${escapeHTML(player.full_name)}">${escapeHTML(player.full_name)}</span>`
      : `<span class="dyp-q">${i + 1}</span><span>Jugador ${step.slot + 1}</span>`;
  });
  $$("#dyp-steps li").forEach((li, i) => {
    li.classList.toggle("is-done", i < d.draw.picks.length);
    li.classList.toggle("is-current", i === d.draw.picks.length);
  });
}

function renderDypBoard() {
  const d = state.dyp;
  if (!d) return;
  renderDypSlots();
  const done = isDrawComplete(d.draw);
  const next = nextDrawStep(d.draw);
  const lastOne = !done && remainingPool(d.draw).length === 1;
  const spin = $("#btn-spin");
  spin.classList.toggle("hidden", done);
  spin.disabled = Boolean(d.busy);
  if (next) spin.textContent = lastOne ? `Asignar último cupo · ${next.label}` : `Giro ${d.draw.picks.length + 1} · ${next.label}`;
  $("#btn-dyp-go").classList.toggle("hidden", !done);
  $("#btn-dyp-repeat").classList.toggle("hidden", !d.draw.picks.length || Boolean(d.busy));
}

function resetDypWheel() {
  const d = state.dyp;
  roulette.setPlayers(remainingPool(d.draw).map((p) => ({ id: p.id, label: shortName(p) })));
}

function openDypRoulette() {
  const pool = [...state.setup.dypPresent].map(playerById).filter(Boolean);
  if (pool.length < DYP_MIN_PLAYERS) {
    setSetupMessage(`Se necesitan al menos ${DYP_MIN_PLAYERS} jugadores presentes para sortear.`);
    return;
  }
  // El orden de la ruleta también se baraja: nadie "elige" su posición en el círculo
  state.dyp = { draw: createDypDraw(secureShuffle(pool)), busy: false, token: 0 };
  $$(".dyp-slot").forEach((el) => { el.dataset.pid = ""; el.innerHTML = ""; });
  showView("dyp");
  roulette ||= new DypRoulette($("#dyp-wheel"));
  requestAnimationFrame(() => {
    roulette.resize();
    resetDypWheel();
    setDypStatus(`${pool.length} jugadores en el pozo · Giro 1 · Equipo A · Jugador 1`);
    renderDypBoard();
  });
}

$("#dyp-wheel").addEventListener("roulette:tick", () => {
  const p = $(".wheel-pointer");
  p.classList.remove("tick");
  void p.offsetWidth;
  p.classList.add("tick");
});

$("#btn-spin").addEventListener("click", async () => {
  const d = state.dyp;
  const step = d && nextDrawStep(d.draw);
  if (!step || d.busy || roulette.busy) return;
  const token = ++d.token;
  d.busy = true;
  renderDypBoard();

  const options = roulette.players.slice();
  let index = 0;
  if (options.length > 1) {
    setDypStatus(`Girando · ${step.label}…`);
    index = await roulette.spin(secureRandomInt(options.length));
  } else {
    // Último cupo: no hay nada que sortear, se asigna a la vista de todos
    roulette.highlight = 0;
    roulette.draw();
  }
  if (state.dyp !== d || d.token !== token) return;
  const chosen = playerById(options[index]?.id);
  if (!chosen) { d.busy = false; renderDypBoard(); return; }

  assignNext(d.draw, chosen);
  vibrate([30, 50, 30]);
  setDypStatus(`${shortName(chosen)} → ${step.label}`, true);
  renderDypSlots();

  // Pausa para leer el resultado; luego su segmento sale de la ruleta
  await wait(750);
  if (state.dyp !== d || d.token !== token) return;
  if (!isDrawComplete(d.draw)) {
    await roulette.removePlayer(chosen.id);
    if (state.dyp !== d || d.token !== token) return;
    const next = nextDrawStep(d.draw);
    setDypStatus(`Giro ${d.draw.picks.length + 1} · ${next.label}`);
  } else {
    setDypStatus("¡Alineaciones definidas!", true);
  }
  d.busy = false;
  renderDypBoard();
});

$("#btn-dyp-repeat").addEventListener("click", () => {
  const d = state.dyp;
  if (!d || d.busy || roulette.busy) return;
  d.token += 1;
  // Sorteo completo desde cero: mismos presentes, nuevo orden en la ruleta
  d.draw = createDypDraw(secureShuffle(d.draw.pool));
  resetDypWheel();
  setDypStatus("Sorteo reiniciado · Giro 1 · Equipo A · Jugador 1");
  renderDypBoard();
});

$("#btn-dyp-go").addEventListener("click", () => {
  const d = state.dyp;
  if (!d || !isDrawComplete(d.draw) || d.busy) return;
  const lineup = exportLineup(d.draw);
  const present = d.draw.pool.map((p) => p.id);
  state.dyp = null;
  // Rotación completa: el partido de la ruleta va primero y después todos con todos
  const rounds = buildFullRotation(present, { firstMatch: { a: lineup.teamA.map((p) => p.id), b: lineup.teamB.map((p) => p.id) } });
  state.dypSession = {
    id: crypto.randomUUID(),
    players: present,
    isGm: isGmSetup(),
    series: state.setup.series,
    maxGoals: state.setup.series === "single" ? state.setup.maxGoals : 5,
    wager: isGmSetup() ? 0 : state.setup.wager || 0,
    matches: rounds.flatMap((round, r) => round.map((m) => ({ round: r + 1, a: m.a, b: m.b, result: null }))),
    tiebreak: null,
    champion: null,
    createdAt: new Date().toISOString(),
  };
  saveDypSession();
  openDypSession();
});

/* =========================================================
   SESIÓN DYP · ROTACIÓN COMPLETA (Ranked y Grand Masters)
   Candado: la sesión no se cierra mientras queden partidos; al terminar
   se corona al campeón o se juega un desempate directo.
   ========================================================= */
const dypSessionKey = () => `f247.dypSession.${state.user?.id || "anon"}`;
function saveDypSession() {
  try { localStorage.setItem(dypSessionKey(), JSON.stringify(state.dypSession)); } catch { /* sin espacio */ }
}
function loadDypSession() {
  try { return JSON.parse(localStorage.getItem(dypSessionKey()) || "null"); } catch { return null; }
}
function clearDypSession() {
  state.dypSession = null;
  try { localStorage.removeItem(dypSessionKey()); } catch { /* nada */ }
}

const sessionPlayer = (id) => playerById(id) || state.dypSessionProfiles?.[id] || { id, full_name: "Jugador", username: "?", avatar: DEFAULT_AVATAR };

async function ensureSessionPlayers() {
  if (state.setup.players.length) return;
  try { state.setup.players = await getPlayers(); } catch { /* sin red: nombres genéricos */ }
}

function sessionProgress(s) {
  const all = s.matches.concat(s.tiebreak ? [s.tiebreak] : []);
  return { done: all.filter((m) => m.result).length, total: all.length, all };
}

async function openDypSession({ toast = null } = {}) {
  state.dypSession ||= loadDypSession();
  if (!state.dypSession) { backToDashboard({ panel: "panel-play" }); return; }
  showView("dypSession");
  await ensureSessionPlayers();
  renderDypSession();
  if (toast) showNetNotice(toast);
}

function renderDypSession() {
  const s = state.dypSession;
  if (!s) return;
  const { done, total, all } = sessionProgress(s);
  const names = (ids) => ids.map((id) => escapeHTML(shortName(sessionPlayer(id)))).join(" & ");
  const { table, tie } = rotationStandings(s.players, all);
  const pending = all.find((m) => !m.result);
  const complete = !pending;

  // Campeón (o desempate directo si el 1.º está empatado)
  if (complete && !s.champion) {
    if (tie && !s.tiebreak) {
      const rest = secureShuffle(s.players.filter((id) => !tie.includes(id)));
      s.tiebreak = { round: "D", a: [tie[0], rest[0]], b: [tie[1], rest[1]], result: null, tiebreak: true };
      saveDypSession();
      renderDypSession();
      return;
    }
    if (!tie || s.tiebreak?.result) {
      s.champion = table[0].id;
      saveDypSession();
      vibrate([40, 80, 40]);
      launchConfetti();
    }
  }

  $("#ds-title").textContent = s.isGm ? "✦ Rotación DYP · Grand Masters" : "Rotación DYP";
  $("#ds-banner").innerHTML = s.champion
    ? `<div class="ds-champion">
         <p class="eyebrow">Campeón de la rotación</p>
         <div class="ds-champion-fig">${renderAvatarBadge(sessionPlayer(s.champion), 72)}</div>
         <h2>🏆 ${escapeHTML(sessionPlayer(s.champion).full_name)}</h2>
         ${renderVictorySticker([sessionPlayer(s.champion)])}
         <button class="btn btn-primary btn-block btn-xl press" type="button" data-action="dyp-session-close">Cerrar rotación</button>
       </div>`
    : `<div class="ds-progress">
         <span class="tc-progress"><span class="tc-bar"><span style="width:${Math.round((done / total) * 100)}%"></span></span><span class="tc-count">${done}/${total} partidos</span></span>
         <p class="ds-lock">🔒 La rotación no se puede cerrar hasta jugar todos los partidos${s.tiebreak && !s.tiebreak.result ? " (incluido el desempate directo)" : ""}.</p>
       </div>
       ${pending ? `
       <article class="ds-next${pending.tiebreak ? " is-tiebreak" : ""}">
         <p class="eyebrow">${pending.tiebreak ? "⚔ Desempate directo" : `Siguiente · Ronda ${pending.round}`}</p>
         <p class="ds-next-teams"><b>${names(pending.a)}</b><span>vs</span><b>${names(pending.b)}</b></p>
         <button class="btn btn-primary btn-block btn-xl press" type="button" data-ds-play="${all.indexOf(pending)}">🎲 Volado · Jugar partido</button>
       </article>` : ""}`;

  const rows = all.map((m, i) => `
    <li class="ds-match${m.result ? " is-done" : ""}${m === pending ? " is-next" : ""}">
      <span class="ds-round">${m.tiebreak ? "D" : m.round}</span>
      <span class="ds-teams"><span class="${m.result?.winner === "A" ? "ds-win" : ""}">${names(m.a)}</span> <small>vs</small> <span class="${m.result?.winner === "B" ? "ds-win" : ""}">${names(m.b)}</span></span>
      <span class="ds-score">${m.result ? `${m.result.scoreA}–${m.result.scoreB}` : m === pending ? "Siguiente" : "Pendiente"}</span>
    </li>`).join("");
  const standings = table.map((r, i) => `
    <li class="ds-row${s.champion === r.id ? " is-champion" : ""}">
      <span class="rot-pos">${i + 1}</span>
      <span class="rot-row-name">${renderAvatarBadge(sessionPlayer(r.id), 28)}<b>${escapeHTML(sessionPlayer(r.id).full_name)}</b></span>
      <span class="ds-stat">${r.won}V · ${r.played}PJ</span>
      <span class="ds-stat">${r.gd > 0 ? "+" : ""}${r.gd}</span>
    </li>`).join("");
  $("#ds-content").innerHTML = `
    <h3 class="rule-title">Clasificación</h3>
    <ol class="rot-standings">${standings}</ol>
    <h3 class="rule-title">Calendario completo</h3>
    <ol class="ds-calendar">${rows}</ol>
    ${done === 0 ? `<button class="link-btn ds-discard" type="button" data-action="dyp-session-discard">Descartar rotación (aún sin partidos jugados)</button>` : ""}`;
}

/** Lanza un partido de la sesión: reto oficial si quien tiene el celular juega, árbitro si no. */
async function playDypSessionMatch(index) {
  const s = state.dypSession;
  const { all } = sessionProgress(s);
  const m = all[index];
  if (!m || m.result) return;
  const me = state.user?.id;
  // Quien registra un reto debe ser el Equipo A: se invierten los lados (las parejas no cambian)
  if (m.b.includes(me)) [m.a, m.b] = [m.b, m.a];
  saveDypSession();
  const params = {
    modality: MODALITY.DOUBLES,
    maxGoals: s.maxGoals,
    series: s.series,
    teamA: m.a.map(sessionPlayer),
    teamB: m.b.map(sessionPlayer),
    isDyp: true,
    dypSession: { id: s.id, index },
  };
  if (!state.v3 || !m.a.includes(me)) {
    if (s.isGm) { showNetNotice("En Grand Masters el partido lo registra uno de los jugadores."); return; }
    startMatch(params); // árbitro: sin reto ni apuesta
    return;
  }
  state.setup.wager = s.wager;
  await launchMatch({ ...params, isGrandMasters: s.isGm });
}

/** Guarda el resultado de un partido de la sesión (llamado al registrar o por forfeit). */
function recordDypResult(m, { winner = null } = {}) {
  const s = state.dypSession || loadDypSession();
  if (!m?.dypSession || !s || s.id !== m.dypSession.id) return false;
  state.dypSession = s;
  const { all } = sessionProgress(s);
  const target = all[m.dypSession.index];
  if (!target || target.result) return false;
  const series = seriesOf(m);
  const isSeries = SERIES_FORMATS[m.series || "single"].setsToWin > 1;
  const goals = (team) => m.goalsLog.filter((g) => g.team === team).length;
  target.result = {
    winner: winner || series.winner,
    scoreA: isSeries ? series.setsWon.A : series.current.A,
    scoreB: isSeries ? series.setsWon.B : series.current.B,
    goalsA: goals("A"),
    goalsB: goals("B"),
    forfeit: Boolean(winner),
  };
  saveDypSession();
  return true;
}

$("#ds-banner").addEventListener("click", (e) => {
  const play = e.target.closest("[data-ds-play]");
  if (play) playDypSessionMatch(Number(play.dataset.dsPlay));
});

/* =========================================================
   ROTACIÓN POR GOL · setup + mesa
   ========================================================= */
state.setup.rotMode = MODALITY.SINGLES;
state.setup.rotOrder = [];

/** Jugadores (1v1) o duplas consecutivas (2v2) en el orden elegido. */
function rotationEntries() {
  const players = state.setup.rotOrder.map(playerById).filter(Boolean);
  if (state.setup.rotMode !== MODALITY.DOUBLES) return players.map((p) => ({ players: [p] }));
  const out = [];
  for (let i = 0; i + 1 < players.length; i += 2) out.push({ players: [players[i], players[i + 1]] });
  return out;
}

function renderRotationSetup() {
  const order = state.setup.rotOrder;
  const doubles = state.setup.rotMode === MODALITY.DOUBLES;
  pressInGroup($$("[data-rot-mode]"), (b) => b.dataset.rotMode === state.setup.rotMode);
  $("#rot-list").innerHTML = state.setup.players.map((p) => {
    const pos = order.indexOf(p.id);
    const on = pos !== -1;
    return `
      <button class="ci-chip${on ? " is-on" : ""}" type="button" data-rot-pick="${p.id}" aria-pressed="${on}" title="${escapeHTML(p.full_name)}">
        ${renderAvatarBadge(p, 34)}
        <span class="ci-name">${escapeHTML(shortName(p))}</span>
        <span class="ci-tick" aria-hidden="true">${on ? (doubles ? `${Math.floor(pos / 2) + 1}${pos % 2 ? "b" : "a"}` : pos + 1) : "+"}</span>
      </button>`;
  }).join("");
  const entries = rotationEntries();
  const count = $("#rot-count");
  count.textContent = entries.length;
  count.classList.toggle("is-ready", entries.length >= ROTATION_MIN);
  const loose = doubles && order.length % 2 === 1;
  $("#rot-hint").textContent = entries.length >= ROTATION_MIN
    ? `${entries.length} ${doubles ? "duplas" : "jugadores"} · abren ${entryLabel(entries[0])} vs ${entryLabel(entries[1])}${loose ? " · falta la pareja del último" : ""}`
    : `Toca en el orden en que van a entrar (mínimo ${ROTATION_MIN} ${doubles ? "duplas" : "jugadores"})`;
  const pairs = $("#rot-pairs");
  pairs.classList.toggle("hidden", !doubles || !entries.length);
  pairs.innerHTML = doubles ? entries.map((e, i) => `<span class="team-chip">${e.players.map((p) => renderAvatarBadge(p, 24)).join("")} ${i + 1}. ${escapeHTML(entryLabel(e))}</span>`).join("") : "";
  $("#btn-rot-clear").classList.toggle("hidden", !order.length);
  requestAnimationFrame(syncAllIndicators);
}

$("#rot-list").addEventListener("click", (e) => {
  const chip = e.target.closest("[data-rot-pick]");
  if (!chip) return;
  const order = state.setup.rotOrder;
  const i = order.indexOf(chip.dataset.rotPick);
  if (i === -1) order.push(chip.dataset.rotPick); else order.splice(i, 1);
  vibrate(8);
  renderRotationSetup();
  updateSetupState();
});
$$("[data-rot-mode]").forEach((b) => b.addEventListener("click", () => {
  state.setup.rotMode = b.dataset.rotMode;
  renderRotationSetup();
  updateSetupState();
}));
$("#btn-rot-clear").addEventListener("click", () => {
  state.setup.rotOrder = [];
  renderRotationSetup();
  updateSetupState();
});

/** Volado 3D entre los dos primeros en entrar a la mesa, y a jugar. */
function openRotationFromSetup() {
  const entries = rotationEntries();
  let rot;
  try {
    rot = createRotation({ entries, target: state.setup.maxGoals, mode: state.setup.rotMode });
  } catch (err) {
    setSetupMessage(err.message);
    return;
  }
  openCoinToss({
    teamA: entries[0].players,
    teamB: entries[1].players,
    onDone: (toss) => {
      rot.toss = toss;
      state.rotation = { current: rot, history: [] };
      saveRotation(state.user?.id, state.rotation);
      openRotationView();
    },
  });
}

function openRotationView() {
  const r = state.rotation?.current;
  if (!r) return;
  showView("rotation");
  $("#rot-target").textContent = `Meta: ${r.target} goles`;
  const toss = r.toss ? `🎲 Volado: ${entryLabel(entryById(r, r.toss.winnerTeam === "A" ? "e0" : "e1"))} ${r.toss.choice === "serve" ? "saca" : "elige lado"}` : "";
  $("#rot-toss").textContent = toss;
  $("#rot-toss").classList.toggle("hidden", !toss);
  requestWakeLock();
  renderRotationView();
}

function renderRotationView({ bump = null } = {}) {
  const r = state.rotation?.current;
  if (!r) return;
  renderRotation($("#rot-content"), r);
  $("#btn-rot-undo").disabled = !state.rotation.history.length;
  if (bump) {
    const el = $(`.rot-side--${bump.toLowerCase()} .rot-points`);
    el?.classList.add("bump");
  }
  const fin = $("#rot-finish");
  if (r.winner) {
    const w = entryById(r, r.winner);
    $("#rot-finish-title").textContent = `🏆 ${entryLabel(w)} gana con ${w.points} goles`;
    $("#rot-finish-sticker").innerHTML = renderVictorySticker(w.players) + w.players.map((p) => renderReigningMotes(p.id)).join("");
    if (fin.classList.contains("hidden")) launchConfetti();
    fin.classList.remove("hidden");
  } else {
    fin.classList.add("hidden");
  }
}

$("#rot-content").addEventListener("click", (e) => {
  const btn = e.target.closest("[data-rot-goal]");
  if (!btn || !state.rotation) return;
  const before = state.rotation.current;
  const after = scoreGoal(before, btn.dataset.rotGoal);
  if (after === before) return;
  state.rotation.history.push(before);
  state.rotation.current = after;
  saveRotation(state.user?.id, state.rotation);
  vibrate(after.winner ? [40, 80, 40] : [20, 40, 20]);
  renderRotationView({ bump: btn.dataset.rotGoal });
});

/** Partida cerrada con ganador: se entrega el Cáliz Fuego Rápido (en cola si no hay señal). */
function finishRotationTrophy() {
  const rot = state.rotation?.current;
  if (!rot?.winner) return;
  queueRotationTrophy(state.user?.id, rot);
  deliverRotationTrophies();
}
async function deliverRotationTrophies() {
  const uid = state.user?.id;
  if (!uid) return;
  try {
    if (await flushRotationTrophies(uid)) showToast("Trofeo Cáliz Fuego Rápido entregado · ya está en la vitrina del campeón");
  } catch { /* sin red: sigue en cola */ }
}

/* =========================================================
   CONFETI DE VICTORIA (canvas, 2.2 s, nunca bloquea los botones)
   Colores de la liga: azul #183566, rojo #C81E32 y dorado #F59E0B.
   ========================================================= */
function launchConfetti(duration = 2200) {
  if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
  const canvas = document.createElement("canvas");
  canvas.className = "confetti-canvas";
  canvas.setAttribute("aria-hidden", "true");
  document.body.append(canvas);
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const W = (canvas.width = innerWidth * dpr);
  const H = (canvas.height = innerHeight * dpr);
  const ctx = canvas.getContext("2d");
  const colors = ["#183566", "#C81E32", "#F59E0B", "#FFFFFF"];
  const bits = Array.from({ length: Math.min(110, Math.round(innerWidth / 3.5)) }, () => ({
    x: Math.random() * W, y: -Math.random() * H * 0.4, w: (6 + Math.random() * 6) * dpr, h: (3 + Math.random() * 4) * dpr,
    vx: (Math.random() - 0.5) * 2.4 * dpr, vy: (2.4 + Math.random() * 3.2) * dpr, r: Math.random() * Math.PI, vr: (Math.random() - 0.5) * 0.3,
    c: colors[(Math.random() * colors.length) | 0],
  }));
  const t0 = performance.now();
  const frame = (now) => {
    const t = (now - t0) / duration;
    ctx.clearRect(0, 0, W, H);
    ctx.globalAlpha = t > 0.75 ? Math.max(0, (1 - t) / 0.25) : 1;
    bits.forEach((b) => {
      b.x += b.vx; b.y += b.vy; b.r += b.vr; b.vy += 0.04 * dpr;
      ctx.save(); ctx.translate(b.x, b.y); ctx.rotate(b.r); ctx.fillStyle = b.c; ctx.fillRect(-b.w / 2, -b.h / 2, b.w, b.h); ctx.restore();
    });
    if (t < 1) requestAnimationFrame(frame); else canvas.remove();
  };
  requestAnimationFrame(frame);
}

/* =========================================================
   PARTIDO EN CURSO · estado + persistencia local
   ========================================================= */
const liveKey = () => `f247.liveMatch.${state.user?.id || "anon"}`;

function persistLiveMatch() {
  if (!state.match) return;
  try { localStorage.setItem(liveKey(), JSON.stringify(state.match)); } catch { /* almacenamiento lleno o bloqueado */ }
}

function loadLiveMatch() {
  try {
    const raw = localStorage.getItem(liveKey());
    if (!raw) return null;
    const m = JSON.parse(raw);
    if (!m || !Array.isArray(m.goalsLog) || !m.teamA?.length || !m.teamB?.length) return null;
    return m;
  } catch {
    return null;
  }
}

function clearLiveMatch() {
  try { localStorage.removeItem(liveKey()); } catch { /* nada */ }
}

/** Serie del partido en curso (Single Game = 1 set a la meta elegida). */
function seriesOf(m = state.match) {
  const fmtDef = SERIES_FORMATS[m?.series || "single"];
  return seriesState(m?.goalsLog || [], {
    goalsPerSet: m?.maxGoals || 5,
    setsToWin: fmtDef.setsToWin,
    currentSet: m?.currentSet || 1,
  });
}

/** Goles del equipo en el SET ACTUAL. */
function scoreOf(team) {
  if (!state.match) return 0;
  return seriesOf().current[team];
}

/** Ganador de la serie completa (o null si sigue en juego). */
function winnerOf() {
  if (!state.match) return null;
  return seriesOf().winner;
}

/** Set terminado y a la espera de "Iniciar Siguiente Set". */
function awaitingNextSet() {
  if (!state.match) return false;
  const s = seriesOf();
  return s.setOver && !s.winner;
}

/** Todo partido nuevo pasa primero por el volado 3D (obligatorio en todos los modos). */
function startMatch(params) {
  if (params.toss) { beginMatch(params); return; }
  openCoinToss({ teamA: params.teamA, teamB: params.teamB, onDone: (toss) => beginMatch({ ...params, toss }) });
}

function beginMatch({ modality, maxGoals, teamA, teamB, competition = null, series = "single", isDyp = false, isGm = false, challengeId = null, wager = 0, toss = null, dypSession = null }) {
  // Se guarda una copia "congelada" de los perfiles con su ELO al iniciar
  const snap = (p) => ({
    id: p.id,
    username: p.username,
    full_name: p.full_name,
    nickname: p.nickname,
    avatar: p.avatar || DEFAULT_AVATAR,
    avatar_url: p.avatar_url || null,
    avatar_fig_color: p.avatar_fig_color || null,
    equipped_title: p.equipped_title || null,
    equipped_frame: p.equipped_frame || null,
    equipped_emote: p.equipped_emote || null,
    equipped_sticker: p.equipped_sticker || null,
    elo_singles: p.elo_singles,
    elo_doubles: p.elo_doubles,
  });
  state.lastSubmitted = null;
  state.match = {
    modality,
    // Single Game: meta elegida (5/7/10). Series: cada set a 5 goles.
    maxGoals: series === "single" ? maxGoals : 5,
    series: competition ? "single" : series, // los torneos se juegan a Single Game
    currentSet: 1,
    isDyp: Boolean(isDyp),
    isGm: Boolean(isGm),
    teamA: teamA.map(snap),
    teamB: teamB.map(snap),
    goalsLog: [],
    startedAt: new Date().toISOString(),
    finishedAt: null,
    // Partido de torneo: { id, matchId, name, label, entryA, entryB } (null en amistosos)
    competition,
    // Reto V3 aceptado: trabado contra abandono hasta registrar el resultado
    challengeId,
    wager,
    toss, // { winnerTeam, choice: "serve" | "side" }
    // Sesión DYP de rotación completa: { index } del partido dentro del calendario
    dypSession,
  };
  persistLiveMatch();
  openScoreboard();
}

/* =========================================================
   MARCADOR
   ========================================================= */
function openScoreboard() {
  const m = state.match;
  showView("scoreboard");
  // Reto oficial en curso: recargar, cerrar o "atrás" pasan por la advertencia de forfeit
  if (m.challengeId && !winnerOf()) armExitGuard(openForfeitWarning);
  else disarmExitGuard();
  $("#sb-name-a").textContent = teamNames(m.teamA);
  $("#sb-name-b").textContent = teamNames(m.teamB);
  $("#sb-figs-a").innerHTML = m.teamA.map((p) => renderAvatarBadge(p, 40)).join("");
  $("#sb-figs-b").innerHTML = m.teamB.map((p) => renderAvatarBadge(p, 40)).join("");
  $("#match-target-badge").dataset.mode = "init"; // sin animación de cambio al abrir
  $("#sb-modality").textContent = m.isDyp ? "DYP · Doubles" : (MODALITY_LABELS[m.modality] || m.modality);
  const sideMotes = (team) => team.map((p) => renderReigningMotes(p.id)).join("");
  $("#sb-rank-a").innerHTML = sideMotes(m.teamA);
  $("#sb-rank-b").innerHTML = sideMotes(m.teamB);
  loadScoreboardRanks();

  const band = $("#sb-competition");
  // Resultado del volado (obligatorio en todos los modos) siempre a la vista
  const toss = m.toss?.winnerTeam
    ? ` · volado: Equipo ${m.toss.winnerTeam} ${m.toss.choice === "serve" ? "saca" : m.toss.choice === "side" ? "elige lado" : ""}`
    : "";
  band.classList.remove("sb-competition--gm");
  if (m.competition) {
    band.textContent = `🏆 ${m.competition.name} · ${m.competition.label}${toss}`;
    band.classList.remove("hidden");
  } else if (m.challengeId) {
    // Reto oficial: apuesta y resultado del volado a la vista
    band.textContent = `${m.isGm ? "✦ Grand Masters" : "⚔ Reto oficial"}${m.wager ? ` · ${m.wager} 🪙 por cabeza` : ""}${toss}`;
    band.classList.toggle("sb-competition--gm", Boolean(m.isGm));
    band.classList.remove("hidden");
  } else if (toss) {
    band.textContent = `${m.dypSession ? "🔄 Rotación DYP" : "🎲 Partido"}${toss}`;
    band.classList.remove("hidden");
  } else {
    band.textContent = "";
    band.classList.add("hidden");
  }
  renderScoreboard();
  startTimer();
  requestWakeLock();
  if (winnerOf()) openFinishModal();
  else if (awaitingNextSet()) openSetBreak();
}

/** Barra "SET 2 DE 3" con sets ganados [1] – [0] y parciales. */
function renderSetsBar() {
  const m = state.match;
  const bar = $("#sb-sets");
  const def = SERIES_FORMATS[m.series || "single"];
  if (def.setsToWin === 1) {
    bar.classList.add("hidden");
    return;
  }
  const s = seriesOf();
  const done = s.sets.filter((_, i) => i < s.sets.length - 1 || s.setOver);
  bar.classList.remove("hidden");
  bar.innerHTML = `
    <span class="sb-set-pill sb-set-pill--a" aria-label="Sets Equipo A">${s.setsWon.A}</span>
    <span class="sb-set-label">Set ${m.currentSet} de ${def.maxSets}</span>
    <span class="sb-set-pill sb-set-pill--b" aria-label="Sets Equipo B">${s.setsWon.B}</span>
    ${done.length ? `<span class="sb-set-history">${done.map(([a, b]) => `${a}-${b}`).join(" · ")}</span>` : ""}`;
}

/* ---------- Fin de set ---------- */
function openSetBreak() {
  const m = state.match;
  const s = seriesOf();
  const [a, b] = s.sets[s.sets.length - 1];
  const setWinner = a > b ? "A" : "B";
  $("#set-break-title").textContent = `Set ${m.currentSet} · Equipo ${setWinner}`;
  $("#set-break-score").textContent = `${a} – ${b}`;
  $("#set-break-series").textContent = `Serie: Equipo A ${s.setsWon.A} – ${s.setsWon.B} Equipo B`;
  openModal("#set-break");
  vibrate([30, 60, 30]);
}

function startNextSet() {
  const m = state.match;
  if (!m || !awaitingNextSet()) return;
  m.currentSet += 1;
  closeModal("#set-break");
  persistLiveMatch();
  renderScoreboard();
}
$("#btn-next-set").addEventListener("click", startNextSet);

function renderScoreboard({ bump = null } = {}) {
  const m = state.match;
  if (!m) return;
  m.series ||= "single";
  m.currentSet ||= 1;
  $("#sb-score-a").textContent = scoreOf("A");
  $("#sb-score-b").textContent = scoreOf("B");
  renderSetsBar();

  const finished = Boolean(winnerOf());
  const paused = awaitingNextSet();
  $$("[data-goal]").forEach((btn) => (btn.disabled = finished || paused));
  $("#btn-undo-goal").disabled = m.goalsLog.length === 0;

  const last = m.goalsLog[m.goalsLog.length - 1];
  if (last) {
    const scorer = [...m.teamA, ...m.teamB].find((p) => p.id === last.scored_by);
    $("#sb-last-goal").textContent =
      `Gol #${m.goalsLog.length} · Equipo ${last.team} · ${SHOT_LABELS[last.shot_type]} · ${shortName(scorer)}`;
  } else {
    $("#sb-last-goal").textContent = "Saque inicial · ¡a jugar!";
  }

  // SET POINT / MATCH POINT: el próximo gol de ese equipo cierra el set (reglamento Win by 2)
  const live = !finished && !paused;
  const s = seriesOf();
  const { A: ca, B: cb } = s.current;
  const mpA = live && checkWinCondition(ca + 1, cb, s.rules) === "A";
  const mpB = live && checkWinCondition(ca, cb + 1, s.rules) === "B";
  const toWin = SERIES_FORMATS[m.series].setsToWin;
  const isMatchPoint = (t) => s.setsWon[t] === toWin - 1; // ganar este set gana la serie
  const label = (t) => (isMatchPoint(t) ? "Match Point" : "Set Point");
  const golden = live && s.target.mode === "golden";
  const mp = $("#sb-matchpoint");
  mp.classList.toggle("hidden", !(mpA || mpB));
  mp.classList.toggle("is-both", mpA && mpB);
  mp.textContent = mpA && mpB
    ? `${isMatchPoint("A") || isMatchPoint("B") ? "Match Point" : "Set Point"} · ${golden ? "Gol de Oro" : "¡Gol de oro!"}`
    : mpA ? `${label("A")} · Equipo A` : mpB ? `${label("B")} · Equipo B` : "";
  renderTargetBadge(s, live);
  $(".sb-side--a").classList.toggle("is-match-point", mpA);
  $(".sb-side--b").classList.toggle("is-match-point", mpB);
  if ((mpA || mpB) && bump) vibrate([40, 60, 40]);

  if (bump) {
    const el = $(bump === "A" ? "#sb-score-a" : "#sb-score-b");
    el.classList.remove("bump");
    void el.offsetWidth; // reinicia la animación
    el.classList.add("bump");
  }
}

/** Badge de meta dinámica: META 5 → DIFERENCIA DE 2 · META 6…10 → GOL DE ORO (reversible con Deshacer). */
function renderTargetBadge(s, live) {
  const badge = $("#match-target-badge");
  const { target, mode } = s.target;
  // Dos líneas deliberadas (aviso + meta) para que nunca parta al azar en pantallas de 320–375px
  const [kicker, main] = mode === "golden" ? ["Gol de Oro", `A ${target} goles`]
    : mode === "winby2" ? ["Diferencia de 2", `Meta: ${target} goles`]
    : [null, `Meta: ${target} goles`];
  const prev = badge.dataset.mode;
  const changed = Boolean(prev) && prev !== "init" && (prev !== mode || badge.dataset.target !== String(target));
  badge.innerHTML = `${kicker ? `<span class="tb-kicker">${kicker}</span>` : ""}<span class="tb-main">${main}</span>`;
  badge.setAttribute("aria-label", kicker ? `${kicker} · ${main}` : main);
  badge.dataset.mode = mode;
  badge.dataset.target = String(target);
  badge.classList.toggle("is-live", live);
  badge.title = s.rules.winBy2
    ? `Win by 2 activo: desde ${s.rules.base - 1}–${s.rules.base - 1} se gana por 2 goles, con tope en ${s.rules.cap}.`
    : `Set regular: gana el primero en llegar a ${s.rules.base}.`;
  if (changed && badge.isConnected) {
    badge.classList.remove("is-changed");
    void badge.offsetWidth;
    badge.classList.add("is-changed");
  }
}

/** Badges de rango (en la modalidad del partido) bajo los nombres del marcador. */
async function loadScoreboardRanks() {
  const m = state.match;
  if (!m) return;
  const req = nextRequest("sb-ranks");
  try {
    const rows = await fetchRankings(m.modality === MODALITY.DOUBLES ? "doubles" : "singles");
    if (!isLatest("sb-ranks", req) || state.match !== m) return;
    const byId = Object.fromEntries(rows.map((r) => [r.id, r.rank]));
    $("#sb-rank-a").innerHTML = m.teamA.map((p) => renderReigningMotes(p.id) + renderRankBadge(byId[p.id])).join("");
    $("#sb-rank-b").innerHTML = m.teamB.map((p) => renderReigningMotes(p.id) + renderRankBadge(byId[p.id])).join("");
  } catch { /* sin conexión: el marcador sigue funcionando sin badges */ }
}

/* ---------- Cronómetro ---------- */
function elapsedSeconds() {
  const m = state.match;
  if (!m) return 0;
  const end = m.finishedAt ? new Date(m.finishedAt) : new Date();
  return Math.max(0, Math.floor((end - new Date(m.startedAt)) / 1000));
}

function renderTimer() {
  const s = elapsedSeconds();
  const mm = String(Math.floor(s / 60)).padStart(2, "0");
  const ss = String(s % 60).padStart(2, "0");
  $("#sb-timer").textContent = `${mm}:${ss}`;
}

function startTimer() {
  stopTimer();
  renderTimer();
  state.timerId = setInterval(renderTimer, 1000);
}

function stopTimer() {
  clearInterval(state.timerId);
  state.timerId = null;
}

/* ---------- Pantalla siempre encendida durante el partido ---------- */
async function requestWakeLock() {
  try {
    if ("wakeLock" in navigator && !state.wakeLock) {
      state.wakeLock = await navigator.wakeLock.request("screen");
      state.wakeLock.addEventListener?.("release", () => (state.wakeLock = null));
    }
  } catch { /* el navegador lo rechazó: no es crítico */ }
}

function releaseWakeLock() {
  try { state.wakeLock?.release(); } catch { /* nada */ }
  state.wakeLock = null;
}

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && state.match && !views.scoreboard.classList.contains("hidden")) {
    requestWakeLock();
    renderTimer();
  }
});

/* ---------- Modales ---------- */
function openModal(sel) {
  $(sel).classList.remove("hidden");
}
function closeModal(sel) {
  $(sel).classList.add("hidden");
}

/* ---------- Gol: modal de tipo de tiro ---------- */
$("#shot-grid").innerHTML = SHOT_TYPES.map((s) => `
  <button class="shot-btn${s.key === "own_goal" ? " shot-btn--own" : ""}" type="button" data-shot="${s.key}">
    <span class="shot-icon" aria-hidden="true">${s.icon}</span>
    <span class="shot-name">${s.label}</span>
    <span class="shot-hint">${s.hint}</span>
  </button>`).join("");

function openShotModal(team) {
  if (!state.match || winnerOf() || awaitingNextSet()) return;
  state.pendingGoal = { team, shot_type: null };
  const title = $("#shot-modal-title");
  title.textContent = `Gol del Equipo ${team}`;
  title.className = `sheet-title team-${team.toLowerCase()}`;
  $("#shot-step-type").classList.remove("hidden");
  $("#shot-step-player").classList.add("hidden");
  openModal("#shot-modal");
  vibrate(15);
}

function closeShotModal() {
  state.pendingGoal = null;
  closeModal("#shot-modal");
}

/** Jugadores que pueden haber metido el gol (autogol = jugadores del rival). */
function scorerCandidates(team, shotType) {
  const m = state.match;
  const own = team === "A" ? m.teamA : m.teamB;
  const rival = team === "A" ? m.teamB : m.teamA;
  return shotType === "own_goal" ? rival : own;
}

function chooseShot(shotType) {
  const pending = state.pendingGoal;
  if (!pending) return;
  pending.shot_type = shotType;

  const candidates = scorerCandidates(pending.team, shotType);
  if (candidates.length === 1) {
    commitGoal(candidates[0].id); // 1v1: un solo toque
    return;
  }

  // 2v2: segundo toque para elegir al jugador
  $("#shot-player-question").textContent =
    shotType === "own_goal" ? "Autogol Rival · ¿quién del equipo rival la metió en su portería?" : "¿Quién lo metió?";
  const field = eloField(state.match.modality);
  $("#shot-players").innerHTML = candidates.map((p) => `
    <button class="player-pick" type="button" data-scorer="${p.id}">
      ${renderAvatarBadge(p, 48)}
      <span>${escapeHTML(p.full_name)}<small>${p.nickname ? `“${escapeHTML(p.nickname)}” · ` : ""}ELO ${fmt(p[field])}</small></span>
    </button>`).join("");
  $("#shot-step-type").classList.add("hidden");
  $("#shot-step-player").classList.remove("hidden");
}

function commitGoal(scorerId) {
  const pending = state.pendingGoal;
  const m = state.match;
  if (!pending || !m || winnerOf() || awaitingNextSet()) return;

  m.goalsLog.push({
    team: pending.team,
    scored_by: scorerId,
    shot_type: pending.shot_type,
    set: m.currentSet || 1,
    at: new Date().toISOString(),
  });
  closeShotModal();
  vibrate([20, 40, 20]);

  if (winnerOf()) m.finishedAt = new Date().toISOString();
  persistLiveMatch();
  renderScoreboard({ bump: m.goalsLog[m.goalsLog.length - 1].team });

  if (winnerOf()) {
    // Gol decisivo: las apuestas de la grada se cierran YA, antes de que el rival confirme
    if (m.challengeId) closeMatchBetting(m.challengeId);
    stopTimer();
    renderTimer();
    openFinishModal();
    launchConfetti();
  } else if (awaitingNextSet()) {
    openSetBreak(); // fin de set: parcial guardado, la serie sigue
  }
}

function undoLastGoal() {
  const m = state.match;
  if (!m || !m.goalsLog.length) return;
  const wasFinished = Boolean(winnerOf());

  // Si el set actual aún no tiene goles, deshacer vuelve al set anterior (lo reabre)
  const inCurrent = m.goalsLog.filter((g) => (g.set || 1) === (m.currentSet || 1)).length;
  if (inCurrent === 0 && (m.currentSet || 1) > 1) m.currentSet -= 1;
  m.goalsLog.pop();
  vibrate(10);

  closeModal("#set-break");
  if (wasFinished && !winnerOf()) {
    // El partido vuelve a estar en juego: el reloj sigue desde el inicio original
    m.finishedAt = null;
    closeModal("#finish-modal");
    startTimer();
  }
  persistLiveMatch();
  renderScoreboard();
}

$$("[data-goal]").forEach((b) => b.addEventListener("click", () => openShotModal(b.dataset.goal)));
$("#shot-grid").addEventListener("click", (e) => {
  const btn = e.target.closest("[data-shot]");
  if (btn) chooseShot(btn.dataset.shot);
});
$("#shot-players").addEventListener("click", (e) => {
  const btn = e.target.closest("[data-scorer]");
  if (btn) commitGoal(btn.dataset.scorer);
});
$("#shot-modal").addEventListener("click", (e) => {
  if (e.target.id === "shot-modal") closeShotModal(); // toque fuera de la hoja
});
$("#btn-undo-goal").addEventListener("click", undoLastGoal);

/* ---------- Fin del partido ---------- */
function openFinishModal() {
  const m = state.match;
  const winner = winnerOf();
  if (!m || !winner) return;

  const title = $("#finish-title");
  title.textContent = `¡Gana el Equipo ${winner}!`;
  title.className = `finish-title team-${winner.toLowerCase()}`;

  // Single Game: goles · Series: sets ganados + desglose "5-3, 3-5, 5-2"
  const s = seriesOf();
  const isSeries = SERIES_FORMATS[m.series || "single"].setsToWin > 1;
  $("#finish-score").textContent = isSeries ? `${s.setsWon.A} – ${s.setsWon.B}` : `${s.current.A} – ${s.current.B}`;
  const setsEl = $("#finish-sets");
  setsEl.textContent = isSeries ? `${SERIES_FORMATS[m.series].label} · ${s.sets.map(([a, b]) => `${a}-${b}`).join(", ")}` : "";
  setsEl.classList.toggle("hidden", !isSeries);

  // Emote de victoria equipado por algún jugador del equipo ganador
  const winners = winner === "A" ? m.teamA : m.teamB;
  const showoff = winners.find((p) => ITEM_CATALOG[p.equipped_emote]);
  // Sticker de victoria (ItemShop) del ganador o de la dupla ganadora, con entrada con rebote
  $("#finish-emote").innerHTML = renderVictorySticker(winners) + (showoff ? renderEmote(showoff.equipped_emote, showoff.full_name) : "");

  $("#finish-actions").classList.remove("hidden");
  $("#finish-pending").classList.add("hidden");

  const changes = previewPlayerChanges({ modality: m.modality, teamA: m.teamA, teamB: m.teamB, winner });
  const byId = Object.fromEntries([...m.teamA, ...m.teamB].map((p) => [p.id, p]));
  $("#finish-elo").innerHTML = changes.map((c) => `
    <li>
      <span class="finish-who">${renderAvatarBadge(byId[c.id], 32)}<span>${escapeHTML(shortName(byId[c.id]))} <span class="muted">(${c.team})</span>${renderReigningMotes(c.id)}</span></span>
      <span class="elo-num">${fmt(c.elo_before)} → <strong class="${c.delta >= 0 ? "up" : "down"}">${fmt(c.elo_after)} (${signed(c.delta)})</strong></span>
    </li>`).join("");

  const msg = $("#finish-message");
  msg.classList.add("hidden");
  msg.textContent = "";
  const saveBtn = $("#btn-save-match");
  saveBtn.disabled = false;
  saveBtn.textContent = "Registrar resultado";
  openModal("#finish-modal");
}

async function saveMatch() {
  const m = state.match;
  if (!m || !winnerOf() || state.saving) return;

  const saveBtn = $("#btn-save-match");
  const msg = $("#finish-message");
  state.saving = true;
  saveBtn.disabled = true;
  saveBtn.textContent = "Registrando…";
  msg.classList.add("hidden");

  const s = seriesOf();
  const isSeries = SERIES_FORMATS[m.series || "single"].setsToWin > 1;

  const scoreA = isSeries ? s.setsWon.A : s.current.A;
  const scoreB = isSeries ? s.setsWon.B : s.current.B;
  // Buffer offline: el payload se guarda ANTES de enviarlo
  const buffered = m.challengeId
    ? { kind: "challenge", label: `${teamNames(m.teamA)} vs ${teamNames(m.teamB)} · ${scoreA}–${scoreB}`,
        payload: { matchId: m.challengeId, scoreA, scoreB, goalsLog: m.goalsLog, setScores: s.sets } }
    : { kind: "match", label: `${teamNames(m.teamA)} vs ${teamNames(m.teamB)} · ${scoreA}–${scoreB}`,
        payload: { modality: m.modality, maxGoals: m.maxGoals, teamA: m.teamA, teamB: m.teamB, scoreA, scoreB,
                   goalsLog: m.goalsLog, startedAt: m.startedAt, competitionMatchId: m.competition?.matchId || null,
                   seriesFormat: m.series || "single", setScores: s.sets, isDyp: m.isDyp } };
  bufferMatchPayload(buffered);

  try {
    const result = await sendBufferedResult(buffered);
    clearMatchBuffer();
    disarmExitGuard(); // el reto ya está registrado: la salida deja de estar trabada
    const inSession = recordDypResult(m); // rotación DYP: el partido cuenta como jugado

    // ---------- Anti-fraude (update_v2): queda pendiente de la confirmación del rival ----------
    if (result?.status === "pending_confirmation") {
      const meInA = m.teamA.some((p) => p.id === state.user?.id);
      const meInB = m.teamB.some((p) => p.id === state.user?.id);
      state.lastSubmitted = {
        matchId: result.match_id,
        // Firma el equipo contrario al que registró (o cualquiera si registró un árbitro)
        signers: meInA ? m.teamB : meInB ? m.teamA : [...m.teamA, ...m.teamB],
        competition: m.competition,
        winnerTeam: result.winner_team,
        scoreText: isSeries ? seriesLabel(s.sets, s.setsWon) : `${s.current.A} – ${s.current.B}`,
        dypSession: inSession,
      };
      clearLiveMatch();
      state.match = null;
      stopTimer();
      releaseWakeLock();
      $("#finish-actions").classList.add("hidden");
      $("#finish-pending").classList.remove("hidden");
      $("#finish-elo").querySelectorAll("li").forEach((li) => li.classList.add("is-preview"));
      return;
    }

    const mine = result?.changes?.find((c) => c.player_id === state.user?.id);
    const label = m.modality === MODALITY.DOUBLES ? "ELO 2v2" : "ELO 1v1";
    const eloText = mine
      ? `Tu ${label}: ${fmt(mine.elo_before)} → ${fmt(mine.elo_after)} (${signed(mine.delta)})`
      : `Ganó el Equipo ${result?.winner_team ?? ""}`;
    const competition = m.competition;
    const winnerName = result?.winner_team === "A" ? competition?.entryA : competition?.entryB;

    clearLiveMatch();
    state.match = null;
    stopTimer();
    releaseWakeLock();
    closeModal("#finish-modal");

    // Se vacían las vistas en caché: al abrirlas se recargan con el nuevo ELO
    $("#leaderboard").innerHTML = "";
    $("#history-feed").innerHTML = "";
    $("#tournament-list").innerHTML = "";

    if (competition) {
      // Partido de torneo: vuelve al torneo con tabla / llaves recalculadas
      const finishedTournament = result?.competition?.finished;
      const myElo = mine ? ` · ${eloText}` : "";
      const msg = finishedTournament
        ? `🏆 ¡${winnerName} es campeón de ${competition.name}!${myElo}`
        : `Resultado guardado · ${winnerName} gana${result?.competition?.next_match_id ? " y avanza de ronda" : ""}${myElo}`;
      refreshProfile();
      await openTournament(competition.id, { toast: msg });
    } else if (inSession) {
      await openDypSession({ toast: `Partido guardado · ${eloText}` });
    } else {
      // Amistoso: vuelve al panel con perfil, temporada y feed recargados
      await backToDashboard({ panel: "panel-play" });
      showToast(`Partido guardado · ${eloText}`);
    }
    $("#specialists").innerHTML = "";
  } catch (err) {
    // Sin red: el resultado queda en el buffer y en pantalla; nada se pierde
    const offline = isNetworkError(err) || !navigator.onLine;
    if (!offline) clearMatchBuffer(); // error de validación: reintentar el mismo payload no sirve
    msg.textContent = offline
      ? "Sin conexión. El resultado está guardado en este teléfono; envíalo cuando vuelva la señal."
      : err.message;
    msg.classList.remove("hidden");
    saveBtn.disabled = false;
    saveBtn.textContent = offline ? "Reintentar Envío de Resultado" : "Reintentar guardado";
  } finally {
    state.saving = false;
  }
}

$("#btn-save-match").addEventListener("click", saveMatch);

/* ---------- Tras registrar: volver o firmar en este dispositivo ---------- */
async function leaveAfterSubmit(toast) {
  const sub = state.lastSubmitted;
  closeModal("#finish-modal");
  closeModal("#quicksign-modal");
  ["#leaderboard", "#history-feed", "#tournament-list", "#specialists"].forEach((sel) => ($(sel).innerHTML = ""));
  refreshTicker?.();
  if (sub?.competition) {
    await openTournament(sub.competition.id, { toast });
  } else if (sub?.dypSession) {
    await openDypSession({ toast });
  } else {
    await backToDashboard({ panel: "panel-play" });
    showToast(toast);
  }
  state.lastSubmitted = null;
}

$("#btn-finish-later").addEventListener("click", () => {
  leaveAfterSubmit("Resultado registrado · pendiente de confirmación del rival. El ELO se moverá cuando lo confirme.");
});

function openQuickSign() {
  const sub = state.lastSubmitted;
  if (!sub) return;
  state.quickSignMode = "confirm";
  $("#qs-title").textContent = "Firma del rival";
  $("#qs-sub").innerHTML = "El rival elige su perfil y escribe <b>su propia contraseña</b>. Se verifica en un acceso temporal: tu sesión no se cierra y su contraseña no se guarda.";
  $("#btn-qs-confirm").textContent = "✔ Confirmar resultado";
  const box = $("#qs-players");
  box.innerHTML = sub.signers.map((p, i) => `
    <button class="qs-player" type="button" role="radio" aria-checked="${i === 0 && sub.signers.length === 1}" data-signer="${escapeHTML(p.username)}">
      ${renderAvatarBadge(p, 40)}
      <span>${escapeHTML(p.full_name)}<small>@${escapeHTML(p.username)}</small></span>
    </button>`).join("");
  $("#qs-password").value = "";
  $("#qs-message").classList.add("hidden");
  updateQuickSignButton();
  openModal("#quicksign-modal");
}

function updateQuickSignButton() {
  const chosen = $('#qs-players [aria-checked="true"]');
  $("#btn-qs-confirm").disabled = !chosen || !$("#qs-password").value;
}

$("#btn-quick-sign").addEventListener("click", openQuickSign);
$("#qs-players").addEventListener("click", (e) => {
  const btn = e.target.closest("[data-signer]");
  if (!btn) return;
  $$("#qs-players [data-signer]").forEach((b) => b.setAttribute("aria-checked", String(b === btn)));
  updateQuickSignButton();
  $("#qs-password").focus();
});
$("#qs-password").addEventListener("input", updateQuickSignButton);

/** Firma del retado en este teléfono para ACEPTAR el reto (antes de jugar). */
function openAcceptSign() {
  const c = state.challenge;
  if (!c) return;
  state.quickSignMode = "accept";
  $("#qs-title").textContent = "Aceptación del rival";
  $("#qs-sub").innerHTML = "El retado elige su perfil y escribe <b>su propia contraseña</b> para aceptar el reto. Se verifica en un acceso temporal: tu sesión no se cierra y su contraseña no se guarda.";
  $("#btn-qs-confirm").textContent = "✔ Aceptar reto";
  $("#qs-players").innerHTML = c.teamB.map((p, i) => `
    <button class="qs-player" type="button" role="radio" aria-checked="${i === 0 && c.teamB.length === 1}" data-signer="${escapeHTML(p.username)}">
      ${renderAvatarBadge(p, 40)}
      <span>${escapeHTML(p.full_name)}<small>@${escapeHTML(p.username)}</small></span>
    </button>`).join("");
  $("#qs-password").value = "";
  $("#qs-message").classList.add("hidden");
  updateQuickSignButton();
  openModal("#quicksign-modal");
}

$("#form-quicksign").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (state.quickSignMode === "accept") {
    const chosen = $('#qs-players [aria-checked="true"]');
    if (!chosen || !state.challenge) return;
    const btn = $("#btn-qs-confirm");
    const msg = $("#qs-message");
    btn.disabled = true;
    btn.textContent = "Verificando…";
    msg.classList.add("hidden");
    try {
      await acceptChallengeOnThisDevice({ username: chosen.dataset.signer, password: $("#qs-password").value, matchId: state.challenge.id });
      $("#qs-password").value = "";
      closeModal("#quicksign-modal");
      vibrate([20, 50, 20]);
      onChallengeAccepted();
    } catch (err) {
      msg.textContent = err.message;
      msg.classList.remove("hidden");
    } finally {
      btn.textContent = "✔ Aceptar reto";
      updateQuickSignButton();
    }
    return;
  }
  const sub = state.lastSubmitted;
  const chosen = $('#qs-players [aria-checked="true"]');
  if (!sub || !chosen) return;
  const btn = $("#btn-qs-confirm");
  const msg = $("#qs-message");
  btn.disabled = true;
  btn.textContent = "Verificando…";
  msg.classList.add("hidden");
  try {
    const result = await confirmOnThisDevice({
      username: chosen.dataset.signer,
      password: $("#qs-password").value,
      matchId: sub.matchId,
    });
    $("#qs-password").value = "";
    vibrate([20, 50, 20]);
    await refreshProfile();
    await leaveAfterSubmit(confirmedToast(result, sub));
  } catch (err) {
    msg.textContent = err.message;
    msg.classList.remove("hidden");
  } finally {
    btn.textContent = "✔ Confirmar resultado";
    updateQuickSignButton();
  }
});

/** Mensaje tras una confirmación: ELO y monedas del usuario actual. */
function confirmedToast(result, sub = null) {
  const mine = result?.changes?.find((c) => c.player_id === state.user?.id);
  const coins = result?.coins?.find((c) => c.player_id === state.user?.id);
  const parts = [`Resultado confirmado${sub?.scoreText ? ` · ${sub.scoreText}` : ""}`];
  if (mine) parts.push(`tu ELO ${fmt(mine.elo_before)} → ${fmt(mine.elo_after)} (${signed(mine.delta)})`);
  if (coins) parts.push(`+${coins.coins} Foosball Coins`);
  if (result?.competition?.finished) parts.push("¡torneo terminado!");
  return parts.join(" · ");
}

/* =========================================================
   V3 · BLOQUEO DE SALIDA Y FORFEIT
   ========================================================= */
/** Equipo del dispositivo (quien sostiene el teléfono) en el reto en curso. */
function myTeamInMatch(m = state.match) {
  if (!m || !state.user) return null;
  if (m.teamA.some((p) => p.id === state.user.id)) return "A";
  if (m.teamB.some((p) => p.id === state.user.id)) return "B";
  return null;
}

function openForfeitWarning() {
  const m = state.match;
  if (!m?.challengeId) return;
  const team = myTeamInMatch(m);
  const field = m.modality === MODALITY.DOUBLES ? "elo_doubles" : "elo_singles";
  const mine = (team === "B" ? m.teamB : m.teamA);
  const rivals = (team === "B" ? m.teamA : m.teamB);
  const { delta } = calculateEloChanges(teamElo(rivals, m.modality), teamElo(mine, m.modality), "A"); // pérdida normal si ganan ellos
  const penalty = Math.max(1, Math.ceil(delta * 1.5));
  const me = mine.find((p) => p.id === state.user?.id) || mine[0];
  $("#forfeit-cost").textContent = `Tu ELO ${m.modality === MODALITY.DOUBLES ? "Doubles" : "Singles"}: ${fmt(me?.[field])} → ${fmt((me?.[field] || 0) - penalty)} (−${penalty})${m.wager ? ` · pierdes ${m.wager} 🪙 apostadas` : ""}`;
  $("#forfeit-message").classList.add("hidden");
  $("#btn-forfeit-confirm").disabled = false;
  openModal("#forfeit-modal");
  vibrate([60, 40, 60]);
  $("#btn-forfeit-stay").focus();
}

$("#btn-forfeit-stay").addEventListener("click", () => closeModal("#forfeit-modal"));

$("#btn-forfeit-confirm").addEventListener("click", async () => {
  const m = state.match;
  if (!m?.challengeId) return;
  const btn = $("#btn-forfeit-confirm");
  btn.disabled = true;
  btn.textContent = "Registrando abandono…";
  try {
    const team = myTeamInMatch(m) || "A";
    const res = await forfeitMatch(m.challengeId, team);
    const inSession = recordDypResult(m, { winner: res?.winner_team || (team === "A" ? "B" : "A") });
    disarmExitGuard();
    clearLiveMatch();
    state.match = null;
    stopTimer();
    releaseWakeLock();
    closeModal("#forfeit-modal");
    closeShotModal();
    closeModal("#finish-modal");
    closeModal("#set-break");
    ["#leaderboard", "#history-feed", "#specialists"].forEach((sel) => ($(sel).innerHTML = ""));
    if (inSession) await openDypSession();
    else await backToDashboard({ panel: "panel-play" });
    showToast(`Abandono registrado · −${res?.penalty ?? "?"} ELO (penalización 1.5×). Victoria para el Equipo ${res?.winner_team ?? ""}.`);
    refreshTicker?.();
  } catch (err) {
    const msg = $("#forfeit-message");
    msg.textContent = err.message;
    msg.classList.remove("hidden");
    btn.disabled = false;
  } finally {
    btn.textContent = "Declarar Abandono";
  }
});

function abandonMatch() {
  const m = state.match;
  // Reto oficial en curso: no se sale sin pasar por el forfeit
  if (m?.challengeId && !winnerOf()) {
    openForfeitWarning();
    return;
  }
  if (m && m.goalsLog.length && !confirm("¿Salir del partido? El marcador no se guardará.")) return;
  disarmExitGuard();
  const competitionId = m?.competition?.id || null;
  clearLiveMatch();
  state.match = null;
  stopTimer();
  releaseWakeLock();
  closeShotModal();
  closeModal("#finish-modal");
  closeModal("#set-break");
  if (competitionId) openTournament(competitionId);
  else if (m?.dypSession) openDypSession(); // el partido sigue pendiente en la rotación
  else backToDashboard({ panel: "panel-play" });
}

/* =========================================================
   Acciones genéricas (data-action)
   ========================================================= */
const actions = {
  "new-match": openSetup,
  "back-dashboard": () => backToDashboard(),
  "abandon-match": abandonMatch,
  "close-shot-modal": closeShotModal,
  "close-avatar-modal": () => closeModal("#avatar-modal"),
  "back-tournaments": backToTournaments,
  "refresh-tournament": refreshTournament,
  "close-tournament-modal": () => {
    closeModal("#participants-modal");
    closeModal("#tournament-modal");
  },
  "pm-select-all": () => {
    const sel = state.create.selected;
    state.create.players.forEach((p) => { if (!sel.includes(p.id)) sel.push(p.id); });
    renderParticipantsList();
    updateCreateSummary();
  },
  "pm-clear": () => {
    state.create.selected = [];
    renderParticipantsList();
    updateCreateSummary();
  },
  "pm-shuffle": () => {
    state.create.selected = shuffle(state.create.selected);
    renderParticipantsList();
    updateCreateSummary();
  },
  "pm-done": () => closeModal("#participants-modal"),
  "shot-back": () => {
    $("#shot-step-player").classList.add("hidden");
    $("#shot-step-type").classList.remove("hidden");
  },
  "undo-from-finish": undoLastGoal,
  "undo-from-set": undoLastGoal,
  "retry-buffer": async () => {
    const buf = readMatchBuffer();
    if (!buf) return;
    try {
      const res = await sendBufferedResult(buf);
      clearMatchBuffer();
      renderBufferBanner();
      showToast(res?.status === "pending_confirmation"
        ? "Resultado enviado · pendiente de confirmación del rival."
        : "Resultado enviado.");
      loadPlayPanel();
    } catch (err) {
      if (!isNetworkError(err)) { clearMatchBuffer(); renderBufferBanner(); }
      showToast(isNetworkError(err) ? "Sigue sin haber conexión. Inténtalo de nuevo en un momento." : err.message);
    }
  },
  "discard-buffer": () => {
    if (!confirm("¿Descartar el resultado guardado? No se podrá recuperar.")) return;
    clearMatchBuffer();
    renderBufferBanner();
  },
  "dyp-back": () => {
    if (roulette?.busy) return;
    state.dyp = null;
    showView("setup");
  },
  "close-quicksign": () => closeModal("#quicksign-modal"),
  "close-player-profile": () => closePlayerProfile(),
  // ---------- Rotación por Gol ----------
  "rotation-undo": () => {
    const rs = state.rotation;
    if (!rs?.history.length) return;
    rs.current = rs.history.pop();
    saveRotation(state.user?.id, rs);
    vibrate(10);
    renderRotationView();
  },
  "rotation-exit": () => {
    const r = state.rotation?.current;
    if (r && !r.winner && r.goals.length && !confirm("¿Salir de la Rotación por Gol?\nSe perderá el marcador acumulado.")) return;
    finishRotationTrophy();
    clearRotation(state.user?.id);
    state.rotation = null;
    releaseWakeLock();
    backToDashboard({ panel: "panel-play" });
  },
  "rotation-close": () => {
    finishRotationTrophy();
    clearRotation(state.user?.id);
    state.rotation = null;
    releaseWakeLock();
    backToDashboard({ panel: "panel-play" });
  },
  "rotation-new": async () => {
    finishRotationTrophy();
    clearRotation(state.user?.id);
    state.rotation = null;
    await backToDashboard({ panel: "view-tournaments" });
    state.create.format = FORMATS.ROTATION;
    openCreateTournament();
  },
  // ---------- Sesión DYP (rotación completa) ----------
  "dyp-session-pause": () => backToDashboard({ panel: "panel-play" }),
  "dyp-session-resume": () => openDypSession(),
  "dyp-session-close": () => {
    if (!state.dypSession?.champion) return; // candado: solo se cierra con campeón
    clearDypSession();
    backToDashboard({ panel: "panel-play" });
  },
  "dyp-session-discard": () => {
    const s = state.dypSession;
    if (!s || sessionProgress(s).done > 0) return;
    if (!confirm("¿Descartar esta rotación DYP?\nAún no se ha jugado ningún partido.")) return;
    clearDypSession();
    backToDashboard({ panel: "panel-play" });
  },
  "open-forgot": () => {
    $("#forgot-username").value = $("#login-username").value || "";
    setAlert($("#forgot-message"), "");
    $("#btn-forgot-send").disabled = false;
    openModal("#forgot-modal");
    $("#forgot-username").focus();
  },
  "close-forgot": () => closeModal("#forgot-modal"),
  "open-change-password": () => { closeModal("#avatar-modal"); openPasswordModal("change"); },
  "close-password": () => { if (!passwordModalForced) closeModal("#password-modal"); },
  "ci-all": () => {
    state.checkin.players.forEach((p) => state.checkin.selected.add(p.id));
    renderCheckin();
  },
  "ci-clear": () => {
    state.checkin.selected = new Set(state.checkin.locked);
    renderCheckin();
  },
  "dyp-draw-round": async () => {
    const details = state.tournament.details;
    if (!details) return;
    const players = details.entries.map((e) => e.players[0]).filter(Boolean);
    const btn = $("#btn-dyp-round");

    // Desempate directo: los dos empatados frente a frente, compañeros al azar entre el resto
    if (btn.dataset.mode === "tiebreak") {
      const tie = dypTopTie(details);
      if (!tie) return;
      const rest = secureShuffle(players.map((p) => p.id).filter((id) => !tie.some((r) => r.player.id === id)));
      if (rest.length < 2) { showTournamentToast("No hay jugadores suficientes para armar el desempate."); return; }
      try {
        await drawDypRound(details.competition.id, [{ a: [tie[0].player.id, rest[0]], b: [tie[1].player.id, rest[1]] }]);
        showTournamentToast("Desempate directo programado. ¡A la mesa!");
        applyTournamentTab("fixtures");
        await refreshTournament();
      } catch (err) { showTournamentToast(err.message); }
      return;
    }

    // Rotación completa de todos los inscritos (todos con todos)
    if (btn.dataset.mode === "rotation") {
      const rounds = buildFullRotation(players.map((p) => p.id));
      const total = rotationMatchCount(rounds);
      if (!confirm(`¿Generar la rotación completa?\n${players.length} jugadores · ${rounds.length} rondas · ${total} partidos.\nEl torneo no podrá cerrarse hasta jugarlos todos.`)) return;
      btn.disabled = true;
      try {
        await createDypRotation(details.competition.id, rounds);
        showTournamentToast(`Rotación completa generada: ${total} partidos en ${rounds.length} rondas.`);
        applyTournamentTab("fixtures");
        await refreshTournament();
      } catch (err) { showTournamentToast(err.message); btn.disabled = false; }
      return;
    }
    openCheckin({
      title: `Pase de Lista · Ronda ${details.totalRounds + 1}`,
      sub: "Marca a los inscritos presentes. Se sortean parejas al azar; si no cuadran de 4 en 4, descansan quienes más han jugado.",
      players,
      selected: new Set(players.map((p) => p.id)),
      min: DYP_MIN_PLAYERS,
      confirmLabel: "🎲 Sortear parejas",
      onConfirm: async (ids) => {
        const { matches, resting } = buildDypRound(ids, dypPlayedCount(details.matches));
        try {
          const res = await drawDypRound(details.competition.id, matches);
          const names = (list) => list.map((id) => shortName(players.find((p) => p.id === id))).join(", ");
          showTournamentToast(`Ronda ${res.round} sorteada · ${res.matches} partido${res.matches === 1 ? "" : "s"}${resting.length ? ` · descansan: ${names(resting)}` : ""}`);
          applyTournamentTab("fixtures");
          await refreshTournament();
        } catch (err) {
          showTournamentToast(err.message);
        }
      },
    });
  },
  "dyp-finish": async () => {
    const details = state.tournament.details;
    if (!details || !confirm("¿Finalizar el Monster DYP?\nSe coronará al líder individual de la rotación completa.")) return;
    try {
      await finishDypTournament(details.competition.id);
      showTournamentToast("Monster DYP finalizado. ¡Felicidades al campeón!");
      await refreshTournament();
    } catch (err) {
      showTournamentToast(err.message);
    }
  },
};

/* ---------- Perfil público: tocar cualquier nombre/avatar con data-player-id ---------- */
document.addEventListener("click", (e) => {
  const who = e.target.closest("[data-player-id]");
  if (!who || e.target.closest("[data-gm-challenge], [data-toggle-goals]")) return;
  openPlayerProfile(who.dataset.playerId, { meId: state.user?.id });
});
document.addEventListener("keydown", (e) => {
  if ((e.key === "Enter" || e.key === " ") && e.target.matches?.("[data-player-id]:not(button)")) {
    e.preventDefault();
    openPlayerProfile(e.target.dataset.playerId, { meId: state.user?.id });
  }
});
$("#view-player-profile").addEventListener("click", (e) => {
  if (e.target.id === "view-player-profile") closePlayerProfile(); // toque fuera de la hoja
});

document.addEventListener("click", (e) => {
  const el = e.target.closest("[data-action]");
  if (!el) return;
  const fn = actions[el.dataset.action];
  if (fn) fn();
});
$("#btn-new-match").addEventListener("click", openSetup);

// Esc cierra los modales que se pueden cancelar (útil en escritorio)
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  if (!$("#view-player-profile").classList.contains("hidden")) { closePlayerProfile(); return; }
  if (!$("#forgot-modal").classList.contains("hidden")) { closeModal("#forgot-modal"); return; }
  if (!$("#password-modal").classList.contains("hidden") && !passwordModalForced) { closeModal("#password-modal"); return; }
  if (!$("#shot-modal").classList.contains("hidden")) closeShotModal();
  if (!$("#avatar-modal").classList.contains("hidden")) closeModal("#avatar-modal");
  if (!$("#checkin-modal").classList.contains("hidden")) closeModal("#checkin-modal");
  if (!$("#quicksign-modal").classList.contains("hidden")) closeModal("#quicksign-modal");
  if (!$("#participants-modal").classList.contains("hidden")) closeModal("#participants-modal");
  else if (!$("#tournament-modal").classList.contains("hidden")) closeModal("#tournament-modal");
});

// Toque fuera de las hojas de torneo
$("#tournament-modal").addEventListener("click", (e) => {
  if (e.target.id === "tournament-modal") closeModal("#tournament-modal");
});
$("#participants-modal").addEventListener("click", (e) => {
  if (e.target.id === "participants-modal") closeModal("#participants-modal");
});

/* =========================================================
   Sesión · arranque instantáneo (offline-first)
   1) Se lee SINCRÓNICAMENTE el token guardado en localStorage.
   2) Con sesión previa se pinta el Dashboard/Marcador al momento (sin red).
   3) La validación con Supabase corre en segundo plano:
      válida → se refresca en silencio · expirada (401) → login amable ·
      error de red / timeout celular → se ignora y se sigue con la caché.
   ========================================================= */
let bootedFromCache = false;

async function expireSession() {
  if (!state.user) return;
  leaveDashboard();
  setAuthMessage("Tu sesión expiró. Vuelve a iniciar sesión para seguir jugando.", "info");
  try { await supabase.auth.signOut({ scope: "local" }); } catch { /* nada */ }
}

function backgroundValidate() {
  validateSessionInBackground().then((result) => {
    if (result === "expired") expireSession();
    else if (result === "offline") showNetNotice("Conexión móvil lenta · usando los datos guardados en este teléfono.");
  });
}

// No se hacen llamadas await a Supabase dentro del callback (recomendación del SDK):
// se difieren con setTimeout para evitar bloqueos.
supabase.auth.onAuthStateChange((event, session) => {
  setTimeout(() => {
    if (state.busy) return;
    if (event === "SIGNED_OUT") {
      leaveDashboard();
      return;
    }
    // Enlace de recuperación de Supabase Auth: pedir la nueva contraseña al instante
    if (event === "PASSWORD_RECOVERY") openPasswordModal("recovery");
    if (!session) {
      // INITIAL_SESSION vacío: si ya entramos con la caché, decide la validación en segundo plano
      if (!state.user && !bootedFromCache) leaveDashboard();
      return;
    }
    if (event === "INITIAL_SESSION" || event === "SIGNED_IN") {
      if (state.user?.id === session.user.id) return; // ya estamos dentro (arranque desde caché)
      enterDashboard(session.user);
    }
  }, 0);
});

(function bootInstantly() {
  const session = cachedSession();
  if (session?.user) {
    bootedFromCache = true;
    enterDashboard(session.user); // < 100 ms: no espera a la red
    backgroundValidate();
  } else {
    leaveDashboard(); // sin sesión: directo al login, sin pantalla de carga
  }
})();

/* ---------- Ningún error de red rompe la interfaz ---------- */
window.addEventListener("unhandledrejection", (e) => {
  if (isNetworkFailure(e.reason)) {
    e.preventDefault();
    showNetNotice("Sin señal estable · mostrando los datos guardados en este teléfono.");
  }
});

/* ---------- Versión del código: evita mezclar reglas viejas en caché con la base nueva ---------- */
async function checkAppVersion() {
  try {
    const res = await fetch(`version.json?t=${Date.now()}`, { cache: "no-store" });
    if (!res.ok) return;
    const { version } = await res.json();
    if (version && version !== APP_VERSION) {
      // Una sola recarga automática por versión (evita bucles si un proxy sirve código viejo)
      const flag = `f247.reloaded.${version}`;
      if (!state.match && !sessionStorage.getItem(flag)) {
        sessionStorage.setItem(flag, "1");
        location.reload(); // nada en juego: se actualiza ya
        return;
      }
      $("#update-banner")?.classList.remove("hidden"); // en partido (o ya recargó): se ofrece a mano
    }
  } catch { /* sin red: se reintenta en la próxima visita */ }
}
setTimeout(checkAppVersion, 3000);
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") checkAppVersion(); });
