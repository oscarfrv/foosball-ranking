import { supabase } from "./supabaseClient.js?v=6.0";
import { renderAvatar, renderAvatarBadge } from "./avatarRenderer.js?v=6.0";
import { fetchProfilesMap } from "./rankings.js?v=6.0";

/* =========================================================
   Golden Ball · Gala anual de premios de Foosball 24-7
   - Votación comunitaria (1 voto por categoría, validado en BD)
   - Hall of Fame histórico por año
   ========================================================= */

export const AWARD_CATEGORIES = Object.freeze([
  { key: "golden_ball", numeral: "I", name: "Golden Ball", subtitle: "Mejor jugador del año", merit: (s) => `ELO ${s.elo_combined ?? "—"} · ${s.wins ?? 0}V en ${s.played ?? 0} partidos` },
  { key: "golden_rookie", numeral: "II", name: "Golden Rookie", subtitle: "Mejor novato del año", merit: (s) => `${s.win_pct ?? 0}% de victorias · ${s.played ?? 0} partidos` },
  { key: "best_offensive", numeral: "III", name: "Best Offensive Player", subtitle: "Mejor jugador ofensivo", merit: (s) => `${s.snake ?? 0} Snake Shots · ${s.pull ?? 0} Pull Shots` },
  { key: "best_defensive", numeral: "IV", name: "Best Defensive Player", subtitle: "Mejor jugador defensivo", merit: (s) => `${s.clearance ?? 0} Clearance · ${s.conceded_avg ?? "—"} goles recibidos/partido` },
  { key: "best_goalkeeper", numeral: "V", name: "Best Goalkeeper", subtitle: "Mejor portero (Doubles)", merit: (s) => `${s.conceded_avg ?? "—"} goles recibidos/partido · ${s.played ?? 0} partidos 2v2` },
  { key: "best_doubles_team", numeral: "VI", name: "Best Doubles Team", subtitle: "Mejor pareja de dobles", merit: (s) => `${s.win_pct ?? 0}% de victorias · ${s.wins ?? 0}/${s.played ?? 0} juntos` },
  { key: "breakthrough", numeral: "VII", name: "Breakthrough Player", subtitle: "Jugador revelación", merit: (s) => `+${s.elo_growth ?? 0} ELO en ${s.matches ?? 0} partidos` },
]);

const CATEGORY_BY_KEY = Object.fromEntries(AWARD_CATEGORIES.map((c) => [c.key, c]));

/* ---------- Utilidades ---------- */

function escapeHTML(value) {
  return String(value ?? "").replace(/[&<>"']/g, (c) => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]
  ));
}

function friendlyGalaError(error, fallback) {
  const msg = error?.message || "";
  const map = {
    already_voted: "Ya votaste en esta categoría. Cada alumno tiene un solo voto por premio.",
    voting_closed: "La votación ya está cerrada.",
    invalid_nominee: "Ese nominado no pertenece a esta categoría.",
    not_authenticated: "Tu sesión expiró. Vuelve a iniciar sesión.",
  };
  const key = Object.keys(map).find((k) => msg.includes(k));
  if (key) return new Error(map[key]);
  if (error?.code === "PGRST202" || error?.code === "PGRST205" || error?.code === "42P01")
    return new Error("Falta ejecutar supabase/golden_ball.sql en Supabase.");
  if (error?.code === "23505") return new Error(map.already_voted);
  return new Error(fallback);
}

const nomineeName = (n) => n.partner
  ? `${n.player?.full_name ?? "?"} & ${n.partner.full_name}`
  : n.player?.full_name ?? "Jugador";

/* =========================================================
   TROFEO (SVG): balón dorado facetado sobre pedestal
   ========================================================= */
