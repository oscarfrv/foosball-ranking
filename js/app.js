import { supabase } from "./supabaseClient.js";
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
} from "./auth.js";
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
  seriesLabel,
  confirmOnThisDevice,
} from "./matchEngine.js";
import {
  DypRoulette,
  DYP_MIN_PLAYERS,
  renderCheckinList,
  exportLineup,
  buildDypRound,
  secureRandomInt,
} from "./dypRoulette.js";
import {
  fetchPendingForMe,
  confirmMatch,
  rejectMatch,
  renderPendingAlerts,
} from "./matchVerification.js";
import {
  fetchLocker,
  buyItem,
  equipItem,
  unequipItem,
  renderLocker,
  renderTitle,
  renderEmote,
  coinBadge,
  ITEM_CATALOG,
} from "./economy.js";
import { startTicker, stopTicker } from "./ticker.js";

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
} from "./avatarRenderer.js";
import { renderRankBadge } from "./skillRanks.js";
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
  openAwardSeason,
  closeAndTallyAwards,
  fetchAwardAdmin,
  renderAwardAdmin,
} from "./admin.js";
import {
  fetchRankings,
  fetchShotSpecialists,
  fetchRecentMatches,
  fetchMatchGoals,
  renderLeaderboard,
  renderSpecialists,
  renderRecentMatches,
  renderGoalTimeline,
} from "./rankings.js";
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
  calculateDypTable,
  dypPlayedCount,
  DYP_TOURNAMENT_MIN,
} from "./tournaments.js";
import {
  fetchGala,
  fetchOpenVoting,
  castVote,
  renderBallot,
  renderHallOfFame,
  renderTrophy,
  AWARD_CATEGORIES,
} from "./goldenBall.js";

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
  },

  // Ruleta DYP en curso
  dyp: null, // { captainA, captainB, pool, partnerA, partnerB, roulette }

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
  setup: $("#view-match-setup"),
  scoreboard: $("#view-scoreboard"),
};

function showView(name) {
  Object.entries(views).forEach(([key, el]) => el.classList.toggle("hidden", key !== name));
  // El tema de gala solo vive dentro del dashboard con la pestaña Golden Ball
  document.body.classList.toggle("gala-active", name === "dashboard" && state.panel === "view-golden-ball");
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
$$("[data-logo]").forEach((el) => (el.innerHTML = renderLogoMark(el.classList.contains("brand-logo--lg") ? 64 : 36)));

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
}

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

function renderProfile(profile) {
  $("#header-profile-badge").textContent = `@${profile.username}`;
  $("#header-avatar").innerHTML = renderAvatarBadge(profile, 40);
  $("#welcome-avatar").innerHTML = renderAvatarBadge(profile, 84, { title: hasPhoto(profile) ? "Foto de perfil" : avatarLabel(profile.avatar) });

  // La pestaña Admin solo existe para role = 'admin' (el servidor también lo verifica)
  const admin = isAdmin(profile);
  $("#nav-admin").classList.toggle("hidden", !admin);
  if (!admin && state.panel === "view-admin") showPanel("panel-play");
  $("#welcome-title").textContent = profile.full_name;
  // Apodo + título equipado del Locker Room
  $("#welcome-nickname").innerHTML = `${escapeHTML(profile.nickname ? `“${profile.nickname}”` : `@${profile.username}`)} ${renderTitle(profile, { size: "md" })}`;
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
  try {
    const fresh = await getCurrentProfile(state.user.id);
    if (fresh) state.profile = fresh;
  } catch { /* se mantiene el perfil anterior */ }
  renderProfile(state.profile);
}

function showToast(text) {
  const toast = $("#dashboard-toast");
  toast.textContent = text;
  toast.classList.remove("hidden");
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => toast.classList.add("hidden"), 6000);
}

async function enterDashboard(user, profile = null) {
  state.user = user;
  try {
    state.profile = profile || (await getCurrentProfile(user.id)) || profileFromUser(user);
  } catch {
    state.profile = profileFromUser(user);
  }
  renderProfile(state.profile);

  // ¿Había un partido a medias en este dispositivo? Se retoma.
  const saved = loadLiveMatch();
  if (saved) {
    state.match = saved;
    openScoreboard();
    return;
  }

  showView("dashboard");
  showPanel("panel-play");
  refreshTicker = startTicker($("#ticker"));
}

