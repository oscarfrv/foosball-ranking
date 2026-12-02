import { supabase } from "./supabaseClient.js?v=5.0";
import { fetchProfilesMap } from "./rankings.js?v=5.0";
import { renderAvatarBadge } from "./avatarRenderer.js?v=5.0";

/* =========================================================
   Anti-fraude · confirmación de partidos
   pending_confirmation → (rival confirma) → completed: ELO + monedas
                        → (rival rechaza)  → rejected: sin tocar ELO
   ========================================================= */

const SERIES_LABELS = { single: "Single Game", bo3: "Best of 3", bo5: "Best of 5" };

function escapeHTML(value) {
  return String(value ?? "").replace(/[&<>"']/g, (c) => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]
  ));
}

const shortName = (p) => p?.nickname || String(p?.full_name || "").split(/\s+/)[0] || `@${p?.username ?? "?"}`;

export function friendlyVerificationError(error, fallback = "No se pudo completar la acción.") {
  const msg = error?.message || "";
  const map = {
    cannot_confirm_own: "No puedes confirmar un resultado que registraste tú.",
    same_team: "Debe confirmar alguien del equipo rival.",
    not_a_participant: "Solo los jugadores de ese partido pueden confirmarlo.",
    not_pending: "Ese partido ya no está pendiente de confirmación.",
    match_not_found: "Ese partido ya no existe.",
    not_authenticated: "Tu sesión expiró. Vuelve a iniciar sesión.",
  };
  const key = Object.keys(map).find((k) => msg.includes(k));
  if (key) return new Error(map[key]);
  if (["PGRST202", "42703"].includes(error?.code)) return new Error("Falta ejecutar supabase/update_v2.sql en Supabase.");
  return new Error(fallback);
}

/** Texto del marcador: "5 – 3" o "2 – 1 (5-3, 3-5, 5-2)". */
export function scoreLine(m) {
  if (m.score_team_a == null || m.score_team_b == null) return m.is_forfeit ? "Forfeit" : "Sin marcador";
  const base = `${m.score_team_a} – ${m.score_team_b}${m.is_forfeit ? " (forfeit)" : ""}`;
  const sets = Array.isArray(m.set_scores) ? m.set_scores : null;
  if (!sets || m.series_format === "single" || !m.series_format) return base;
  return `${base} (${sets.map((s) => `${s[0]}-${s[1]}`).join(", ")})`;
}

/**
 * Partidos pendientes que afectan al usuario.
 * incoming = esperan TU confirmación (eres rival de quien registró)
 * outgoing = registraste tú y esperan al rival
 */
export async function fetchPendingForMe(userId) {
  if (!userId) return { incoming: [], outgoing: [] };
  const { data, error } = await supabase
    .from("matches")
    .select("id, competition_id, modality, score_team_a, score_team_b, winner_team, series_format, set_scores, is_dyp, team_a_ids, team_b_ids, submitted_by, finished_at")
    .eq("confirmation_status", "pending_confirmation")
    .or(`team_a_ids.cs.{${userId}},team_b_ids.cs.{${userId}},submitted_by.eq.${userId}`)
    .order("finished_at", { ascending: false })
    .limit(20);
  if (error) {
    if (error.code === "42703") return { incoming: [], outgoing: [], migrationMissing: true };
    throw friendlyVerificationError(error, "No se pudieron cargar los partidos pendientes.");
  }
  if (!data?.length) return { incoming: [], outgoing: [] };

  const profiles = await fetchProfilesMap();
  const hydrate = (m) => ({
    ...m,
    teamA: (m.team_a_ids || []).map((id) => profiles[id]).filter(Boolean),
    teamB: (m.team_b_ids || []).map((id) => profiles[id]).filter(Boolean),
    submitter: profiles[m.submitted_by] || null,
  });

  const incoming = [];
  const outgoing = [];
  data.map(hydrate).forEach((m) => {
    const myTeam = m.team_a_ids?.includes(userId) ? "A" : m.team_b_ids?.includes(userId) ? "B" : null;
    const subTeam = m.team_a_ids?.includes(m.submitted_by) ? "A" : m.team_b_ids?.includes(m.submitted_by) ? "B" : null;
    if (m.submitted_by === userId) outgoing.push(m);
    else if (myTeam && myTeam !== subTeam) incoming.push(m);
    else if (myTeam) outgoing.push(m); // lo registró tu compañero: también esperas al rival
  });
  return { incoming, outgoing };
}