let trophySeq = 0;
export function renderTrophy(size = 160) {
  const id = `gbt${++trophySeq}`; // ids únicos por instancia (gradientes)
  return `
  <svg class="gb-trophy" viewBox="0 0 120 160" width="${Math.round(size * 0.75)}" height="${size}" role="img" aria-label="Trofeo Golden Ball" focusable="false">
    <defs>
      <radialGradient id="${id}-ball" cx="38%" cy="32%" r="70%">
        <stop offset="0" stop-color="#FFF6D5"/>
        <stop offset=".35" stop-color="#F2D27A"/>
        <stop offset=".7" stop-color="#C99A2E"/>
        <stop offset="1" stop-color="#7A5512"/>
      </radialGradient>
      <linearGradient id="${id}-metal" x1="0" x2="1">
        <stop offset="0" stop-color="#8A6418"/>
        <stop offset=".45" stop-color="#F5E6BE"/>
        <stop offset=".55" stop-color="#E5C158"/>
        <stop offset="1" stop-color="#7A5512"/>
      </linearGradient>
      <radialGradient id="${id}-glow" cx="50%" cy="50%" r="50%">
        <stop offset="0" stop-color="#E5C158" stop-opacity=".45"/>
        <stop offset="1" stop-color="#E5C158" stop-opacity="0"/>
      </radialGradient>
    </defs>
    <circle class="gb-glow" cx="60" cy="52" r="58" fill="url(#${id}-glow)"/>
    <!-- balón facetado -->
    <circle cx="60" cy="52" r="38" fill="url(#${id}-ball)"/>
    <g fill="none" stroke="#7A5512" stroke-width="1.3" stroke-linejoin="round" opacity=".75">
      <path d="M60 37 74 47 69 63H51L46 47Z" fill="#B8862A" fill-opacity=".55"/>
      <path d="M60 37V16M74 47 92 40M69 63 80 80M51 63 40 80M46 47 28 40"/>
      <path d="M60 16 76 20 92 40M60 16 44 20 28 40M92 40 97 58 80 80M28 40 23 58 40 80M40 80 60 90 80 80"/>
    </g>
    <path d="M36 34 Q46 20 62 18" stroke="#FFFBEB" stroke-width="3" stroke-linecap="round" fill="none" opacity=".7"/>
    <!-- cuello y pedestal -->
    <path d="M52 89 H68 L65 100 H55 Z" fill="url(#${id}-metal)"/>
    <rect x="44" y="100" width="32" height="6" rx="1.5" fill="url(#${id}-metal)"/>
    <path d="M38 106 H82 L86 132 H34 Z" fill="#141414" stroke="url(#${id}-metal)" stroke-width="1.5"/>
    <rect x="30" y="132" width="60" height="10" rx="1.5" fill="url(#${id}-metal)"/>
    <text x="60" y="123" text-anchor="middle" font-family="Playfair Display, Georgia, serif" font-size="8" letter-spacing="2" fill="#E5C158">GOLDEN BALL</text>
  </svg>`;
}

/* =========================================================
   DATOS
   ========================================================= */

/**
 * Estado completo de la gala.
 * @returns {Promise<{ seasons, voting, nominees, myVotes, winnersBySeason, profiles }>}
 */
export async function fetchGala(userId) {
  const { data: seasons, error } = await supabase
    .from("award_seasons")
    .select("id, year, status, opened_at, closed_at")
    .order("year", { ascending: false });
  if (error) throw friendlyGalaError(error, "No se pudo cargar la gala.");

  const voting = (seasons || []).find((s) => s.status === "voting") || null;
  const closedIds = (seasons || []).filter((s) => s.status === "closed").map((s) => s.id);

  const [profiles, nomineesRes, votesRes, winnersRes] = await Promise.all([
    fetchProfilesMap(),
    voting
      ? supabase.from("award_nominees").select("id, season_id, category, profile_id, partner_profile_id, merit_rank, stats_summary").eq("season_id", voting.id).order("merit_rank", { ascending: true })
      : Promise.resolve({ data: [] }),
    voting && userId
      ? supabase.from("award_votes").select("category, nominee_id").eq("season_id", voting.id).eq("voter_id", userId)
      : Promise.resolve({ data: [] }),
    closedIds.length
      ? supabase.from("award_winners").select("season_id, category, winner_profile_id, partner_profile_id, total_votes, vote_share, category_votes, stats_summary").in("season_id", closedIds)
      : Promise.resolve({ data: [] }),
  ]);
  const err = nomineesRes.error || votesRes.error || winnersRes.error;
  if (err) throw friendlyGalaError(err, "No se pudo cargar la gala.");

  const nominees = (nomineesRes.data || []).map((n) => ({
    ...n,
    player: profiles[n.profile_id],
    partner: n.partner_profile_id ? profiles[n.partner_profile_id] : null,
  }));
  const myVotes = Object.fromEntries((votesRes.data || []).map((v) => [v.category, v.nominee_id]));

  const winnersBySeason = {};
  (winnersRes.data || []).forEach((w) => {
    (winnersBySeason[w.season_id] ||= []).push({
      ...w,
      player: profiles[w.winner_profile_id],
      partner: w.partner_profile_id ? profiles[w.partner_profile_id] : null,
    });
  });

  return { seasons: seasons || [], voting, nominees, myVotes, winnersBySeason, profiles };
}

