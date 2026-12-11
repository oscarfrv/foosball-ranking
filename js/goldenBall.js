import { supabase } from "./supabaseClient.js?v=8.1";
import { renderAvatar, renderAvatarBadge } from "./avatarRenderer.js?v=8.1";
import { fetchProfilesMap, fetchRankings } from "./rankings.js?v=8.1";
import { renderRankBadge } from "./skillRanks.js?v=8.1";
import { TROPHIES, renderTrophySVG, miniTrophy, openLayer, closeLayer, registerCeremony } from "./trophies.js?v=8.1";

/* =========================================================
   Golden Ball · Gala semestral de FOOSLEAGUE
   - Boleta única: Top 3 (5-3-1) en las 6 categorías, obligatoria completa
   - Puntajes secretos hasta el cierre (los valida y guarda el servidor)
   - Altar de campeones vigentes y archivo de galas anteriores
   ========================================================= */

export const AWARD_CATEGORIES = Object.freeze([
  { key: "golden_ball", numeral: "I", name: "Balón de Oro", subtitle: "Mejor jugador del semestre", min: 4 },
  { key: "golden_boy", numeral: "II", name: "Golden Boy", subtitle: "Mejor novato del semestre", min: 4 },
  { key: "best_offensive", numeral: "III", name: "Best Offensive", subtitle: "Mejor jugador ofensivo", min: 4 },
  { key: "best_defensive", numeral: "IV", name: "Best Defensive", subtitle: "Mejor jugador defensivo", min: 4 },
  { key: "best_doubles_team", numeral: "V", name: "Best Doubles Team", subtitle: "Mejor dupla del semestre", min: 3 },
  { key: "rising_star", numeral: "VI", name: "Rising Star", subtitle: "Jugador revelación", min: 4 },
]);
export const DUO = "best_doubles_team";
export const RANK_LABELS = Object.freeze(["🥇 1º (+5 PTS)", "🥈 2º (+3 PTS)", "🥉 3º (+1 PT)"]);
const MEDALS = ["🥇", "🥈", "🥉"];
// Premio que solo existió en las galas anuales anteriores a la V8
const LEGACY_NAMES = { best_goalkeeper: "Best Goalkeeper" };

/* ---------- Utilidades ---------- */

function escapeHTML(value) {
  return String(value ?? "").replace(/[&<>"']/g, (c) => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]
  ));
}

const NEEDS_V8 = ["PGRST202", "PGRST204", "PGRST205", "42P01", "42703"];

function friendlyGalaError(error, fallback) {
  const msg = error?.message || "";
  const map = {
    incomplete_ballot_all_categories_required: "Tu boleta está incompleta: elige tu Top 3 en las 6 categorías.",
    already_voted: "Ya enviaste tu boleta de esta gala.",
    voting_closed: "La votación ya está cerrada.",
    invalid_nominee: "Los nominados cambiaron. Revisa tu boleta e inténtalo de nuevo.",
    self_vote_not_allowed: "No puedes votarte a ti mismo en una categoría individual.",
    not_the_winner: "Solo quien ganó el premio puede subir esta foto.",
    not_reigning: "Solo los campeones de la última gala pueden cambiar su foto.",
    invalid_photo: "Esa foto no es válida. Elige otra.",
    not_authenticated: "Tu sesión expiró. Vuelve a iniciar sesión.",
  };
  const key = Object.keys(map).find((k) => msg.includes(k));
  if (key) return new Error(map[key]);
  if (NEEDS_V8.includes(error?.code)) return new Error("Falta ejecutar supabase/update_v8.sql en Supabase.");
  return new Error(fallback);
}

const firstName = (p) => p?.nickname || String(p?.full_name || "").split(/\s+/)[0] || "Jugador";

/** Nombre de un nominado o ganador (una persona o la dupla completa). */
export function nomineeName(n, { short = false } = {}) {
  const name = (p) => (short ? firstName(p) : p?.full_name || "Jugador");
  const mate = n.partner ? name(n.partner) : n.partner_guest_name;
  return mate ? `${name(n.player)} & ${mate}` : name(n.player);
}

/** Avatar de un compañero externo (sin cuenta): monograma dorado. */
export function guestMonogram(name, size = 44) {
  const words = String(name || "").replace(/\(.*?\)/g, "").trim().split(/\s+/).filter(Boolean);
  const initials = [words[0], words.length > 1 ? words[words.length - 1] : ""].map((w) => (w ? Array.from(w)[0] : "")).join("").toUpperCase();
  return `<span class="gx-guest" style="--fig-size:${size}px" aria-hidden="true">${escapeHTML(initials || "✦")}</span>`;
}

