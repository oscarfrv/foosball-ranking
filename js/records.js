import { supabase } from "./supabaseClient.js?v=8.0";
import { fetchProfilesMap, fetchShotSpecialists } from "./rankings.js?v=8.0";
import { renderAvatarBadge } from "./avatarRenderer.js?v=8.0";

/* =========================================================
   Salón de Récords del Club
   Las marcas las calcula el servidor (refresh_club_records)
   tras cada partido confirmado.
   ========================================================= */

const RECORDS = [
  { key: "longest_win_streak", title: "Mayor racha invicto", unit: (v) => `victoria${v === 1 ? "" : "s"} seguidas` },
  { key: "biggest_comeback", title: "Mayor remontada", unit: (v) => `gol${v === 1 ? "" : "es"} de desventaja superados` },
  { key: "most_snake_shots", title: "Más Snake Shots", unit: (v) => `Snake Shot${v === 1 ? "" : "s"} anotados` },
];

function escapeHTML(value) {
  return String(value ?? "").replace(/[&<>"']/g, (c) => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]
  ));
}

export async function fetchRecords() {
  const [profiles, { data, error }, specialists] = await Promise.all([
    fetchProfilesMap(),
    supabase.from("club_records").select("record_key, profile_id, value, match_id, details, updated_at"),
    fetchShotSpecialists().catch(() => null),
  ]);
  if (error) return null; // sin update_v3: la sección se oculta
  const byKey = Object.fromEntries((data || []).map((r) => [r.record_key, r]));
  // "Más Snake Shots" = "Rey del Snake Shot" de SPECIALIST: MISMA fuente, mismo líder y misma cifra
  const snake = specialists?.find((s) => s.key === "snake");
  if (snake) {
    byKey.most_snake_shots = snake.leader
      ? { record_key: "most_snake_shots", profile_id: snake.leader.player.id, value: snake.leader.count, details: {} }
      : undefined;
  }
  return RECORDS.map((def) => {
    const r = byKey[def.key];
    const team = Array.isArray(r?.details?.players) ? r.details.players.map((id) => profiles[id]).filter(Boolean) : null;
    return { ...def, record: r || null, holder: r ? profiles[r.profile_id] || null : null, team };
  });
}

export function renderRecords(container, rows) {
  if (!rows) {
    container.innerHTML = "";
    container.classList.add("hidden");
    return;
  }
  container.classList.remove("hidden");
  container.innerHTML = `
    <div class="rule-head"><h3 class="rule-title">Salón de Récords del Club</h3><span class="muted">Marcas históricas</span></div>
    <ol class="records-list">
      ${rows.map((row, i) => {
        const v = Number(row.record?.value) || 0;
        const who = row.team?.length > 1 ? row.team : row.holder ? [row.holder] : [];
        return `
          <li class="record-row" style="--i:${i}">
            <span class="rec-num">${row.record ? v : `<span class="rec-dash" aria-hidden="true">—</span>`}</span>
            <span class="rec-text">
              <strong>${row.title}</strong>
              <small>${row.record ? row.unit(v) : `<span class="status-badge">Pendiente</span> Sin marca todavía`}</small>
            </span>
            <span class="rec-holder">
              ${who.length
                ? `${who.map((p) => renderAvatarBadge(p, 32)).join("")}<b title="${escapeHTML(who.map((p) => p.full_name).join(" & "))}">${escapeHTML(who.map((p) => p.nickname || p.full_name).join(" & "))}</b>`
                : row.record ? `<span class="status-badge">Vacante</span>` : ""}
            </span>
          </li>`;
      }).join("")}
    </ol>`;
}