/** ¿Hay votación abierta? (consulta ligera para el banner del dashboard) */
export async function fetchOpenVoting() {
  const { data, error } = await supabase.from("award_seasons").select("id, year").eq("status", "voting").maybeSingle();
  if (error) return null;
  return data;
}

/** Emite el voto del alumno (definitivo). */
export async function castVote(seasonId, category, nomineeId) {
  const { data, error } = await supabase.rpc("cast_award_vote", {
    p_season_id: seasonId,
    p_category: category,
    p_nominee_id: nomineeId,
  });
  if (error) throw friendlyGalaError(error, "No se pudo registrar tu voto.");
  return data;
}

/* =========================================================
   RENDER · Boleta de votación
   ========================================================= */

export function renderBallot(container, gala) {
  const { voting, nominees, myVotes } = gala;
  const voted = Object.keys(myVotes).length;
  const withNominees = AWARD_CATEGORIES.filter((c) => nominees.some((n) => n.category === c.key));

  const categories = AWARD_CATEGORIES.map((cat, ci) => {
    const list = nominees.filter((n) => n.category === cat.key);
    const myChoice = myVotes[cat.key];
    const rows = list.length
      ? list.map((n, i) => {
          const chosen = myChoice === n.id;
          const locked = Boolean(myChoice);
          return `
            <li class="gb-nominee${chosen ? " is-chosen" : ""}${locked && !chosen ? " is-dim" : ""}" style="--i:${i}">
              <span class="gb-nominee-figs">${renderAvatarBadge(n.player, 52, { className: "gold-frame" })}${n.partner ? renderAvatarBadge(n.partner, 52, { className: "gold-frame" }) : ""}</span>
              <span class="gb-nominee-text">
                <span class="gb-nominee-name">${escapeHTML(nomineeName(n))}</span>
                <span class="gb-nominee-merit">${escapeHTML(cat.merit(n.stats_summary || {}))}</span>
              </span>
              ${chosen
                ? `<span class="gb-voted-mark">✦ Tu voto</span>`
                : `<button class="gb-vote-btn" type="button" data-vote="${n.id}" data-category="${cat.key}" ${locked ? "disabled" : ""}>Votar</button>`}
            </li>`;
        }).join("")
      : `<li class="gb-nominee gb-nominee--empty">Sin nominados: no hubo datos suficientes este año.</li>`;

    return `
      <section class="gb-category" style="--i:${ci}" aria-labelledby="gb-cat-${cat.key}">
        <header class="gb-category-head">
          <span class="gb-numeral" aria-hidden="true">${cat.numeral}</span>
          <div>
            <h3 id="gb-cat-${cat.key}" class="gb-category-name">${cat.name}</h3>
            <p class="gb-category-sub">${cat.subtitle}</p>
          </div>
          ${myChoice ? `<span class="gb-check" aria-label="Votado">✓</span>` : ""}
        </header>
        <ol class="gb-nominees">${rows}</ol>
      </section>`;
  }).join("");

  container.innerHTML = `
    <section class="gb-hero">
      <div class="gb-hero-text">
        <p class="gb-eyebrow">Edición ${voting.year} · Votación abierta</p>
        <h2 class="gb-title">Golden Ball</h2>
        <p class="gb-lede">La comunidad decide. Un voto por categoría, secreto y definitivo. Los resultados se revelan en la gala.</p>
        <div class="gb-progress" aria-label="Has votado ${voted} de ${withNominees.length} categorías">
          <span class="gb-progress-bar"><span style="width:${withNominees.length ? Math.round((voted / withNominees.length) * 100) : 0}%"></span></span>
          <span class="gb-progress-text">${voted}/${withNominees.length} votos emitidos</span>
        </div>
      </div>
      <div class="gb-hero-trophy">${renderTrophy(210)}</div>
    </section>
    <div class="gb-ballot">${categories}</div>`;
}

