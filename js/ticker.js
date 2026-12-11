import { supabase } from "./supabaseClient.js?v=8.1";
import { fetchProfilesMap } from "./rankings.js?v=8.1";
import { renderReigningMotes } from "./trophies.js?v=8.1";
import { scoreLine } from "./matchVerification.js?v=8.1";
import { cachedFetch } from "./offlineCache.js?v=8.1";

/* =========================================================
   Ticker deportivo: marquesina continua bajo la cabecera
   con los últimos marcadores confirmados y el estado del club.
   ========================================================= */

const REFRESH_MS = 60_000;
let timer = null;

function escapeHTML(value) {
  return String(value ?? "").replace(/[&<>"']/g, (c) => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]
  ));
}

const shortName = (p) => p?.nickname || String(p?.full_name || "").split(/\s+/)[0] || "?";

/** Elementos del ticker: { kind: 'live'|'result'|'info', html } */
export function fetchTickerItems() {
  return cachedFetch("ticker", loadTickerItems);
}

async function loadTickerItems() {
  const [profiles, recentRes, pendingRes, seasonRes, galaRes] = await Promise.all([
    fetchProfilesMap(),
    supabase
      .from("matches")
      .select("id, modality, score_team_a, score_team_b, winner_team, finished_at, match_participants(player_id, team)")
      .eq("status", "finished")
      .order("finished_at", { ascending: false })
      .limit(10),
    supabase.from("matches").select("id", { count: "exact", head: true }).eq("status", "pending"),
    supabase.from("competitions").select("name").eq("kind", "season").eq("status", "active").maybeSingle(),
    supabase.from("award_seasons").select("season_label").eq("status", "voting").maybeSingle(),
  ]);

  // Columnas opcionales (set_scores) se piden aparte para no romper bases sin update_v2
  const ids = (recentRes.data || []).map((m) => m.id);
  let setsById = {};
  if (ids.length) {
    const { data, error } = await supabase.from("matches").select("id, series_format, set_scores, is_dyp").in("id", ids);
    if (!error) setsById = Object.fromEntries((data || []).map((m) => [m.id, m]));
  }

  const items = [];
  if (seasonRes.data?.name) items.push({ kind: "live", html: `<b>${escapeHTML(seasonRes.data.name)}</b> en juego` });
  if (galaRes.data?.season_label) items.push({ kind: "gold", html: `Votación <b>Golden Ball ${escapeHTML(galaRes.data.season_label)}</b> abierta` });
  if ((pendingRes.count ?? 0) > 0) items.push({ kind: "info", html: `<b>${pendingRes.count}</b> resultado${pendingRes.count === 1 ? "" : "s"} esperando confirmación` });

  // Las series de Grand Masters (sin participantes públicos) no salen en el ticker
  (recentRes.data || []).filter((m) => (m.match_participants || []).length).forEach((m) => {
    const parts = m.match_participants || [];
    // Nombres tocables: abren el perfil público (data-player-id)
    const team = (t) => parts.filter((p) => p.team === t)
      .map((p) => `<span class="tk-name" data-player-id="${p.player_id}" role="button" tabindex="0">${escapeHTML(shortName(profiles[p.player_id]))}</span>${renderReigningMotes(p.player_id)}`).join(" & ");
    const extra = setsById[m.id] || {};
    const score = scoreLine({ ...m, ...extra });
    const tag = extra.is_dyp ? "DYP" : m.modality === "2v2" ? "2v2" : "1v1";
    items.push({
      kind: "result",
      html: `<span class="tk-tag">${tag}</span><span class="${m.winner_team === "A" ? "tk-win" : ""}">${team("A")}</span> <b class="tk-score">${escapeHTML(score)}</b> <span class="${m.winner_team === "B" ? "tk-win" : ""}">${team("B")}</span>`,
    });
  });

  if (!items.length) items.push({ kind: "info", html: "Pretemporada · el primer partido confirmado aparecerá aquí" });
  return items;
}

export function renderTicker(container, items) {
  const row = items.map((it) => `<span class="tk-item tk-item--${it.kind}">${it.html}</span>`).join('<span class="tk-sep" aria-hidden="true">/</span>');
  // Contenido duplicado para un bucle continuo sin saltos
  container.innerHTML = `
    <span class="tk-label">EN VIVO</span>
    <div class="tk-viewport">
      <div class="tk-track" style="--tk-duration:${Math.max(25, items.length * 7)}s">
        <span class="tk-run">${row}<span class="tk-sep" aria-hidden="true">/</span></span>
        <span class="tk-run" aria-hidden="true">${row.replace(/ tabindex="0"/g, ' tabindex="-1"')}<span class="tk-sep">/</span></span>
      </div>
    </div>`;
  container.setAttribute("aria-label", items.map((i) => i.html.replace(/<[^>]+>/g, "")).join(" · "));
}

/** Carga el ticker y lo refresca cada minuto (y cuando la pestaña vuelve a estar visible). */
export function startTicker(container) {
  const load = async () => {
    try {
      renderTicker(container, await fetchTickerItems());
      container.classList.remove("hidden");
    } catch {
      container.classList.add("hidden");
    }
  };
  stopTicker();
  load();
  timer = setInterval(load, REFRESH_MS);
  return load;
}

export function stopTicker() {
  clearInterval(timer);
  timer = null;
}
