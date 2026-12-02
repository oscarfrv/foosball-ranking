import { supabase } from "./supabaseClient.js?v=5.0";

/* =========================================================
   Economía del club · Foosball Coins y Locker Room
   El saldo y las compras se validan SIEMPRE en el servidor
   (buy_item / equip_item); aquí solo se muestran.
   ========================================================= */

export const REWARDS = Object.freeze({
  participation: 15,
  win: 10,
  shutout: 20,
  technicalGoal: 5,
  welcome: 100,
});

/**
 * Copia local del catálogo sembrado en update_v2.sql.
 * Sirve para pintar títulos / marcos / emotes de otros jugadores sin consultas extra.
 */
export const ITEM_CATALOG = Object.freeze({
  "title-snake-master": { type: "title", name: "Snake Master" },
  "title-wall-goalie": { type: "title", name: "Wall Goalie" },
  "title-pin-specialist": { type: "title", name: "Pin Specialist" },
  "title-bank-sniper": { type: "title", name: "Bank Sniper" },
  "title-pull-machine": { type: "title", name: "Pull Machine" },
  "title-clutch-player": { type: "title", name: "Clutch Player" },
  "title-table-legend": { type: "title", name: "Table Legend" },
  "emote-fire": { type: "emote", name: "On Fire", glyph: "🔥", label: "ON FIRE" },
  "emote-crown": { type: "emote", name: "Crowned", glyph: "👑", label: "KING OF THE TABLE" },
  "emote-ice": { type: "emote", name: "Ice Cold", glyph: "🧊", label: "ICE COLD" },
  "emote-snake": { type: "emote", name: "Snake Bite", glyph: "🐍", label: "SNAKE BITE" },
  "emote-boom": { type: "emote", name: "Boom", glyph: "💥", label: "BOOM!" },
  "emote-goat": { type: "emote", name: "G.O.A.T.", glyph: "🐐", label: "G.O.A.T." },
  "frame-neon": { type: "frame", name: "Neón" },
  "frame-gold": { type: "frame", name: "Oro Pulido" },
  "frame-carbon": { type: "frame", name: "Fibra de Carbono" },
});

const TYPE_LABELS = {
  title: { label: "Títulos", hint: "Se muestran bajo tu apodo en el ranking y el marcador." },
  emote: { label: "Emotes de victoria", hint: "Se despliegan con animación en tu pantalla de victoria." },
  frame: { label: "Marcos de perfil", hint: "Borde cosmético para tu foto o figura." },
};

function escapeHTML(value) {
  return String(value ?? "").replace(/[&<>"']/g, (c) => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]
  ));
}

function friendlyEconomyError(error, fallback) {
  const msg = error?.message || "";
  const map = {
    insufficient_coins: "No te alcanzan las Foosball Coins para ese artículo.",
    already_owned: "Ya tienes ese artículo en tu Locker.",
    item_not_found: "Ese artículo ya no está a la venta.",
    not_owned: "Primero tienes que comprar ese artículo.",
    not_authenticated: "Tu sesión expiró. Vuelve a iniciar sesión.",
  };
  const key = Object.keys(map).find((k) => msg.includes(k));
  if (key) return new Error(map[key]);
  if (["PGRST202", "PGRST205", "42703", "42P01"].includes(error?.code))
    return new Error("Falta ejecutar supabase/update_v2.sql en Supabase.");
  return new Error(fallback);
}

const fmtCoins = (n) => Number(n || 0).toLocaleString("es");

/* ---------- Helpers de cosméticos (usados en toda la app) ---------- */

/** Título equipado como insignia (o cadena vacía). */
export function renderTitle(profile, { size = "sm" } = {}) {
  const item = ITEM_CATALOG[profile?.equipped_title];
  if (!item) return "";
  return `<span class="player-title player-title--${size}">${escapeHTML(item.name)}</span>`;
}

/** Emote de victoria animado (para la pantalla final). */
export function renderEmote(emoteId, playerName = "") {
  const item = ITEM_CATALOG[emoteId];
  if (!item) return "";
  return `
    <div class="victory-emote" role="img" aria-label="${escapeHTML(item.label)}">
      <span class="ve-glyph">${item.glyph}</span>
      <span class="ve-label">${escapeHTML(item.label)}</span>
      ${playerName ? `<span class="ve-player">${escapeHTML(playerName)}</span>` : ""}
    </div>`;
}

export function coinBadge(amount, { signed = false } = {}) {
  const n = Number(amount) || 0;
  const text = signed ? `${n > 0 ? "+" : n < 0 ? "−" : ""}${fmtCoins(Math.abs(n))}` : fmtCoins(n);
  return `<span class="coin-badge${signed && n < 0 ? " is-neg" : ""}"><span class="coin-icon" aria-hidden="true"></span>${text}</span>`;
}

/* ---------- Datos ---------- */

export async function fetchLocker(userId) {
  const [itemsRes, invRes, profileRes, ledgerRes] = await Promise.all([
    supabase.from("shop_items").select("id, item_type, name, description, price, sort_order, meta").eq("active", true).order("sort_order", { ascending: true }),
    supabase.from("user_inventory").select("item_id, item_type, equipped, unlocked_at").eq("profile_id", userId),
    supabase.from("profiles").select("coins, equipped_title, equipped_frame, equipped_emote").eq("id", userId).maybeSingle(),
    supabase.from("coin_ledger").select("amount, reason, details, created_at, match_id").eq("profile_id", userId).order("created_at", { ascending: false }).limit(12),
  ]);
  const err = itemsRes.error || invRes.error || profileRes.error || ledgerRes.error;
  if (err) throw friendlyEconomyError(err, "No se pudo cargar el Locker Room.");
  return {
    items: itemsRes.data || [],
    owned: Object.fromEntries((invRes.data || []).map((i) => [i.item_id, i])),
    coins: profileRes.data?.coins ?? 0,
    equipped: {
      title: profileRes.data?.equipped_title || null,
      frame: profileRes.data?.equipped_frame || null,
      emote: profileRes.data?.equipped_emote || null,
    },
    ledger: ledgerRes.data || [],
  };
}