export function nomineeFigures(n, size) {
  return renderAvatarBadge(n.player, size)
    + (n.partner ? renderAvatarBadge(n.partner, size) : n.partner_guest_name ? guestMonogram(n.partner_guest_name, size) : "");
}

export const emptyBallot = () => Object.fromEntries(AWARD_CATEGORIES.map((c) => [c.key, [null, null, null]]));
export const isCategoryReady = (picks) => Array.isArray(picks) && picks.length === 3 && picks.every(Boolean);

/* =========================================================
   DATOS
   ========================================================= */

/** Temporada en votación y si el usuario ya votó (para el banner global). */
export async function fetchGalaStatus(userId) {
  const { data, error } = await supabase.from("award_seasons").select("id, season_label").eq("status", "voting").limit(1);
  if (error) throw error;
  const season = data?.[0] || null;
  if (!season || !userId) return { season, voted: false };
  const votes = await supabase.from("award_votes").select("id").eq("season_id", season.id).eq("voter_id", userId).limit(1);
  if (votes.error) throw votes.error;
  return { season, voted: Boolean(votes.data?.length) };
}

/** Estado completo de la gala. */
export async function fetchGala(userId) {
  const { data, error } = await supabase
    .from("award_seasons")
    .select("id, year, period_term, season_label, status, opened_at, closed_at")
    .order("opened_at", { ascending: false });
  if (error) throw friendlyGalaError(error, "No se pudo cargar la gala.");

  const seasons = data || [];
  const voting = seasons.find((s) => s.status === "voting") || null;
  const setup = seasons.find((s) => s.status === "setup") || null;
  const closed = seasons.filter((s) => s.status === "closed").sort((a, b) => Date.parse(b.closed_at || 0) - Date.parse(a.closed_at || 0));

  const [profiles, ranking, nomineesRes, votesRes, winnersRes] = await Promise.all([
    fetchProfilesMap(),
    voting ? fetchRankings("combined").catch(() => []) : [],
    voting
      ? supabase.from("award_nominees").select("id, category, profile_id, partner_profile_id, partner_guest_name").eq("season_id", voting.id)
      : { data: [] },
    voting && userId
      ? supabase.from("award_votes").select("category, rank_1_nominee_id, rank_2_nominee_id, rank_3_nominee_id").eq("season_id", voting.id).eq("voter_id", userId)
      : { data: [] },
    closed.length
      ? supabase.from("award_winners").select("id, season_id, category, winner_profile_id, partner_profile_id, partner_guest_name, total_points, photo_url").in("season_id", closed.map((s) => s.id))
      : { data: [] },
  ]);
  const err = nomineesRes.error || votesRes.error || winnersRes.error;
  if (err) throw friendlyGalaError(err, "No se pudo cargar la gala.");

  const rankById = Object.fromEntries(ranking.map((r) => [r.id, r]));
  const person = (id) => (id && profiles[id] ? { ...profiles[id], rankInfo: rankById[id] || null } : null);
  const nominees = (nomineesRes.data || []).map((n) => ({ ...n, player: person(n.profile_id), partner: person(n.partner_profile_id) }));
  // Orden neutral y estable: alfabético (no insinúa quién va ganando)
  nominees.sort((a, b) => nomineeName(a).localeCompare(nomineeName(b), "es"));

  const myVotes = votesRes.data?.length
    ? Object.fromEntries(votesRes.data.map((v) => [v.category, [v.rank_1_nominee_id, v.rank_2_nominee_id, v.rank_3_nominee_id]]))
    : null;

  const winnersBySeason = {};
  (winnersRes.data || []).forEach((w) => {
    (winnersBySeason[w.season_id] ||= []).push({ ...w, player: profiles[w.winner_profile_id], partner: profiles[w.partner_profile_id] || null });
  });
  return { voting, setup, closed, nominees, myVotes, winnersBySeason };
}

export async function submitBallot(seasonId, ballot) {
  const { error } = await supabase.rpc("submit_full_award_ballot", { p_season_id: seasonId, p_ballot: ballot });
  if (error) throw friendlyGalaError(error, "No se pudo enviar tu boleta. Tus elecciones siguen aquí; inténtalo de nuevo.");
}

/** Foto del campeón: subcarpeta propia para que cambiar el avatar no la borre. */
export async function uploadChampionPhoto(userId, winnerId, blob) {
  const path = `${userId}/champion/${Date.now()}.jpg`;
  const storage = supabase.storage.from("avatars");
  const { error: upErr } = await storage.upload(path, blob, { contentType: "image/jpeg", cacheControl: "31536000", upsert: false });
  if (upErr) throw new Error("No se pudo subir la foto. Inténtalo de nuevo.");
  const url = storage.getPublicUrl(path).data?.publicUrl;
  const { error } = await supabase.rpc("set_award_winner_photo", { p_winner_id: winnerId, p_photo_url: url });
  if (error) {
    await storage.remove([path]); // sin archivos huérfanos
    throw friendlyGalaError(error, "No se pudo guardar la foto.");
  }
}