function leaveDashboard() {
  const wasInside = Boolean(state.user) || !views.loading.classList.contains("hidden");
  stopTimer();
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
  setAvatarMessage("");
}

function openAvatarModal() {
  renderAvatarPicker(modalPicker, state.profile?.avatar || DEFAULT_AVATAR);
  setAvatarMessage("");
  const btn = $("#btn-save-avatar");
  btn.disabled = false;
  btn.textContent = "Usar esta figura";
  resetPhotoPicker();
  openModal("#avatar-modal");
  applyAvatarTab(hasPhoto(state.profile) ? "photo" : "figures");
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
    state.profile = { ...state.profile, avatar: choice, avatar_url: null };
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
  loadSeasonStats();
  loadFeed($("#play-recent"), 5, "play-feed");
  loadNextMatch();
  loadGalaBanner();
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
    const data = await fetchLocker(state.user?.id);
    if (!isLatest("locker", req)) return;
    renderLocker(box, data);
    if (state.profile) {
      state.profile = { ...state.profile, coins: data.coins, equipped_title: data.equipped.title, equipped_frame: data.equipped.frame, equipped_emote: data.equipped.emote };
      renderProfile(state.profile);
    }
  } catch (err) {
    if (isLatest("locker", req)) box.innerHTML = `<div class="empty-state">${escapeHTML(err.message)}</div>`;
  }
}