/* =========================================================
   RENDER · Hall of Fame (ediciones cerradas)
   ========================================================= */

export function renderHallOfFame(container, gala, selectedYear = null) {
  const closed = gala.seasons.filter((s) => s.status === "closed");
  if (!closed.length) {
    container.innerHTML = `
      <section class="gb-hero gb-hero--empty">
        <div class="gb-hero-text">
          <p class="gb-eyebrow">Hall of Fame</p>
          <h2 class="gb-title">Golden Ball</h2>
          <p class="gb-lede">La primera gala todavía no se ha celebrado. Cuando la administración abra la votación, aquí aparecerán los nominados.</p>
        </div>
        <div class="gb-hero-trophy">${renderTrophy(210)}</div>
      </section>`;
    return;
  }

  const season = closed.find((s) => s.year === selectedYear) || closed[0];
  const winners = (gala.winnersBySeason[season.id] || [])
    .slice()
    .sort((a, b) => AWARD_CATEGORIES.findIndex((c) => c.key === a.category) - AWARD_CATEGORIES.findIndex((c) => c.key === b.category));
  const main = winners.find((w) => w.category === "golden_ball");
  const rest = winners.filter((w) => w.category !== "golden_ball");

  const years = closed.map((s) => `
    <button class="gb-year${s.id === season.id ? " is-active" : ""}" type="button" data-gb-year="${s.year}" aria-pressed="${s.id === season.id}">${s.year}</button>`).join("");

  const share = (w) => w.category_votes
    ? `${Number(w.vote_share).toLocaleString("es", { maximumFractionDigits: 1 })}% de los votos`
    : "Elegido por méritos deportivos";

  const card = (w, i) => {
    const cat = CATEGORY_BY_KEY[w.category];
    return `
      <article class="gb-winner" style="--i:${i}">
        <p class="gb-winner-cat"><span class="gb-numeral-sm">${cat?.numeral ?? ""}</span>${escapeHTML(cat?.name ?? w.category)}</p>
        <div class="gb-winner-portrait">
          ${renderAvatar(w.player, 150, { title: "" })}
          ${w.partner ? `<span class="gb-partner">${renderAvatarBadge(w.partner, 64, { className: "gold-frame" })}</span>` : ""}
        </div>
        <h3 class="gb-winner-name">${escapeHTML(nomineeName(w))}</h3>
        <p class="gb-winner-share">${share(w)}</p>
        <p class="gb-winner-merit">${escapeHTML(cat ? cat.merit(w.stats_summary || {}) : "")}</p>
      </article>`;
  };

  container.innerHTML = `
    <nav class="gb-years" aria-label="Ediciones">${years}</nav>
    ${main ? `
      <section class="gb-laureate">
        <div class="gb-laureate-portrait">
          <span class="gb-laureate-trophy">${renderTrophy(170)}</span>
          ${renderAvatar(main.player, 220, { title: "" })}
        </div>
        <div class="gb-laureate-text">
          <p class="gb-eyebrow">Golden Ball ${season.year}</p>
          <h2 class="gb-laureate-name">${escapeHTML(nomineeName(main))}</h2>
          ${main.player?.nickname ? `<p class="gb-laureate-nick">“${escapeHTML(main.player.nickname)}”</p>` : ""}
          <dl class="gb-laureate-stats">
            <div><dt>Votos</dt><dd>${main.category_votes ? `${Number(main.vote_share).toLocaleString("es", { maximumFractionDigits: 1 })}%` : "—"}</dd></div>
            <div><dt>ELO</dt><dd>${main.stats_summary?.elo_combined ?? "—"}</dd></div>
            <div><dt>Victorias</dt><dd>${main.stats_summary?.wins ?? 0}/${main.stats_summary?.played ?? 0}</dd></div>
          </dl>
        </div>
      </section>` : ""}
    <h3 class="gb-section-title">Palmarés ${season.year}</h3>
    <div class="gb-winners">${rest.map(card).join("") || `<p class="gb-lede">Sin más categorías premiadas este año.</p>`}</div>`;
}