/* =========================================================
   BANNER GLOBAL
   ========================================================= */
export function renderGalaBanner(el, { season, voted }) {
  if (!season) { el.innerHTML = ""; el.dataset.key = ""; return; }
  const key = `${season.id}:${voted}`;
  if (el.dataset.key === key) return; // sin cambios: no se reinician las animaciones
  el.dataset.key = key;
  el.classList.toggle("is-slim", voted);
  el.innerHTML = voted
    ? `<p class="gx-banner-text">Tu voto para la <b>Gala ${escapeHTML(season.season_label)}</b> ya está registrado.</p>
       <button class="gx-link" type="button" data-panel-go="view-golden-ball">Ver mi boleta</button>`
    : `<span class="gx-banner-rays" aria-hidden="true"></span>
       <span class="gx-banner-sparks" aria-hidden="true"><i>✦</i><i>✦</i><i>✦</i><i>✦</i><i>✦</i></span>
       <span class="gx-banner-trophy" aria-hidden="true">${renderTrophySVG("golden_ball", 92, { title: "" })}</span>
       <div class="gx-banner-body">
         <p class="gx-banner-text"><b>¡LA GALA GOLDEN BALL ESTÁ ABIERTA!</b> Vota por tu Top 3 en cada categoría y corona a los mejores de la temporada.</p>
         <button class="gx-btn gx-pulse" type="button" data-panel-go="view-golden-ball">ENTRAR A VOTAR AHORA ✦</button>
       </div>`;
}

/* =========================================================
   BOLETA
   ========================================================= */
export const galaHeader = ({ eyebrow, title, text = "", isAdmin = false, trophy = "golden_ball" }) => `
  <header class="gx-hero">
    <div class="gx-hero-trophy">${renderTrophySVG(trophy, 190)}</div>
    <p class="gx-eyebrow">${escapeHTML(eyebrow)}</p>
    <h2 class="gx-title">${escapeHTML(title)}</h2>
    ${text ? `<p class="gx-lede">${text}</p>` : ""}
    ${isAdmin ? `<button class="gx-btn gx-btn--ghost" type="button" data-trophy-hall>👁️ Vista Previa de Todos los Trofeos y Ceremonia</button>` : ""}
  </header>`;

const personMeta = (p) => {
  const elo = Math.round(((Number(p?.elo_singles) || 0) + (Number(p?.elo_doubles) || 0)) / 2);
  return `<span class="vc-elo">${elo.toLocaleString("es")} ELO</span>${p?.rankInfo?.rank ? renderRankBadge(p.rankInfo.rank) : ""}`;
};

function voteCard(n, cat, meId) {
  const duo = cat.key === DUO;
  const locked = !duo && n.profile_id === meId;
  const guest = n.partner_guest_name;
  const figures = duo
    ? `<span class="vc-figs is-duo">${renderAvatarBadge(n.player, 64)}${n.partner ? renderAvatarBadge(n.partner, 64) : `<span class="vc-guest">${guestMonogram(guest, 64)}<em>Invitado</em></span>`}</span>`
    : `<span class="vc-figs">${renderAvatarBadge(n.player, 92)}</span>`;
  const nick = !duo && n.player?.nickname ? `<span class="vc-nick">“${escapeHTML(n.player.nickname)}”</span>` : "";
  const meta = duo ? "" : `<span class="vc-meta">${personMeta(n.player)}</span>`;
  return `
    <button class="vote-card${duo ? " is-duo" : ""}${locked ? " is-locked" : ""}" type="button" data-nominee="${n.id}" data-category="${cat.key}" ${locked ? "disabled" : 'aria-pressed="false"'}>
      <span class="vc-rank" aria-hidden="true"></span>
      ${figures}
      <span class="vc-name">${escapeHTML(nomineeName(n))}</span>
      ${nick}${meta}
      ${locked ? `<span class="vc-lock">Tu nominación · No votable</span>` : ""}
    </button>`;
}