export async function confirmMatch(matchId) {
  const { data, error } = await supabase.rpc("confirm_match", { p_match_id: matchId });
  if (error) throw friendlyVerificationError(error, "No se pudo confirmar el partido.");
  return data;
}

export async function rejectMatch(matchId, reason = null) {
  const { data, error } = await supabase.rpc("reject_match", { p_match_id: matchId, p_reason: reason });
  if (error) throw friendlyVerificationError(error, "No se pudo rechazar el partido.");
  return data;
}

/* ---------- Render ---------- */

function teamLine(team) {
  return team.map((p) => `${renderAvatarBadge(p, 30)}<b>${escapeHTML(shortName(p))}</b>`).join("");
}

export function renderPendingAlerts(container, { incoming = [], outgoing = [] }) {
  if (!incoming.length && !outgoing.length) {
    container.innerHTML = "";
    container.classList.add("hidden");
    return;
  }
  container.classList.remove("hidden");

  const alerts = incoming.map((m) => {
    const subTeam = m.team_a_ids?.includes(m.submitted_by) ? "A" : "B";
    const subWon = m.winner_team === subTeam;
    const verb = subWon ? "registró una victoria" : "registró una derrota";
    const flip = subTeam === "B"; // muestra el marcador desde el punto de vista de quien lo registró
    const score = flip ? `${m.score_team_b} – ${m.score_team_a}` : `${m.score_team_a} – ${m.score_team_b}`;
    const sets = Array.isArray(m.set_scores) && m.series_format !== "single"
      ? ` (${m.set_scores.map((s) => (flip ? `${s[1]}-${s[0]}` : `${s[0]}-${s[1]}`)).join(", ")})` : "";
    return `
      <article class="match-alert" data-pending="${m.id}">
        <p class="ma-flag">Alerta de partido</p>
        <p class="ma-text"><strong>@${escapeHTML(m.submitter?.username ?? "?")}</strong> ${verb} <span class="ma-score">${score}${sets}</span>. ¿Confirmas este resultado?</p>
        <div class="ma-teams">
          <span class="ma-team">${teamLine(m.teamA)}</span>
          <span class="ma-vs">VS</span>
          <span class="ma-team">${teamLine(m.teamB)}</span>
        </div>
        <p class="ma-meta">${SERIES_LABELS[m.series_format] || "Single Game"}${m.is_dyp ? " · DYP" : ""}${m.competition_id ? " · Torneo" : ""} · el ELO no se mueve hasta que confirmes</p>
        <div class="ma-actions">
          <button class="ma-btn ma-btn--ok" type="button" data-confirm-match="${m.id}">✔ Confirmar Resultado</button>
          <button class="ma-btn ma-btn--no" type="button" data-reject-match="${m.id}">✖ Rechazar</button>
        </div>
      </article>`;
  }).join("");

  const waiting = outgoing.length
    ? `<ul class="ma-waiting">${outgoing.map((m) => `
        <li>
          <span class="live-dot" aria-hidden="true"></span>
          <span>Esperando confirmación del rival · <b>${escapeHTML(scoreLine(m))}</b> vs ${escapeHTML((m.submitted_by && m.team_a_ids?.includes(m.submitted_by) ? m.teamB : m.teamA).map(shortName).join(" & "))}</span>
          <button class="link-btn" type="button" data-reject-match="${m.id}" data-withdraw="1">Retirar</button>
        </li>`).join("")}</ul>`
    : "";

  container.innerHTML = alerts + waiting;
}