$("#locker-content").addEventListener("click", async (e) => {
  const buy = e.target.closest("[data-buy]");
  const equip = e.target.closest("[data-equip]");
  const unequip = e.target.closest("[data-unequip]");
  const btn = buy || equip || unequip;
  if (!btn) return;
  btn.disabled = true;
  lockerMessage("");
  try {
    if (buy) {
      const name = ITEM_CATALOG[buy.dataset.buy]?.name || "artículo";
      if (!confirm(`¿Comprar «${name}»?`)) { btn.disabled = false; return; }
      await buyItem(buy.dataset.buy);
      await equipItem(buy.dataset.buy); // se equipa al comprar
      lockerMessage(`¡${name} desbloqueado y equipado!`);
      vibrate([15, 40, 15]);
    } else if (equip) {
      await equipItem(equip.dataset.equip);
      lockerMessage(`${ITEM_CATALOG[equip.dataset.equip]?.name || "Artículo"} equipado.`);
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

/** Banner elegante en el dashboard mientras la votación Golden Ball esté abierta. */
async function loadGalaBanner() {
  const banner = $("#gala-banner");
  try {
    const voting = await fetchOpenVoting();
    if (!voting) {
      banner.classList.add("hidden");
      return;
    }
    banner.innerHTML = `${renderTrophy(44)}<span>La votación <strong>Golden Ball ${voting.year}</strong> está abierta</span><em>Votar ahora →</em>`;
    banner.classList.remove("hidden");
  } catch {
    banner.classList.add("hidden");
  }
}

/* =========================================================
   GOLDEN BALL · gala, votación y Hall of Fame
   ========================================================= */
const galaState = { data: null, year: null };

function galaToast(text, isError = false) {
  const t = $("#gala-toast");
  t.textContent = text || "";
  t.classList.toggle("is-error", isError);
  t.classList.toggle("hidden", !text);
  clearTimeout(galaToast._t);
  if (text) galaToast._t = setTimeout(() => t.classList.add("hidden"), 6000);
}

async function loadGala() {
  const main = $("#gala-main");
  const hof = $("#gala-hof");
  const req = nextRequest("gala");
  if (!main.children.length) main.innerHTML = skeleton(3);
  try {
    const data = await fetchGala(state.user?.id);
    if (!isLatest("gala", req)) return;
    galaState.data = data;
    renderGala();
  } catch (err) {
    if (!isLatest("gala", req)) return;
    main.innerHTML = `<div class="empty-state">${escapeHTML(err.message)}</div>`;
    hof.innerHTML = "";
  }
}

function renderGala() {
  const data = galaState.data;
  if (!data) return;
  const main = $("#gala-main");
  const hof = $("#gala-hof");
  if (data.voting) {
    renderBallot(main, data);
    // Debajo de la boleta, la vitrina de ediciones anteriores (si las hay)
    if (data.seasons.some((s) => s.status === "closed")) {
      hof.innerHTML = `<h3 class="gb-section-title">Hall of Fame</h3><div id="gala-hof-inner"></div>`;
      renderHallOfFame($("#gala-hof-inner"), data, galaState.year);
    } else {
      hof.innerHTML = "";
    }
  } else {
    renderHallOfFame(main, data, galaState.year);
    hof.innerHTML = "";
  }
}

document.addEventListener("click", async (e) => {
  const yearBtn = e.target.closest("[data-gb-year]");
  if (yearBtn) {
    galaState.year = Number(yearBtn.dataset.gbYear);
    renderGala();
    return;
  }

  const voteBtn = e.target.closest("[data-vote]");
  if (!voteBtn || !galaState.data?.voting) return;
  const cat = AWARD_CATEGORIES.find((c) => c.key === voteBtn.dataset.category);
  const nominee = galaState.data.nominees.find((n) => n.id === voteBtn.dataset.vote);
  const name = nominee?.partner ? `${nominee.player?.full_name} & ${nominee.partner.full_name}` : nominee?.player?.full_name;
  if (!confirm(`¿Votar por ${name} en «${cat?.name}»?\nTu voto es secreto y definitivo.`)) return;

  voteBtn.disabled = true;
  try {
    await castVote(galaState.data.voting.id, voteBtn.dataset.category, voteBtn.dataset.vote);
    vibrate([15, 40, 15]);
    galaToast(`Voto registrado · ${cat?.name}`);
    await loadGala(); // refresco: marca tu elección y avanza el progreso
  } catch (err) {
    galaToast(err.message, true);
    voteBtn.disabled = false;
    loadGala();
  }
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
    else $("#stat-pct").innerHTML = `<span class="status-badge">Pretemporada</span>`;
    const streak = $("#stat-streak");
    if (me?.streak) streak.textContent = me.streak > 0 ? `${me.streak}V` : `${Math.abs(me.streak)}D`;
    else streak.innerHTML = `<span class="status-badge">${played ? "Sin racha" : "Pretemporada"}</span>`;
    streak.classList.toggle("is-hot", Boolean(me && me.streak >= 2));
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
}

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

  // Monster DYP: el organizador (o un admin) sortea rondas y finaliza
  const canOrganize = isDyp && c.status === "active" && (c.created_by === meId || isAdmin(state.profile));
  $("#td-dyp-controls").classList.toggle("hidden", !canOrganize);
  if (canOrganize) {
    const open = matches.filter((m) => m.status === "scheduled" || m.status === "pending").length;
    $("#btn-dyp-round").disabled = open > 0;
    $("#td-dyp-hint").textContent = open > 0
      ? `${open === 1 ? "Queda 1 partido" : `Quedan ${open} partidos`} de la ronda ${details.totalRounds} por jugar o confirmar antes del siguiente sorteo.`
      : `Antes de cada ronda se pasa lista y se sortean parejas entre los presentes. Ronda siguiente: ${details.totalRounds + 1}.`;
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
  league: "Todos contra todos por jornadas. Mínimo 3 participantes. Victoria = 3 pts.",
  knockout: "Cuadro de llaves con 4, 8 o 16 participantes. El ganador avanza automáticamente.",
  dyp: "Draw Your Partner: inscripción individual; en cada ronda se pasa lista y se sortean las parejas. Mínimo 4.",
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
  // Monster DYP: siempre Doubles con parejas sorteadas → no se elige modalidad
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

  btn.disabled = true;
  btn.textContent = "Creando…";
  setCreateMessage("");
  try {
    const id = cr.format === FORMATS.DYP
      ? await createDypTournament({ name: $("#tm-name").value, goalLimit: cr.goals, players })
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

  if (action === "open-awards") {
    const year = Number($("#adm-award-year")?.value);
    if (!confirm(`¿Abrir la votación Golden Ball ${year}?\nSe calcularán los nominados con los partidos terminados de ${year} y todos los alumnos podrán votar.`)) return;
    runAdminAction(btn, async () => {
      const res = await openAwardSeason(year);
      adminMessage(`Votación Golden Ball ${res.year} abierta con ${res.nominees} nominados en total.`);
      afterAdminChange();
    });
  }

  if (action === "close-awards") {
    if (!confirm("¿Cerrar las votaciones y publicar la gala?\nSe contarán los votos, se proclamarán los ganadores y la edición quedará congelada.")) return;
    runAdminAction(btn, async () => {
      const res = await closeAndTallyAwards(btn.dataset.id);
      adminMessage(`Gala publicada: ${res?.winners ?? 0} premios entregados. Ya está visible en la pestaña Golden Ball.`);
      afterAdminChange();
    });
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
  applyModality(state.setup.modality);
  applyGoals(state.setup.maxGoals);
  applySeries(state.setup.series);
}

/** Modalidad real para ELO: DYP juega y puntúa como Doubles (2v2). */
const setupModality = () => (state.setup.modality === "dyp" ? MODALITY.DOUBLES : state.setup.modality);
const isDypSetup = () => state.setup.modality === "dyp";

function fillSelects() {
  const field = eloField(setupModality());
  const options = state.setup.players
    .map((p) => {
      const nick = p.nickname ? ` “${p.nickname}”` : "";
      return `<option value="${p.id}">${escapeHTML(p.full_name)}${escapeHTML(nick)} · ${fmt(p[field])}</option>`;
    })
    .join("");

  Object.values(selects).forEach((s) => {
    const keep = s.value;
    s.innerHTML = `<option value="">Elegir jugador…</option>${options}`;
    s.value = playerById(keep) ? keep : "";
    s.disabled = false;
  });
}

const MODALITY_HINTS = {
  "1v1": "Singles (1v1): suma a tu ELO individual.",
  "2v2": "Doubles (2v2): eliges a las cuatro personas. Suma a ELO Doubles.",
  dyp: "DYP (Draw Your Partner): eliges al rival; la ruleta sortea los compañeros entre los presentes. Suma a ELO Doubles.",
};

function applyModality(modality) {
  state.setup.modality = modality;
  pressInGroup($$("[data-modality]"), (b) => b.dataset.modality === modality);
  const doubles = modality === MODALITY.DOUBLES;
  const dyp = modality === "dyp";
  $$(".slot-doubles").forEach((el) => el.classList.toggle("hidden", !doubles));
  $("#teams-grid").classList.toggle("hidden", dyp);
  $("#dyp-block").classList.toggle("hidden", !dyp);
  $("#modality-hint").textContent = MODALITY_HINTS[modality];
  if (!doubles) {
    selects.a2.value = "";
    selects.b2.value = "";
  }
  if (state.setup.players.length) fillSelects(); // actualiza el ELO mostrado (singles/doubles)
  if (dyp) renderDypSetup();
  updateSetupState();
}

function applyGoals(goals) {
  state.setup.maxGoals = goals;
  pressInGroup($$("[data-goals]"), (b) => Number(b.dataset.goals) === goals);
}

const SERIES_HINTS = {
  single: "Un solo set. Elige la meta de goles.",
  bo3: "Gana quien se lleve 2 sets. Cada set a 5 goles.",
  bo5: "Gana quien se lleve 3 sets. Cada set a 5 goles.",
};

function applySeries(series) {
  state.setup.series = series;
  pressInGroup($$("[data-series]"), (b) => b.dataset.series === series);
  $("#series-hint").textContent = SERIES_HINTS[series];
  $("#goals-block").classList.toggle("hidden", series !== "single");
  requestAnimationFrame(syncAllIndicators);
}

/* ---------- DYP en el setup: Retador (tú) vs Retado + pase de lista ---------- */
function renderDypSetup() {
  const me = playerById(state.user?.id);
  $("#dyp-captain-a").innerHTML = me
    ? `${renderAvatarBadge(me, 38)}<span>${escapeHTML(me.full_name)}</span>`
    : `<span class="status-badge">Tu perfil no está en la lista</span>`;

  const rivalSel = $("#sel-dyp-rival");
  const keep = rivalSel.value;
  rivalSel.innerHTML = `<option value="">Elegir rival…</option>` + state.setup.players
    .filter((p) => p.id !== state.user?.id)
    .map((p) => `<option value="${p.id}">${escapeHTML(p.full_name)}${p.nickname ? ` “${escapeHTML(p.nickname)}”` : ""} · ${fmt(p.elo_doubles)}</option>`)
    .join("");
  rivalSel.value = playerById(keep) ? keep : "";

  // Capitanes siempre presentes
  const present = state.setup.dypPresent;
  if (me) present.add(me.id);
  if (rivalSel.value) present.add(rivalSel.value);
  updateDypPresentSummary();
}

function updateDypPresentSummary() {
  const n = state.setup.dypPresent.size;
  const count = $("#dyp-present-count");
  count.textContent = n;
  count.classList.toggle("is-ready", n >= DYP_MIN_PLAYERS);
  $("#dyp-present-hint").textContent = n >= DYP_MIN_PLAYERS
    ? `${n} en la mesa · ${n - 2} entran en la ruleta`
    : `Marca quién está presente (mínimo ${DYP_MIN_PLAYERS}; faltan ${DYP_MIN_PLAYERS - n})`;
}

$("#sel-dyp-rival").addEventListener("change", (e) => {
  // El retado anterior deja de estar marcado automáticamente
  [...state.setup.dypPresent].forEach((id) => {
    if (id !== state.user?.id && id === e.target.dataset.prev) state.setup.dypPresent.delete(id);
  });
  if (e.target.value) state.setup.dypPresent.add(e.target.value);
  e.target.dataset.prev = e.target.value;
  setSetupMessage("");
  updateDypPresentSummary();
  updateSetupState();
});

$("#btn-checkin").addEventListener("click", () => {
  const rivalId = $("#sel-dyp-rival").value;
  if (!rivalId) {
    setSetupMessage("Primero elige a quién retas (Equipo B).");
    return;
  }
  const locked = [state.user?.id, rivalId].filter(Boolean);
  openCheckin({
    title: "Pase de Lista",
    sub: "Marca solo a quienes están físicamente en la mesa. La ruleta no sortea a jugadores ausentes.",
    players: state.setup.players,
    selected: new Set([...state.setup.dypPresent, ...locked]),
    locked,
    lockedLabel: { [state.user?.id]: "Retador", [rivalId]: "Retado" },
    min: DYP_MIN_PLAYERS,
    confirmLabel: "Confirmar presentes",
    onConfirm: (ids) => {
      state.setup.dypPresent = new Set(ids);
      updateDypPresentSummary();
      updateSetupState();
    },
  });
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

  // DYP: se valida rival + presentes; el ELO en juego se conoce tras la ruleta
  if (isDypSetup()) {
    const ok = Boolean($("#sel-dyp-rival").value) && state.setup.dypPresent.size >= DYP_MIN_PLAYERS && Boolean(playerById(state.user?.id));
    $("#btn-start-match").disabled = !ok;
    $("#btn-start-match").textContent = "Ir a la Ruleta DYP";
    $("#elo-preview").classList.add("hidden");
    return;
  }
  $("#btn-start-match").textContent = "Iniciar Marcador";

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
  $("#btn-start-match").disabled = !result.ok;

  const preview = $("#elo-preview");
  if (!result.ok) {
    preview.classList.add("hidden");
    return;
  }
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
  if (isDypSetup()) {
    openDypRoulette();
    return;
  }
  const result = validateSetup();
  if (!result.ok) {
    setSetupMessage(result.reason);
    return;
  }
  startMatch({
    modality: state.setup.modality,
    maxGoals: state.setup.series === "single" ? state.setup.maxGoals : 5,
    series: state.setup.series,
    teamA: result.teamA,
    teamB: result.teamB,
  });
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
   RULETA DYP · Giro 1: compañero del Retador · Giro 2: compañero del Rival
   ========================================================= */
let roulette = null;

function dypSlot(el, player, captain = false) {
  el.classList.toggle("is-filled", Boolean(player) && !captain);
  el.innerHTML = player
    ? `${renderAvatarBadge(player, 34)}<span>${escapeHTML(player.full_name)}</span>`
    : `<span class="dyp-q">?</span><span>${el.id === "dyp-a2" ? "Compañero del Retador" : "Compañero del Rival"}</span>`;
}

function renderDypBoard() {
  const d = state.dyp;
  dypSlot($("#dyp-a1"), d.captainA, true);
  dypSlot($("#dyp-b1"), d.captainB, true);
  dypSlot($("#dyp-a2"), d.partnerA);
  dypSlot($("#dyp-b2"), d.partnerB);

  const done = d.partnerA && d.partnerB;
  const spinning = roulette?.spinning;
  $("#btn-spin").classList.toggle("hidden", Boolean(done));
  $("#btn-spin").disabled = Boolean(spinning);
  $("#btn-spin").textContent = d.partnerA ? "Giro 2 · Compañero del Rival" : "Giro 1 · Compañero del Retador";
  $("#btn-dyp-go").classList.toggle("hidden", !done);
  $("#btn-dyp-repeat").classList.toggle("hidden", !(d.partnerA || d.partnerB) || spinning);

  // La ruleta solo contiene a quienes aún no tienen pareja
  const pool = d.pool.filter((p) => p.id !== d.partnerA?.id && p.id !== d.partnerB?.id);
  if (!spinning && !done) roulette.setPlayers(pool.map((p) => ({ id: p.id, label: shortName(p) })));
}

function openDypRoulette() {
  const me = playerById(state.user?.id);
  const rival = playerById($("#sel-dyp-rival").value);
  const pool = [...state.setup.dypPresent]
    .filter((id) => id !== me?.id && id !== rival?.id)
    .map(playerById)
    .filter(Boolean);
  if (!me || !rival || pool.length < 2) {
    setSetupMessage(`Se necesitan al menos ${DYP_MIN_PLAYERS} jugadores presentes (tú, tu rival y 2 más).`);
    return;
  }
  state.dyp = { captainA: me, captainB: rival, pool, partnerA: null, partnerB: null };
  showView("dyp");
  roulette ||= new DypRoulette($("#dyp-wheel"));
  requestAnimationFrame(() => {
    roulette.resize();
    $("#dyp-status").textContent = `${pool.length} jugadores en la ruleta · Giro 1`;
    $("#dyp-status").classList.remove("is-result");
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
  if (!d || roulette.spinning) return;
  const giroA = !d.partnerA;
  $("#dyp-status").classList.remove("is-result");
  $("#dyp-status").textContent = giroA ? "Girando · Compañero del Retador…" : "Girando · Compañero del Rival…";
  $("#btn-spin").disabled = true;
  $("#btn-dyp-repeat").classList.add("hidden");

  const options = roulette.players;
  const index = await roulette.spin(secureRandomInt(options.length));
  const chosen = playerById(options[index]?.id);
  if (!chosen) return;
  vibrate([30, 50, 30]);
  if (giroA) d.partnerA = chosen; else d.partnerB = chosen;
  $("#dyp-status").textContent = giroA
    ? `${shortName(chosen)} juega con ${shortName(d.captainA)} (Equipo A)`
    : `${shortName(chosen)} juega con ${shortName(d.captainB)} (Equipo B)`;
  $("#dyp-status").classList.add("is-result");
  // Pausa breve para leer el resultado antes de reconfigurar la ruleta
  setTimeout(renderDypBoard, giroA ? 900 : 0);
});

$("#btn-dyp-repeat").addEventListener("click", () => {
  const d = state.dyp;
  if (!d || roulette.spinning) return;
  d.partnerA = null;
  d.partnerB = null;
  $("#dyp-status").textContent = "Sorteo reiniciado · Giro 1";
  $("#dyp-status").classList.remove("is-result");
  renderDypBoard();
});

$("#btn-dyp-go").addEventListener("click", () => {
  const d = state.dyp;
  if (!d?.partnerA || !d?.partnerB) return;
  const lineup = exportLineup(d);
  state.dyp = null;
  startMatch({
    modality: lineup.modality,
    maxGoals: state.setup.series === "single" ? state.setup.maxGoals : 5,
    series: state.setup.series,
    teamA: lineup.teamA,
    teamB: lineup.teamB,
    isDyp: true,
  });
});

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

function startMatch({ modality, maxGoals, teamA, teamB, competition = null, series = "single", isDyp = false }) {
  // Se guarda una copia "congelada" de los perfiles con su ELO al iniciar
  const snap = (p) => ({
    id: p.id,
    username: p.username,
    full_name: p.full_name,
    nickname: p.nickname,
    avatar: p.avatar || DEFAULT_AVATAR,
    avatar_url: p.avatar_url || null,
    equipped_title: p.equipped_title || null,
    equipped_frame: p.equipped_frame || null,
    equipped_emote: p.equipped_emote || null,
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
    teamA: teamA.map(snap),
    teamB: teamB.map(snap),
    goalsLog: [],
    startedAt: new Date().toISOString(),
    finishedAt: null,
    // Partido de torneo: { id, matchId, name, label, entryA, entryB } (null en amistosos)
    competition,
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
  $("#sb-name-a").textContent = teamNames(m.teamA);
  $("#sb-name-b").textContent = teamNames(m.teamB);
  $("#sb-figs-a").innerHTML = m.teamA.map((p) => renderAvatarBadge(p, 40)).join("");
  $("#sb-figs-b").innerHTML = m.teamB.map((p) => renderAvatarBadge(p, 40)).join("");
  $("#sb-target").textContent = m.series && m.series !== "single"
    ? `${SERIES_FORMATS[m.series].label} · sets a ${m.maxGoals}`
    : `A ${m.maxGoals} goles`;
  $("#sb-modality").textContent = m.isDyp ? "DYP · Doubles" : (MODALITY_LABELS[m.modality] || m.modality);
  $("#sb-rank-a").innerHTML = "";
  $("#sb-rank-b").innerHTML = "";
  loadScoreboardRanks();

  const band = $("#sb-competition");
  if (m.competition) {
    band.textContent = `🏆 ${m.competition.name} · ${m.competition.label}`;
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
  const done = s.sets.filter(([a, b]) => a >= m.maxGoals || b >= m.maxGoals);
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

  // SET POINT / MATCH POINT: un equipo (o ambos) a un gol de cerrar el set
  const live = !finished && !paused;
  const mpA = live && scoreOf("A") === m.maxGoals - 1;
  const mpB = live && scoreOf("B") === m.maxGoals - 1;
  const s = seriesOf();
  const toWin = SERIES_FORMATS[m.series].setsToWin;
  const isMatchPoint = (t) => s.setsWon[t] === toWin - 1; // ganar este set gana la serie
  const label = (t) => (isMatchPoint(t) ? "Match Point" : "Set Point");
  const mp = $("#sb-matchpoint");
  mp.classList.toggle("hidden", !(mpA || mpB));
  mp.classList.toggle("is-both", mpA && mpB);
  mp.textContent = mpA && mpB
    ? `${isMatchPoint("A") || isMatchPoint("B") ? "Match Point" : "Set Point"} · ¡Gol de oro!`
    : mpA ? `${label("A")} · Equipo A` : mpB ? `${label("B")} · Equipo B` : "";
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

/** Badges de rango (en la modalidad del partido) bajo los nombres del marcador. */
async function loadScoreboardRanks() {
  const m = state.match;
  if (!m) return;
  const req = nextRequest("sb-ranks");
  try {
    const rows = await fetchRankings(m.modality === MODALITY.DOUBLES ? "doubles" : "singles");
    if (!isLatest("sb-ranks", req) || state.match !== m) return;
    const byId = Object.fromEntries(rows.map((r) => [r.id, r.rank]));
    $("#sb-rank-a").innerHTML = m.teamA.map((p) => renderRankBadge(byId[p.id])).join("");
    $("#sb-rank-b").innerHTML = m.teamB.map((p) => renderRankBadge(byId[p.id])).join("");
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
    shotType === "own_goal" ? "Own Goal · ¿quién del equipo rival lo hizo?" : "¿Quién lo metió?";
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
    stopTimer();
    renderTimer();
    openFinishModal();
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
  $("#finish-emote").innerHTML = showoff ? renderEmote(showoff.equipped_emote, showoff.full_name) : "";

  $("#finish-actions").classList.remove("hidden");
  $("#finish-pending").classList.add("hidden");

  const changes = previewPlayerChanges({ modality: m.modality, teamA: m.teamA, teamB: m.teamB, winner });
  const byId = Object.fromEntries([...m.teamA, ...m.teamB].map((p) => [p.id, p]));
  $("#finish-elo").innerHTML = changes.map((c) => `
    <li>
      <span class="finish-who">${renderAvatarBadge(byId[c.id], 32)}<span>${escapeHTML(shortName(byId[c.id]))} <span class="muted">(${c.team})</span></span></span>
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

  try {
    const result = await saveFinishedMatch({
      modality: m.modality,
      maxGoals: m.maxGoals,
      teamA: m.teamA,
      teamB: m.teamB,
      scoreA: isSeries ? s.setsWon.A : s.current.A,
      scoreB: isSeries ? s.setsWon.B : s.current.B,
      goalsLog: m.goalsLog,
      startedAt: m.startedAt,
      competitionMatchId: m.competition?.matchId || null,
      seriesFormat: m.series || "single",
      setScores: s.sets,
      isDyp: m.isDyp,
    });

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
    } else {
      // Amistoso: vuelve al panel con perfil, temporada y feed recargados
      await backToDashboard({ panel: "panel-play" });
      showToast(`Partido guardado · ${eloText}`);
    }
    $("#specialists").innerHTML = "";
  } catch (err) {
    msg.textContent = err.message;
    msg.classList.remove("hidden");
    saveBtn.disabled = false;
    saveBtn.textContent = "Reintentar guardado";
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

$("#form-quicksign").addEventListener("submit", async (e) => {
  e.preventDefault();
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

function abandonMatch() {
  const m = state.match;
  if (m && m.goalsLog.length && !confirm("¿Salir del partido? El marcador no se guardará.")) return;
  const competitionId = m?.competition?.id || null;
  clearLiveMatch();
  state.match = null;
  stopTimer();
  releaseWakeLock();
  closeShotModal();
  closeModal("#finish-modal");
  closeModal("#set-break");
  if (competitionId) openTournament(competitionId);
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
  "dyp-back": () => {
    if (roulette?.spinning) return;
    state.dyp = null;
    showView("setup");
  },
  "close-quicksign": () => closeModal("#quicksign-modal"),
  "ci-all": () => {
    state.checkin.players.forEach((p) => state.checkin.selected.add(p.id));
    renderCheckin();
  },
  "ci-clear": () => {
    state.checkin.selected = new Set(state.checkin.locked);
    renderCheckin();
  },
  "dyp-draw-round": () => {
    const details = state.tournament.details;
    if (!details) return;
    const players = details.entries.map((e) => e.players[0]).filter(Boolean);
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
    if (!details || !confirm("¿Finalizar el Monster DYP?\nSe coronará al líder individual y los partidos sin jugar quedarán como «No disputado».")) return;
    try {
      await finishDypTournament(details.competition.id);
      showTournamentToast("Monster DYP finalizado. ¡Felicidades al campeón!");
      await refreshTournament();
    } catch (err) {
      showTournamentToast(err.message);
    }
  },
};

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
   Sesión
   ========================================================= */
// No se hacen llamadas await a Supabase dentro del callback (recomendación del SDK):
// se difieren con setTimeout para evitar bloqueos.
supabase.auth.onAuthStateChange((event, session) => {
  setTimeout(() => {
    if (state.busy) return;
    if (event === "SIGNED_OUT" || !session) {
      leaveDashboard();
      return;
    }
    if (event === "INITIAL_SESSION" || event === "SIGNED_IN") {
      if (state.user?.id === session.user.id) return; // ya estamos dentro
      enterDashboard(session.user);
    }
  }, 0);
});