/** Boleta completa. Después de pintarla, syncBallot() actualiza solo lo que cambia. */
export function renderBallot(container, data, { meId, isAdmin }) {
  container.innerHTML = `
    ${galaHeader({ eyebrow: `Gala ${data.voting.season_label}`, title: "Golden Ball", isAdmin,
      text: "Toca a tus tres favoritos en cada categoría, en orden: el primero recibe 5 puntos, el segundo 3 y el tercero 1." })}
    ${AWARD_CATEGORIES.map((c) => `
      <section class="vote-cat" id="cat-${c.key}" aria-labelledby="cat-${c.key}-t">
        <div class="vote-cat-head">
          ${renderTrophySVG(c.key, 84, { title: "" })}
          <div><h3 id="cat-${c.key}-t">${c.name}</h3><p>${c.subtitle}</p></div>
          <span class="vote-count" data-count="${c.key}">0 / 3</span>
        </div>
        <div class="vote-grid">${data.nominees.filter((n) => n.category === c.key).map((n) => voteCard(n, c, meId)).join("")}</div>
      </section>`).join("")}
    <p class="gx-note">Los puntajes son secretos hasta la ceremonia. Solo la administración puede revisar las boletas para garantizar una votación limpia.</p>
    <div class="ballot-bar">
      <p class="ballot-hint hidden" data-ballot-hint role="status"></p>
      <div class="ballot-bar-info">
        <p class="ballot-progress" aria-live="polite">Progreso de boleta: <b data-ballot-done>0</b> / 6 categorías listas</p>
        <p class="ballot-missing" data-ballot-missing></p>
        <span class="ballot-track" aria-hidden="true"><span data-ballot-fill></span></span>
      </div>
      <button class="gx-btn gx-btn--wide" type="button" data-ballot-send disabled>ENVIAR MI VOTACIÓN OFICIAL</button>
    </div>`;
}

export function syncBallot(root, ballot) {
  root.querySelectorAll(".vote-card:not(.is-locked)").forEach((card) => {
    const pos = ballot[card.dataset.category].indexOf(card.dataset.nominee);
    const picked = pos >= 0;
    if ((card.dataset.pos ?? "-1") === String(pos)) return;
    card.dataset.pos = String(pos);
    card.classList.toggle("is-picked", picked);
    card.setAttribute("aria-pressed", String(picked));
    const [medal, ...label] = picked ? RANK_LABELS[pos].split(" ") : [];
    card.querySelector(".vc-rank").innerHTML = picked ? `<span class="vc-medal">${medal}</span> ${label.join(" ")}` : ""; // nodo nuevo: la medalla vuelve a girar
    const name = card.querySelector(".vc-name").textContent;
    card.setAttribute("aria-label", picked ? `${name}: tu elección número ${pos + 1}. Toca para quitar` : name);
  });
  const missing = [];
  AWARD_CATEGORIES.forEach((c) => {
    const n = ballot[c.key].filter(Boolean).length;
    const el = root.querySelector(`[data-count="${c.key}"]`);
    if (el) { el.textContent = `${n} / 3`; el.classList.toggle("is-ready", n === 3); }
    if (n < 3) missing.push(c);
  });
  const done = AWARD_CATEGORIES.length - missing.length;
  const bar = root.querySelector(".ballot-bar");
  if (!bar) return;
  bar.querySelector("[data-ballot-done]").textContent = done;
  bar.querySelector("[data-ballot-fill]").style.transform = `scaleX(${done / AWARD_CATEGORIES.length})`;
  bar.querySelector("[data-ballot-missing]").innerHTML = missing.length
    ? `Faltan: ${missing.map((c) => `<button type="button" data-goto-cat="${c.key}">${c.name}</button>`).join("")}`
    : "¡Boleta completa! Ya puedes enviarla.";
  bar.querySelector("[data-ballot-send]").disabled = missing.length > 0;
}

/** Comprobante dorado de la boleta enviada. */
export function renderReceipt(container, data, { isAdmin }) {
  const byId = Object.fromEntries(data.nominees.map((n) => [n.id, n]));
  container.innerHTML = `
    ${galaHeader({ eyebrow: `Gala ${data.voting.season_label}`, title: "Golden Ball", isAdmin, text: "La ceremonia se publica cuando la administración cierre la votación." })}
    <section class="receipt" aria-labelledby="receipt-t">
      <p class="receipt-stamp" aria-hidden="true">✦</p>
      <h3 id="receipt-t">Tu votación oficial quedó registrada</h3>
      <p class="receipt-sub">Boleta ${escapeHTML(data.voting.season_label)} · definitiva</p>
      <ul>${AWARD_CATEGORIES.map((c) => `
        <li><h4>${c.name}</h4><ol>${(data.myVotes[c.key] || []).map((id, i) => `<li><span aria-hidden="true">${MEDALS[i]}</span>${escapeHTML(byId[id] ? nomineeName(byId[id], { short: true }) : "—")}</li>`).join("")}</ol></li>`).join("")}</ul>
    </section>`;
}

