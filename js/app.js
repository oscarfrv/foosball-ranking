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
} from "./matchEngine.js";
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
    modality: MODALITY.SINGLES,
    maxGoals: 5,
    players: [],
  },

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
  $("#welcome-nickname").textContent = profile.nickname ? `“${profile.nickname}”` : `@${profile.username}`;
  $("#stat-combined").textContent = fmt(combinedElo(profile));
  $("#stat-singles").textContent = fmt(profile.elo_singles);
  $("#stat-doubles").textContent = fmt(profile.elo_doubles);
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
}

function leaveDashboard() {
  const wasInside = Boolean(state.user) || !views.loading.classList.contains("hidden");
  stopTimer();
  releaseWakeLock();
  closeModal("#shot-modal");
  closeModal("#finish-modal");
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
  loadSeasonStats();
  loadFeed($("#play-recent"), 5, "play-feed");
  loadNextMatch();
  loadGalaBanner();
}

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
    $("#stat-position").textContent = me && me.played ? `#${me.position} de ${rows.length} en el ranking` : "Sin clasificar";
    $("#welcome-rank").innerHTML = renderRankBadge(me?.rank, { size: "md", showPercentile: true });
    $("#stat-played").textContent = me ? me.played : 0;
    $("#stat-record").textContent = me ? `${me.wins}-${me.losses}` : "0-0";
    $("#stat-pct").textContent = me && me.played ? `${me.winPct}%` : "—";
    const streak = $("#stat-streak");
    streak.textContent = !me || !me.streak ? "—" : me.streak > 0 ? `${me.streak}V` : `${Math.abs(me.streak)}D`;
    streak.classList.toggle("is-hot", Boolean(me && me.streak >= 2));
  } catch {
    if (isLatest("season", req)) $("#stat-position").textContent = "Posición: —";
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
  const isSeason = c.kind === "season";

  $("#td-title").textContent = c.name;
  $("#td-meta").innerHTML = `
    ${isSeason ? `<span class="chip chip-season">★ Liga Oficial</span>` : `<span class="chip chip-mode">${FORMAT_LABELS[c.format] || c.format}</span>`}
    <span class="chip chip-cold">${MODALITY_LABELS[c.modality] || c.modality}</span>
    <span class="chip chip-cold">A ${c.max_goals} goles</span>
    <span class="chip ${c.status === "finished" ? "chip-gold" : "chip-win"}">${c.status === "finished" ? "Finalizado" : "En juego"}</span>
    <span class="chip chip-cold">${details.entries.length} ${c.modality === MODALITY.DOUBLES ? "parejas" : "jugadores"}</span>`;

  $("#td-progress").innerHTML = `
    <span class="tc-progress${c.status === "finished" ? " is-finished" : ""}" aria-label="${done} de ${matches.length} partidos jugados">
      <span class="tc-bar"><span style="width:${pct}%"></span></span>
      <span class="tc-count">${done}/${matches.length} partidos</span>
    </span>`;

  renderChampionBanner($("#td-champion"), details);

  $("#td-tab-standings").textContent = isLeague ? "Tabla de Posiciones" : "Cuadro de Llaves";
  $("#td-tab-fixtures").textContent = isLeague ? "Jornadas" : "Partidos / Fixture";
  requestAnimationFrame(syncAllIndicators);

  if (isLeague) {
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
  const label = c.format === FORMATS.LEAGUE ? `Jornada ${m.round}` : roundLabel(m.round, details.totalRounds);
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
    const id = await createTournament({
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
  applyModality(state.setup.modality);
  applyGoals(state.setup.maxGoals);
}

function fillSelects() {
  const field = eloField(state.setup.modality);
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

function applyModality(modality) {
  state.setup.modality = modality;
  pressInGroup($$("[data-modality]"), (b) => b.dataset.modality === modality);
  const doubles = modality === MODALITY.DOUBLES;
  $$(".slot-doubles").forEach((el) => el.classList.toggle("hidden", !doubles));
  if (!doubles) {
    selects.a2.value = "";
    selects.b2.value = "";
  }
  if (state.setup.players.length) fillSelects(); // actualiza el ELO mostrado (singles/doubles)
  updateSetupState();
}

function applyGoals(goals) {
  state.setup.maxGoals = goals;
  pressInGroup($$("[data-goals]"), (b) => Number(b.dataset.goals) === goals);
}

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
Object.values(selects).forEach((s) => s.addEventListener("change", () => {
  setSetupMessage("");
  updateSetupState();
}));

setupForm.addEventListener("submit", (e) => {
  e.preventDefault();
  const result = validateSetup();
  if (!result.ok) {
    setSetupMessage(result.reason);
    return;
  }
  startMatch({
    modality: state.setup.modality,
    maxGoals: state.setup.maxGoals,
    teamA: result.teamA,
    teamB: result.teamB,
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

function scoreOf(team) {
  return state.match ? state.match.goalsLog.filter((g) => g.team === team).length : 0;
}

function winnerOf() {
  const m = state.match;
  if (!m) return null;
  if (scoreOf("A") >= m.maxGoals) return "A";
  if (scoreOf("B") >= m.maxGoals) return "B";
  return null;
}

function startMatch({ modality, maxGoals, teamA, teamB, competition = null }) {
  // Se guarda una copia "congelada" de los perfiles con su ELO al iniciar
  const snap = (p) => ({
    id: p.id,
    username: p.username,
    full_name: p.full_name,
    nickname: p.nickname,
    avatar: p.avatar || DEFAULT_AVATAR,
    avatar_url: p.avatar_url || null,
    elo_singles: p.elo_singles,
    elo_doubles: p.elo_doubles,
  });
  state.match = {
    modality,
    maxGoals,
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
  $("#sb-target").textContent = `A ${m.maxGoals} goles`;
  $("#sb-modality").textContent = MODALITY_LABELS[m.modality] || m.modality;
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
}

function renderScoreboard({ bump = null } = {}) {
  const m = state.match;
  if (!m) return;
  $("#sb-score-a").textContent = scoreOf("A");
  $("#sb-score-b").textContent = scoreOf("B");

  const finished = Boolean(winnerOf());
  $$("[data-goal]").forEach((btn) => (btn.disabled = finished));
  $("#btn-undo-goal").disabled = m.goalsLog.length === 0;

  const last = m.goalsLog[m.goalsLog.length - 1];
  if (last) {
    const scorer = [...m.teamA, ...m.teamB].find((p) => p.id === last.scored_by);
    $("#sb-last-goal").textContent =
      `Gol #${m.goalsLog.length} · Equipo ${last.team} · ${SHOT_LABELS[last.shot_type]} · ${shortName(scorer)}`;
  } else {
    $("#sb-last-goal").textContent = "Saque inicial · ¡a jugar!";
  }

  // MATCH POINT: un equipo (o ambos) a un gol de la meta
  const mpA = !finished && scoreOf("A") === m.maxGoals - 1;
  const mpB = !finished && scoreOf("B") === m.maxGoals - 1;
  const mp = $("#sb-matchpoint");
  mp.classList.toggle("hidden", !(mpA || mpB));
  mp.classList.toggle("is-both", mpA && mpB);
  mp.textContent = mpA && mpB ? "Match Point · ¡Gol de oro!" : mpA ? "Match Point · Equipo A" : mpB ? "Match Point · Equipo B" : "";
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
  if (!state.match || winnerOf()) return;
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
  if (!pending || !m || winnerOf()) return;

  m.goalsLog.push({
    team: pending.team,
    scored_by: scorerId,
    shot_type: pending.shot_type,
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
  }
}

function undoLastGoal() {
  const m = state.match;
  if (!m || !m.goalsLog.length) return;
  const wasFinished = Boolean(winnerOf());
  m.goalsLog.pop();
  vibrate(10);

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
  $("#finish-score").textContent = `${scoreOf("A")} – ${scoreOf("B")}`;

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
  saveBtn.textContent = "Guardar partido";
  openModal("#finish-modal");
}

async function saveMatch() {
  const m = state.match;
  if (!m || !winnerOf() || state.saving) return;

  const saveBtn = $("#btn-save-match");
  const msg = $("#finish-message");
  state.saving = true;
  saveBtn.disabled = true;
  saveBtn.textContent = "Guardando…";
  msg.classList.add("hidden");

  try {
    const result = await saveFinishedMatch({
      modality: m.modality,
      maxGoals: m.maxGoals,
      teamA: m.teamA,
      teamB: m.teamB,
      scoreA: scoreOf("A"),
      scoreB: scoreOf("B"),
      goalsLog: m.goalsLog,
      startedAt: m.startedAt,
      competitionMatchId: m.competition?.matchId || null,
    });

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
