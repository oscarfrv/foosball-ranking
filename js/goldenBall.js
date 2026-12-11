import { supabase } from "./supabaseClient.js?v=8.0";
import { renderAvatar, renderAvatarBadge } from "./avatarRenderer.js?v=8.0";
import { fetchProfilesMap, fetchRankings } from "./rankings.js?v=8.0";
import { renderRankBadge } from "./skillRanks.js?v=8.0";
import { TROPHIES, renderTrophySVG } from "./trophies.js?v=8.0";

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
    card.querySelector(".vc-rank").textContent = picked ? RANK_LABELS[pos] : "";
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