/* =========================================================
   ALTAR DE CAMPEONES
   ========================================================= */
export function ceremonyAwards(data, seasonId) {
  const winners = data.winnersBySeason[seasonId] || [];
  return AWARD_CATEGORIES.slice().reverse()
    .map((c) => winners.find((w) => w.category === c.key))
    .filter(Boolean)
    .map((w) => ({ category: w.category, name: nomineeName(w) }));
}

export function renderAltar(container, data, { seasonId = null, meId = null, isAdmin = false, compact = false } = {}) {
  const season = data.closed.find((s) => s.id === seasonId) || data.closed[0];
  if (!season) {
    container.innerHTML = galaHeader({ eyebrow: data.setup ? `Gala ${data.setup.season_label}` : "Gala semestral", title: "Golden Ball", isAdmin,
      text: data.setup ? "La administración está eligiendo a los nominados. Aquí se abrirá la votación." : "Cada semestre la liga corona a sus mejores jugadores. La primera gala está por llegar." });
    return;
  }
  const winners = data.winnersBySeason[season.id] || [];
  const reigning = season.id === data.closed[0].id;
  const keys = [...AWARD_CATEGORIES.map((c) => c.key), ...Object.keys(LEGACY_NAMES)];

  const plaque = (key) => {
    const w = winners.find((x) => x.category === key);
    if (!w) return "";
    const t = TROPHIES[key];
    const mine = reigning && meId && (w.winner_profile_id === meId || w.partner_profile_id === meId);
    const portrait = w.photo_url
      ? `<img class="altar-photo" src="${escapeHTML(w.photo_url)}" alt="Foto de campeón de ${escapeHTML(nomineeName(w))}" loading="lazy" decoding="async">`
      : w.partner || w.partner_guest_name
        ? `<span class="altar-figs">${nomineeFigures(w, 78)}</span>`
        : renderAvatar(w.player, 132, { title: "" });
    return `
      <li class="altar-plaque${key === "golden_ball" ? " is-main" : ""}">
        <p class="altar-cat">${t?.name || LEGACY_NAMES[key]}</p>
        <div class="altar-frame">${portrait}</div>
        ${t ? `<div class="altar-trophy">${renderTrophySVG(key, key === "golden_ball" ? 170 : 108, { title: "" })}</div>` : ""}
        <h4 class="altar-name">${escapeHTML(nomineeName(w))}</h4>
        ${t?.mote ? `<span class="mote">${t.mote}</span>` : ""}
        ${w.total_points ? `<p class="altar-pts">${w.total_points} ${w.total_points === 1 ? "punto" : "puntos"}</p>` : ""}
        ${mine ? `<label class="gx-btn gx-btn--ghost altar-upload">${w.photo_url ? "Cambiar mi foto" : "Subir mi foto de campeón"}<input class="visually-hidden" type="file" accept="image/*" data-champion-photo="${w.id}"></label>` : ""}
      </li>`;
  };

  const tabs = data.closed.length > 1
    ? `<div class="altar-tabs" role="group" aria-label="Galas anteriores">${data.closed.map((s) => `<button type="button" data-gala-season="${s.id}" aria-pressed="${s.id === season.id}">${escapeHTML(s.season_label)}</button>`).join("")}</div>` : "";

  container.innerHTML = `
    ${compact
      ? `<h3 class="gx-section">Galas anteriores</h3>`
      : galaHeader({ eyebrow: reigning ? "Campeones vigentes" : "Gala anterior", title: season.season_label, isAdmin,
          text: data.setup ? `La administración ya prepara la Gala ${escapeHTML(data.setup.season_label)}.` : "" })}
    ${tabs}
    ${compact && data.closed.length === 1 ? `<p class="gx-eyebrow altar-label">${escapeHTML(season.season_label)}</p>` : ""}
    ${winners.length
      ? `<ul class="altar">${keys.map(plaque).join("")}</ul>
         ${ceremonyAwards(data, season.id).length ? `<button class="gx-btn gx-btn--wide" type="button" data-ceremony="${season.id}">✨ Ver ceremonia</button>` : ""}`
      : `<p class="gx-note">Esta gala cerró sin ganadores.</p>`}`;
}

/* =========================================================
   CEREMONIA CINEMÁTICA
   Los tiempos viven en el CSS; aquí solo el guion (qué escena y cuándo).
   Nada espera a un evento de animación: con "reducir movimiento" el guion
   avanza igual y cada escena aparece ya en su estado final.
   ========================================================= */
const reducedMotion = () => Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
const T = Object.freeze({ VAULT: 700, IMPACT: 650, WIPE: 420, AUTO: 4500 });