export async function buyItem(itemId) {
  const { data, error } = await supabase.rpc("buy_item", { p_item_id: itemId });
  if (error) throw friendlyEconomyError(error, "No se pudo completar la compra.");
  return data;
}

export async function equipItem(itemId) {
  const { data, error } = await supabase.rpc("equip_item", { p_item_id: itemId });
  if (error) throw friendlyEconomyError(error, "No se pudo equipar el artículo.");
  return data;
}

export async function unequipItem(itemType) {
  const { data, error } = await supabase.rpc("unequip_item", { p_item_type: itemType });
  if (error) throw friendlyEconomyError(error, "No se pudo quitar el artículo.");
  return data;
}

/* ---------- Render del Locker Room ---------- */

function itemPreview(item) {
  if (item.item_type === "title") return `<span class="player-title player-title--md">${escapeHTML(item.name)}</span>`;
  if (item.item_type === "emote") return `<span class="lk-emote">${escapeHTML(item.meta?.glyph || ITEM_CATALOG[item.id]?.glyph || "★")}</span>`;
  return `<span class="lk-frame-sample fig-badge ${escapeHTML(item.meta?.css || item.id)}" style="--fig-size:44px"></span>`;
}

function ledgerReason(row) {
  if (row.reason === "purchase") return `Compra · ${escapeHTML(row.details?.name || "artículo")}`;
  if (row.reason === "match_reward") {
    const d = row.details || {};
    const parts = [];
    if (d.win) parts.push("victoria");
    if (d.shutout) parts.push("shutout");
    if (d.technical_goals) parts.push(`${d.technical_goals} gol${d.technical_goals === 1 ? "" : "es"} técnico${d.technical_goals === 1 ? "" : "s"}`);
    return `Partido confirmado${parts.length ? ` · ${parts.join(", ")}` : ""}`;
  }
  return escapeHTML(row.reason);
}

/**
 * Locker Room. `vip` = HTML de la vitrina Grand Masters: llega vacío para quien no es
 * miembro admitido, así la sección de Fichas Moradas ni siquiera existe en su DOM.
 */
export function renderLocker(container, data, { vip = "" } = {}) {
  const groups = ["title", "emote", "frame"].map((type) => {
    const items = data.items.filter((i) => i.item_type === type);
    const rows = items.map((item, i) => {
      const owned = Boolean(data.owned[item.id]);
      const equipped = data.equipped[type] === item.id;
      const affordable = data.coins >= item.price;
      const action = equipped
        ? `<button class="lk-btn is-equipped" type="button" data-unequip="${type}">Equipado ✓</button>`
        : owned
          ? `<button class="lk-btn" type="button" data-equip="${escapeHTML(item.id)}">Equipar</button>`
          : `<button class="lk-btn lk-btn--buy" type="button" data-buy="${escapeHTML(item.id)}" ${affordable ? "" : "disabled"}>${coinBadge(item.price)}</button>`;
      return `
        <li class="lk-row${owned ? " is-owned" : ""}${equipped ? " is-equipped" : ""}" style="--i:${i}">
          <span class="lk-preview">${itemPreview(item)}</span>
          <span class="lk-text"><strong>${escapeHTML(item.name)}</strong><small>${escapeHTML(item.description)}</small></span>
          <span class="lk-action">${action}</span>
        </li>`;
    }).join("");
    return `
      <section class="lk-group" aria-labelledby="lk-${type}">
        <div class="rule-head"><h3 id="lk-${type}" class="rule-title">${TYPE_LABELS[type].label}</h3><span class="muted lk-hint">${TYPE_LABELS[type].hint}</span></div>
        <ul class="lk-list">${rows || `<li class="lk-row muted">Sin artículos.</li>`}</ul>
      </section>`;
  }).join("");

  const ledger = data.ledger.length
    ? data.ledger.map((r) => `
        <li class="ledger-row">
          <span>${ledgerReason(r)}</span>
          <span class="muted">${new Date(r.created_at).toLocaleDateString("es", { day: "numeric", month: "short" })}</span>
          ${coinBadge(r.amount, { signed: true })}
        </li>`).join("")
    : `<li class="ledger-row muted">Todavía no hay movimientos. Juega y confirma partidos para ganar monedas.</li>`;

  container.innerHTML = `
    <div class="lk-top">
      <div class="lk-balance">
        <p class="eyebrow">Tu saldo</p>
        <p class="lk-coins">${coinBadge(data.coins)}</p>
        <p class="muted lk-rules">+${REWARDS.participation} por partido confirmado · +${REWARDS.win} victoria · +${REWARDS.shutout} shutout (5–0) · +${REWARDS.technicalGoal} por cada Snake Shot o Bank Shot</p>
      </div>
      <div class="lk-ledger">
        <h3 class="rule-title">Movimientos</h3>
        <ul class="ledger-list">${ledger}</ul>
      </div>
    </div>
    ${vip}
    ${groups}`;
}
