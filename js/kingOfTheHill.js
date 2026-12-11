import { supabase } from "./supabaseClient.js?v=8.0";
import { fetchProfilesMap } from "./rankings.js?v=8.0";
import { renderAvatar, renderAvatarBadge } from "./avatarRenderer.js?v=8.0";
import { renderTitle } from "./economy.js?v=8.0";
import { renderReigningMotes } from "./trophies.js?v=8.0";

/* =========================================================
   Rey de la Mesa (King of the Hill)
   El trono cambia solo con partidos 1v1 libres CONFIRMADOS
   (lo decide el servidor en _koth_after_match).
   ========================================================= */

function escapeHTML(value) {
  return String(value ?? "").replace(/[&<>"']/g, (c) => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]
  ));
}

function friendlyKothError(error) {
  const msg = error?.message || "";
  if (msg.includes("king_cannot_queue")) return new Error("El rey no hace fila: defiende el trono.");
  if (["PGRST202", "PGRST205", "42P01"].includes(error?.code)) return new Error("Falta ejecutar supabase/update_v3.sql en Supabase.");
  return new Error("No se pudo actualizar la fila.");
}

export async function fetchKoth(userId) {
  const [profiles, kingRes, queueRes] = await Promise.all([
    fetchProfilesMap(),
    supabase.from("king_of_the_hill").select("king_id, streak, best_streak, crowned_at").eq("id", 1).maybeSingle(),
    supabase.from("koth_queue").select("profile_id, joined_at").order("joined_at", { ascending: true }),
  ]);
  if (kingRes.error || queueRes.error) throw friendlyKothError(kingRes.error || queueRes.error);
  const queue = (queueRes.data || []).map((q, i) => ({ ...q, position: i + 1, player: profiles[q.profile_id] })).filter((q) => q.player);
  return {
    king: kingRes.data?.king_id ? profiles[kingRes.data.king_id] || null : null,
    streak: kingRes.data?.streak || 0,
    bestStreak: kingRes.data?.best_streak || 0,
    crownedAt: kingRes.data?.crowned_at || null,
    queue,
    myPosition: queue.find((q) => q.profile_id === userId)?.position || null,
  };
}

export async function joinQueue() {
  const { data, error } = await supabase.rpc("koth_join_queue");
  if (error) throw friendlyKothError(error);
  return data;
}

export async function leaveQueue() {
  const { error } = await supabase.rpc("koth_leave_queue");
  if (error) throw friendlyKothError(error);
}

function since(iso) {
  if (!iso) return "";
  const mins = Math.max(0, Math.round((Date.now() - new Date(iso)) / 60000));
  if (mins < 60) return `hace ${mins} min`;
  if (mins < 1440) return `hace ${Math.round(mins / 60)} h`;
  return `hace ${Math.round(mins / 1440)} d`;
}

export function renderKoth(container, data, { meId = null } = {}) {
  const { king, streak, bestStreak, crownedAt, queue, myPosition } = data;
  const amKing = king?.id === meId;
  const next = queue[0];

  const throne = king
    ? `
      <div class="koth-throne">
        <div class="koth-portrait">
          <span class="koth-crown" aria-hidden="true">♛</span>
          ${renderAvatar(king, 150, { title: "" })}
        </div>
        <div class="koth-info">
          <p class="eyebrow">King of the Table</p>
          <h3 class="koth-name" title="${escapeHTML(king.full_name)}">${escapeHTML(king.full_name)}</h3>
          ${renderReigningMotes(king.id)}
          <p class="koth-sub">${king.nickname ? `“${escapeHTML(king.nickname)}” ` : ""}${renderTitle(king)}</p>
          <dl class="koth-stats">
            <div><dt>Racha actual</dt><dd>${streak}</dd></div>
            <div><dt>Mejor racha</dt><dd>${bestStreak}</dd></div>
            <div><dt>En el trono</dt><dd class="koth-since">${since(crownedAt)}</dd></div>
          </dl>
        </div>
      </div>`
    : `
      <div class="koth-throne is-empty">
        <span class="koth-crown" aria-hidden="true">♛</span>
        <div class="koth-info">
          <p class="eyebrow">Trono vacante</p>
          <h3 class="koth-name">Sin rey</h3>
          <p class="muted">El ganador del próximo 1v1 libre confirmado se corona.</p>
        </div>
      </div>`;

  const actions = amKing
    ? `<p class="koth-note">Eres el rey. Cada victoria 1v1 confirmada suma a tu racha; si pierdes, el retador toma el trono.</p>`
    : myPosition
      ? `<div class="koth-actions">
           <p class="koth-note">Estás en la fila · posición <b>${myPosition}</b>${myPosition === 1 ? " · ¡te toca!" : ""}</p>
           ${myPosition === 1 && king ? `<button class="btn btn-primary press" type="button" data-koth-challenge="${king.id}">⚔ Retar al Rey</button>` : ""}
           <button class="btn btn-ghost" type="button" data-koth="leave">Salir de la fila</button>
         </div>`
      : `<div class="koth-actions"><button class="btn btn-primary btn-xl press" type="button" data-koth="join">＋ Hacer Fila para Retar</button></div>`;

  const queueList = queue.length
    ? `<ol class="koth-queue">${queue.map((q) => `
        <li class="koth-q${q.profile_id === meId ? " is-me" : ""}${q.position === 1 ? " is-next" : ""}">
          <span class="kq-pos">${q.position}</span>
          ${renderAvatarBadge(q.player, 34)}
          <span class="kq-name" title="${escapeHTML(q.player.full_name)}">${escapeHTML(q.player.full_name)}${renderReigningMotes(q.player.id)}</span>
          <span class="kq-when muted">${q.position === 1 ? "siguiente" : since(q.joined_at)}</span>
        </li>`).join("")}</ol>`
    : `<p class="nm-empty">Nadie en la fila. ${king ? "El rey espera retador." : ""}</p>`;

  container.innerHTML = `
    ${throne}
    ${actions}
    <div class="rule-head"><h3 class="rule-title">Fila de retadores</h3><span class="muted">${queue.length} en espera${next ? ` · sigue ${escapeHTML(next.player.nickname || next.player.full_name.split(" ")[0])}` : ""}</span></div>
    ${queueList}`;
}