function runCeremony(awards, { label = "Gala Golden Ball", onDone = null } = {}) {
  const FINALE = awards.length;
  let index = -1, target = 0, wiping = false, playing = true, particles = null;
  let autoTimer = 0;
  const timers = new Set();
  const later = (fn, ms) => {
    const id = setTimeout(() => { timers.delete(id); fn(); }, ms);
    timers.add(id);
  };

  const el = openLayer("gl-ceremony", label, `
    <div class="cer-laser" aria-hidden="true"></div>
    <div class="cer-vault">
      <div class="cer-rays" aria-hidden="true"></div>
      <canvas id="ceremony-particles" aria-hidden="true"></canvas>
      <header class="cer-top">
        <div class="cer-segments" aria-hidden="true">${awards.map(() => "<span><i></i></span>").join("")}</div>
        <p class="cer-label">${escapeHTML(label)}</p>
      </header>
      <div class="cer-stage" aria-live="polite"></div>
      <div class="cer-wipe" aria-hidden="true"></div>
      <div class="cer-actions">
        <button class="gx-btn gx-btn--ghost" type="button" data-cer="play"></button>
        <button class="gx-btn gx-btn--ghost" type="button" data-cer="skip">Saltar</button>
        <button class="gx-btn gx-btn--ghost" type="button" data-cer="prev">◀\uFE0E Anterior</button>
        <button class="gx-btn" type="button" data-cer="next"></button>
      </div>
    </div>`, () => {
    clearTimeout(autoTimer);
    timers.forEach(clearTimeout);
    particles?.destroy();
  });

  const stage = el.querySelector(".cer-stage");
  const wipe = el.querySelector(".cer-wipe");
  const btn = Object.fromEntries([...el.querySelectorAll("[data-cer]")].map((b) => [b.dataset.cer, b]));
  const segments = [...el.querySelectorAll(".cer-segments span")];
  particles = createParticles(el.querySelector("#ceremony-particles"));

  const sceneHTML = (a) => {
    const t = TROPHIES[a.category];
    return `<div class="cer-scene${a.category === "golden_ball" ? " is-grand" : ""}">
      <p class="cer-cat">${t.name}</p>
      <div class="cer-trophy">
        <span class="cer-ring" aria-hidden="true"></span><span class="cer-shock" aria-hidden="true"></span>
        <div class="cer-entrance"><div class="cer-float">${renderTrophySVG(a.category, 290)}</div></div>
      </div>
      <h2 class="cer-name"><span>${escapeHTML(a.name)}</span></h2>
      <span class="mote mote--lg cer-mote">${miniTrophy(a.category, 16)}${t.mote}</span>
    </div>`;
  };
  const finaleHTML = () => `<div class="cer-finale">
    <h2 class="cer-name"><span>Los campeones</span></h2>
    <ul>${awards.slice().reverse().map((a, k) => `<li style="--i:${k}">${renderTrophySVG(a.category, 92, { title: "" })}<small>${TROPHIES[a.category].name}</small><b>${escapeHTML(a.name)}</b></li>`).join("")}</ul>
  </div>`;

  function armAuto() {
    clearTimeout(autoTimer);
    if (!playing || index >= FINALE) return;
    autoTimer = setTimeout(() => (document.hidden ? armAuto() : go(index + 1)), T.AUTO);
  }

  function syncControls() {
    const finale = index >= FINALE;
    segments.forEach((s, k) => {
      s.className = k < index ? "is-done" : k === index ? (playing ? "is-live" : "is-done") : "";
    });
    el.classList.toggle("is-finale", finale);
    btn.play.hidden = finale;
    btn.skip.hidden = finale;
    btn.play.textContent = playing ? "⏸\uFE0E Pausar" : "▶\uFE0E Auto-Reproducir";
    btn.prev.disabled = index <= 0;
    btn.next.textContent = finale ? "Terminar" : index === FINALE - 1 ? "Ver a los campeones" : "Siguiente ▶\uFE0E";
  }

  function show(k) {
    index = k;
    stage.innerHTML = k >= FINALE ? finaleHTML() : sceneHTML(awards[k]);
    stage.classList.remove("is-leaving");
    stage.scrollTop = 0;
    syncControls();
    armAuto();
    later(() => {
      if (index !== k) return; // ya cambió de escena
      const spot = (stage.querySelector(".cer-trophy") || stage).getBoundingClientRect();
      particles.burst(spot.left + spot.width / 2, spot.top + spot.height / 2);
    }, T.IMPACT);
  }

  function go(k) {
    target = Math.max(0, Math.min(FINALE, k));
    if (wiping || target === index) return; // durante el barrido gana el último destino pedido
    if (reducedMotion()) { show(target); return; }
    wiping = true;
    clearTimeout(autoTimer);
    stage.classList.add("is-leaving");
    wipe.classList.remove("is-run", "is-back");
    void wipe.offsetWidth; // reinicia la animación
    wipe.classList.add("is-run");
    wipe.classList.toggle("is-back", target < index);
    later(() => { wiping = false; wipe.classList.remove("is-run", "is-back"); show(target); }, T.WIPE);
  }

  el.addEventListener("click", (e) => {
    const action = e.target.closest("[data-cer]")?.dataset.cer;
    const from = wiping ? target : index;
    if (action === "play") { playing = !playing; syncControls(); if (!wiping) armAuto(); }
    else if (action === "skip") go(FINALE);
    else if (action === "prev") go(from - 1);
    else if (action === "next") {
      if (index >= FINALE && !wiping) { closeLayer(); onDone?.(); } else go(from + 1);
    }
  });

  btn.prev.disabled = true;
  btn.play.textContent = "⏸\uFE0E Pausar";
  btn.next.textContent = "Siguiente ▶\uFE0E";
  btn.next.focus({ preventScroll: true });
  if (reducedMotion()) show(0);
  else {
    // Antes de abrirse la bóveda no hay escena que adelantar
    wiping = true;
    later(() => { wiping = false; show(target); }, T.VAULT);
  }
}
registerCeremony(runCeremony);

/* ---------- Partículas: bokeh al fondo, chispas al frente y ráfaga de impacto ---------- */
function createParticles(canvas) {
  const ctx = canvas.getContext("2d");
  const rand = (a, b) => a + Math.random() * (b - a);
  const sprite = (size, paint) => {
    const c = document.createElement("canvas");
    c.width = c.height = size;
    paint(c.getContext("2d"), size / 2);
    return c;
  };
  // Se dibujan una sola vez: en cada cuadro solo se copian
  const orb = sprite(128, (x, r) => {
    const grad = x.createRadialGradient(r, r, 0, r, r, r);
    grad.addColorStop(0, "rgba(253,230,138,.85)");
    grad.addColorStop(0.55, "rgba(245,158,11,.4)");
    grad.addColorStop(1, "rgba(180,83,9,0)");
    x.fillStyle = grad;
    x.fillRect(0, 0, r * 2, r * 2);
  });
  const star = sprite(48, (x, r) => {
    x.fillStyle = "#FFF3C4";
    x.beginPath();
    for (let k = 0; k < 8; k++) {
      const a = (k * Math.PI) / 4, d = k % 2 ? r * 0.16 : r * 0.96;
      x.lineTo(r + Math.cos(a) * d, r + Math.sin(a) * d);
    }
    x.fill();
  });

  let W = 0, H = 0, raf = 0, last = 0, clock = 0;
  const bokeh = Array.from({ length: 18 }, () => ({ x: Math.random(), y: Math.random(), r: rand(16, 52), a: rand(0.07, 0.22), vx: rand(-0.012, 0.012), vy: rand(-0.014, -0.004), p: rand(0, 6.28) }));
  const sparks = Array.from({ length: 40 }, () => ({ x: Math.random(), y: Math.random(), s: rand(4, 11), v: rand(0.035, 0.09), amp: rand(6, 22), f: rand(0.6, 1.8), p: rand(0, 6.28) }));
  let bursts = [];
  const wrap = (n) => ((n % 1.2) + 1.2) % 1.2;

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = canvas.clientWidth;
    H = canvas.clientHeight;
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function draw(dt) {
    clock += dt;
    ctx.clearRect(0, 0, W, H);
    ctx.globalCompositeOperation = "lighter";
    for (const b of bokeh) {
      b.x = wrap(b.x + b.vx * dt);
      b.y = wrap(b.y + b.vy * dt);
      ctx.globalAlpha = b.a * (0.75 + 0.25 * Math.sin(clock * 0.7 + b.p));
      ctx.drawImage(orb, (b.x - 0.1) * W + Math.sin(clock * 0.35 + b.p) * 14 - b.r, (b.y - 0.1) * H - b.r, b.r * 2, b.r * 2);
    }
    for (const s of sparks) {
      s.y = wrap(s.y - s.v * dt);
      ctx.globalAlpha = 0.35 + 0.55 * Math.abs(Math.sin(clock * s.f + s.p));
      ctx.drawImage(star, (s.x * W) + Math.sin(clock * s.f + s.p) * s.amp - s.s / 2, (s.y - 0.1) * H - s.s / 2, s.s, s.s);
    }
    if (bursts.length) {
      const drag = Math.exp(-2.6 * dt);
      bursts = bursts.filter((b) => (b.life -= dt) > 0);
      for (const b of bursts) {
        b.vx *= drag; b.vy *= drag;
        b.x += b.vx * dt; b.y += b.vy * dt;
        ctx.globalAlpha = Math.min(1, b.life / 0.5);
        ctx.drawImage(star, b.x - b.s / 2, b.y - b.s / 2, b.s, b.s);
      }
    }
    ctx.globalAlpha = 1;
  }

  const frame = (now) => {
    raf = requestAnimationFrame(frame);
    draw(Math.min(0.05, (now - last) / 1000)); // al volver de segundo plano no hay saltos
    last = now;
  };
  const onResize = () => { resize(); if (!raf) draw(0); };

  resize();
  window.addEventListener("resize", onResize);
  if (reducedMotion()) draw(0); // un solo cuadro, quieto
  else { last = performance.now(); raf = requestAnimationFrame(frame); }

  return {
    burst(x, y) {
      if (!raf) return;
      for (let k = 0; k < 40; k++) {
        const a = (k / 40) * Math.PI * 2 + rand(-0.1, 0.1), v = rand(220, 640);
        bursts.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, s: rand(7, 18), life: rand(0.6, 1.2) });
      }
    },
    destroy() {
      cancelAnimationFrame(raf);
      raf = 0;
      window.removeEventListener("resize", onResize);
    },
  };
}

/* =========================================================
   TACTO: inclinación 3D con reflejo y onda dorada al votar
   Todo pasivo y delegado: nunca bloquea el scroll ni los toques.
   ========================================================= */
const TILT = ".altar-plaque, .gl-piece, .gl-card, .vt-item";
let tiltEl = null, tiltRaf = 0, tiltAt = null;

function tiltReset() {
  cancelAnimationFrame(tiltRaf);
  tiltRaf = 0;
  if (!tiltEl) return;
  tiltEl.classList.remove("is-tilting");
  ["--tilt-x", "--tilt-y"].forEach((k) => tiltEl.style.removeProperty(k));
  tiltEl = null;
}

function tiltMove(el, x, y) {
  if (el !== tiltEl) tiltReset();
  if (!el || reducedMotion()) return;
  tiltEl = el;
  tiltAt = [x, y];
  if (tiltRaf) return; // una sola lectura de medidas por cuadro
  tiltRaf = requestAnimationFrame(() => {
    tiltRaf = 0;
    const box = tiltEl.getBoundingClientRect();
    const px = Math.max(0, Math.min(1, (tiltAt[0] - box.left) / box.width));
    const py = Math.max(0, Math.min(1, (tiltAt[1] - box.top) / box.height));
    const max = box.width > 260 ? 7 : 13;
    tiltEl.style.setProperty("--tilt-x", `${((0.5 - py) * max * 2).toFixed(2)}deg`);
    tiltEl.style.setProperty("--tilt-y", `${((px - 0.5) * max * 2).toFixed(2)}deg`);
    tiltEl.style.setProperty("--glare-x", `${(px * 100).toFixed(1)}%`);
    tiltEl.style.setProperty("--glare-y", `${(py * 100).toFixed(1)}%`);
    tiltEl.classList.add("is-tilting");
  });
}

const tiltTarget = (node) => node?.closest?.(TILT) || null;
document.addEventListener("mousemove", (e) => tiltMove(tiltTarget(e.target), e.clientX, e.clientY), { passive: true });
document.documentElement.addEventListener("mouseleave", tiltReset);
// En táctil e.target es siempre la pieza donde empezó el toque
for (const type of ["touchstart", "touchmove"]) {
  document.addEventListener(type, (e) => {
    const p = e.touches[0];
    if (p) tiltMove(tiltTarget(e.target), p.clientX, p.clientY);
  }, { passive: true });
}
for (const type of ["touchend", "touchcancel"]) document.addEventListener(type, tiltReset, { passive: true });

document.addEventListener("click", (e) => {
  const card = e.target.closest?.(".vote-card:not(:disabled)");
  if (!card || reducedMotion()) return;
  const box = card.getBoundingClientRect();
  const byTouch = e.clientX || e.clientY; // con teclado la onda nace del centro
  const wave = document.createElement("span");
  wave.className = "vc-wave";
  wave.setAttribute("aria-hidden", "true");
  wave.innerHTML = "<i></i>";
  wave.style.setProperty("--wx", `${byTouch ? e.clientX - box.left : box.width / 2}px`);
  wave.style.setProperty("--wy", `${byTouch ? e.clientY - box.top : box.height / 2}px`);
  card.append(wave);
  setTimeout(() => wave.remove(), 700);
}, { passive: true });
