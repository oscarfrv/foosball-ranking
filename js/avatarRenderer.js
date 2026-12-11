/* =========================================================
   Avatares · FOOSLEAGUE
   1) Foto personalizada (profile.avatar_url) → <img> circular
   2) Si no hay foto → figura SVG oficial (profile.avatar):
      - Tornado (sombrero plano + banda diagonal)
      - Tornado CB / counterbalance (agujero central)
      - Garlando (pelo, cuello en V, escudo)
   Todas las figuras comparten viewBox 0 0 64 96.
   Las funciones aceptan un id de figura ('tornado-gold') o un perfil completo.
   ========================================================= */

import { renderMoteDot } from "./trophies.js?v=8.2";

export const DEFAULT_AVATAR = "garlando-blue";

const PALETTES = {
  gold: { base: "#FBBF24", light: "#FDE68A", shade: "#F59E0B", dark: "#B45309" },
  black: { base: "#2B2B2B", light: "#5B5B5B", shade: "#161616", dark: "#000000" },
  blue: { base: "#2563EB", light: "#60A5FA", shade: "#1D4ED8", dark: "#1E3A8A" },
  red: { base: "#DC2626", light: "#F87171", shade: "#B91C1C", dark: "#7F1D1D" },
};

/** Catálogo público (orden del selector). */
export const AVATARS = Object.freeze([
  { id: "garlando-blue", label: "Garlando Blue", style: "garlando", color: "blue" },
  { id: "garlando-red", label: "Garlando Red", style: "garlando", color: "red" },
  { id: "tornado-gold", label: "Tornado Gold", style: "tornado", color: "gold" },
  { id: "tornado-black", label: "Tornado Black", style: "tornado", color: "black" },
  { id: "tornado-cb-gold", label: "Tornado CB Gold", style: "tornado-cb", color: "gold" },
  { id: "tornado-cb-black", label: "Tornado CB Black", style: "tornado-cb", color: "black" },
]);

const AVATAR_BY_ID = Object.fromEntries(AVATARS.map((a) => [a.id, a]));

export function isValidAvatar(id) {
  return Boolean(AVATAR_BY_ID[id]);
}

export function avatarLabel(id) {
  return (AVATAR_BY_ID[id] || AVATAR_BY_ID[DEFAULT_AVATAR]).label;
}

/* ---------- Color libre del muñeco (#RRGGBB) ---------- */
const HEX_RE = /^#[0-9a-f]{6}$/i;
export const isHexColor = (v) => typeof v === "string" && HEX_RE.test(v);

function hexToRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
const toHex = (rgb) => `#${rgb.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, "0")).join("")}`;
const mix = (rgb, target, amount) => rgb.map((v, i) => v + (target[i] - v) * amount);

/** Luminancia relativa WCAG (0 = negro, 1 = blanco). */
export function luminance(hex) {
  const [r, g, b] = hexToRgb(hex).map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/**
 * Paleta derivada de cualquier color + contorno adaptativo:
 * muy claro/blanco → borde oscuro; muy oscuro/negro → borde claro.
 */
export function paletteFromHex(hex) {
  const rgb = hexToRgb(hex);
  const L = luminance(hex);
  return {
    base: hex,
    light: toHex(mix(rgb, [255, 255, 255], 0.38)),
    shade: toHex(mix(rgb, [0, 0, 0], 0.2)),
    dark: toHex(mix(rgb, [0, 0, 0], 0.5)),
    outline: L > 0.62 ? "#1E293B" : L < 0.06 ? "#E2E8F0" : null,
    bg: L > 0.62 ? "#E2E8F0" : toHex(mix(rgb, [255, 255, 255], 0.86)),
  };
}

/** Normaliza la entrada: id de figura (string) o perfil ({ avatar, avatar_url, avatar_fig_color }). */
function resolve(source) {
  if (source && typeof source === "object") {
    return {
      figure: source.avatar || DEFAULT_AVATAR,
      photo: source.avatar_url || null,
      color: isHexColor(source.avatar_fig_color) ? source.avatar_fig_color : null,
    };
  }
  return { figure: source || DEFAULT_AVATAR, photo: null, color: null };
}

function escapeAttr(v) {
  return String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

/** Solo se aceptan URLs http(s) para las fotos. */
function safePhotoUrl(url) {
  if (typeof url !== "string" || !url.trim()) return null;
  try {
    const u = new URL(url, window.location.href);
    return u.protocol === "https:" || u.protocol === "http:" ? u.href : null;
  } catch {
    return null;
  }
}

/** ¿El perfil tiene foto personalizada válida? */
export function hasPhoto(source) {
  return Boolean(safePhotoUrl(resolve(source).photo));
}

/* ---------- Partes compartidas ---------- */

function baseBlock(c, x = 16, w = 32) {
  return `
    <rect x="${x}" y="80" width="${w}" height="13" rx="2.5" fill="${c.base}"/>
    <rect x="${x + w / 2}" y="80" width="${w / 2}" height="13" rx="2.5" fill="${c.shade}"/>
    <rect x="${x}" y="80" width="${w}" height="2.5" fill="${c.dark}" opacity=".35"/>
    <path d="M${x + 4} 91 L${x + 12} 82" stroke="#fff" stroke-width="1.4" stroke-linecap="round" opacity=".35"/>`;
}

/* ---------- Tornado (clásica y con contrapeso) ---------- */

function tornadoSVG(c, counterbalance) {
  const body = "M21 28 H43 Q48 28 48 34 V70 Q48 79 41 80 H23 Q16 79 16 70 V34 Q16 28 21 28 Z";
  const rightHalf = "M32 28 H43 Q48 28 48 34 V70 Q48 79 41 80 H32 Z";

  const detail = counterbalance
    ? `
      <circle cx="32" cy="45" r="4.2" fill="#fff"/>
      <circle cx="32" cy="45" r="4.2" fill="none" stroke="${c.dark}" stroke-width="1" opacity=".35"/>
      <rect x="29" y="54" width="6" height="21" rx="3" fill="${c.dark}" opacity=".55"/>`
    : `
      <path d="M16.6 49 L47.4 36.5 V44 L16.6 56.5 Z" fill="${c.light}" opacity=".55"/>
      <rect x="29" y="57" width="6" height="18" rx="3" fill="#fff"/>`;

  return `
    <!-- brazos / soporte de la barra -->
    <rect x="8" y="31" width="9" height="27" rx="4.5" fill="${c.base}"/>
    <rect x="47" y="31" width="9" height="27" rx="4.5" fill="${c.shade}"/>
    <!-- cuerpo -->
    <path d="${body}" fill="${c.base}"/>
    <path d="${rightHalf}" fill="${c.shade}" opacity=".55"/>
    ${detail}
    <!-- cara -->
    <rect x="21" y="16" width="22" height="15" rx="7" fill="${c.base}"/>
    <rect x="32" y="16" width="11" height="15" rx="6" fill="${c.shade}" opacity=".5"/>
    <!-- sombrero plano Tornado -->
    <path d="M18 17 Q18 5 32 5 Q46 5 46 17 Z" fill="${c.base}"/>
    <path d="M32 5 Q46 5 46 17 H32 Z" fill="${c.shade}" opacity=".6"/>
    <rect x="13" y="15.5" width="38" height="4.5" rx="2.25" fill="${c.shade}"/>
    <rect x="32" y="15.5" width="19" height="4.5" rx="2.25" fill="${c.dark}" opacity=".35"/>
    <path d="M23 12 Q25 7.5 31 7" stroke="#fff" stroke-width="2" stroke-linecap="round" fill="none" opacity=".55"/>
    ${baseBlock(c)}`;
}

/* ---------- Europea (Garlando) ---------- */

function garlandoSVG(c) {
  const torso = "M14 37 Q14 29 24 29 H40 Q50 29 50 37 V49 Q50 55 46 59 L44 80 H20 L18 59 Q14 55 14 49 Z";
  const torsoRight = "M32 29 H40 Q50 29 50 37 V49 Q50 55 46 59 L44 80 H32 Z";

  return `
    <!-- torso -->
    <path d="${torso}" fill="${c.base}"/>
    <path d="${torsoRight}" fill="${c.shade}" opacity=".6"/>
    <!-- piernas -->
    <path d="M32 60 V80" stroke="${c.dark}" stroke-width="1.6" opacity=".45"/>
    <path d="M20.5 59 Q32 63 43.5 59" stroke="${c.dark}" stroke-width="1.2" fill="none" opacity=".3"/>
    <!-- cuello en V -->
    <path d="M25 29.5 L32 39 L39 29.5" stroke="#fff" stroke-width="2.4" fill="none" stroke-linejoin="round"/>
    <path d="M27 29.5 L32 36 L37 29.5 Z" fill="${c.dark}" opacity=".5"/>
    <!-- escudo -->
    <path d="M37.5 35.5 H45.5 V40.5 Q45.5 45 41.5 47 Q37.5 45 37.5 40.5 Z" fill="#fff"/>
    <path d="M39.5 37.5 H43.5 V40.5 Q43.5 43 41.5 44.2 Q39.5 43 39.5 40.5 Z" fill="${c.base}"/>
    <!-- cuello -->
    <rect x="27.5" y="23" width="9" height="8" rx="2" fill="${c.shade}"/>
    <!-- cabeza -->
    <ellipse cx="32" cy="16" rx="9.5" ry="11" fill="${c.base}"/>
    <path d="M32 5 Q41.5 5 41.5 16 Q41.5 27 32 27 Z" fill="${c.shade}" opacity=".45"/>
    <!-- pelo -->
    <path d="M22.4 15 Q21 3.5 32 3.5 Q43 3.5 41.8 13.5 Q37 8.5 30 10.5 Q25.5 11.8 22.4 15 Z" fill="${c.dark}" opacity=".8"/>
    <path d="M26 9 Q29 6 34 6.2" stroke="#fff" stroke-width="1.6" stroke-linecap="round" fill="none" opacity=".45"/>
    ${baseBlock(c, 18, 28)}`;
}

/** SVG puro de una figura oficial (con color libre opcional). */
function figureSVG(id, size, opts = {}) {
  const meta = AVATAR_BY_ID[id] || AVATAR_BY_ID[DEFAULT_AVATAR];
  const c = opts.color ? paletteFromHex(opts.color) : PALETTES[meta.color];
  const inner =
    meta.style === "garlando" ? garlandoSVG(c)
    : meta.style === "tornado-cb" ? tornadoSVG(c, true)
    : tornadoSVG(c, false);

  const width = Math.round((size * 64) / 96);
  const title = opts.title ?? meta.label;
  const cls = opts.className ? ` class="${opts.className}"` : "";
  const a11y = title ? `role="img" aria-label="${title.replace(/"/g, "&quot;")}"` : `aria-hidden="true"`;

  // Contorno adaptativo: siempre contrasta con el fondo, sea el color que sea
  const body = c.outline
    ? `<g stroke="${c.outline}" stroke-width="1.6" stroke-linejoin="round" paint-order="stroke">${inner}</g>`
    : inner;
  return `<svg${cls} xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 96" width="${width}" height="${size}" ${a11y} focusable="false">${body}</svg>`;
}

/**
 * Avatar "de cuerpo entero" (trofeos, setup del partido…).
 * Con foto → <img> circular; sin foto → figura SVG.
 * @param {string|object} source  id de figura o perfil
 * @param {number} size           alto en px
 * @param {{ title?: string, className?: string }} [opts]
 */
export function renderAvatar(source, size = 48, opts = {}) {
  const { figure, photo, color } = resolve(source);
  const url = safePhotoUrl(photo);
  if (url) {
    const alt = opts.title ?? "";
    // Si la foto falla, se sustituye por la figura oficial guardada en el <template>
    return `<img class="photo-figure${opts.className ? " " + opts.className : ""}" src="${escapeAttr(url)}" alt="${escapeAttr(alt)}" width="${size}" height="${size}" loading="lazy" decoding="async" style="width:${size}px;height:${size}px" onerror="this.outerHTML=this.nextElementSibling.innerHTML"><template>${figureSVG(figure, size, { title: "" })}</template>`;
  }
  return figureSVG(figure, size, { ...opts, color });
}

/**
 * Avatar dentro de una "moneda" circular (filas, feed, cabecera, marcador).
 * Con foto → <img> object-fit: cover; sin foto → figura SVG sobre fondo de color.
 */
export function renderAvatarBadge(source, size = 44, opts = {}) {
  const badge = figureBadge(source, size, opts);
  // Campeón vigente de la Gala Golden Ball: mini-trofeo dorado en la esquina
  const dot = source && typeof source === "object" ? renderMoteDot(source.id, size) : "";
  return dot ? `<span class="fig-crowned">${badge}${dot}</span>` : badge;
}

function figureBadge(source, size, opts) {
  const { figure, photo, color } = resolve(source);
  const meta = AVATAR_BY_ID[figure] || AVATAR_BY_ID[DEFAULT_AVATAR];
  const url = safePhotoUrl(photo);
  // Marco cosmético equipado (ItemShop): frame-neon | frame-gold | frame-carbon
  const frame = source && typeof source === "object" && /^frame-[a-z]+$/.test(source.equipped_frame || "")
    ? ` has-frame ${source.equipped_frame}` : "";
  const extra = (opts.className ? " " + opts.className : "") + frame;
  const fallback = figureSVG(meta.id, Math.round(size * 0.86), { title: "", color });
  // Color libre: el fondo de la "moneda" se tiñe con el mismo tono (siempre con contraste)
  const tint = color ? `;--fig-bg:${paletteFromHex(color).bg}` : "";
  const colorCls = color ? " fig-badge--custom" : "";

  if (url) {
    // Si la foto falla al cargar, se sustituye por la figura oficial
    return `<span class="fig-badge fig-badge--photo fig-badge--${meta.color}${colorCls}${extra}" style="--fig-size:${size}px${tint}"><img src="${escapeAttr(url)}" alt="${escapeAttr(opts.title ?? "")}" loading="lazy" decoding="async" onerror="this.parentElement.classList.remove('fig-badge--photo');this.outerHTML=this.nextElementSibling.innerHTML"><template>${fallback}</template></span>`;
  }
  return `<span class="fig-badge fig-badge--${meta.color}${colorCls}${extra}" style="--fig-size:${size}px${tint}">${fallback}</span>`;
}

/** Isotipo de la marca: silueta de muñeco atravesada por la barra. */
export function renderLogoMark(size = 36) {
  return `<svg class="logo-mark" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" width="${size}" height="${size}" aria-hidden="true" focusable="false">
    <rect width="48" height="48" rx="12" fill="#0B192C"/>
    <rect x="3" y="21" width="42" height="4" rx="2" fill="#2563EB"/>
    <circle cx="5" cy="23" r="3" fill="#60A5FA"/>
    <circle cx="43" cy="23" r="3" fill="#60A5FA"/>
    <path d="M24 6.5 Q30 6.5 30 12.5 Q30 17 26.5 18.3 V19.5 H31 Q35 19.5 35 23.5 V28 Q35 30.5 33 32 L32 40 H16 L15 32 Q13 30.5 13 28 V23.5 Q13 19.5 17 19.5 H21.5 V18.3 Q18 17 18 12.5 Q18 6.5 24 6.5 Z" fill="#FFFFFF"/>
    <path d="M21.5 19.8 L24 23.5 L26.5 19.8" stroke="#0B192C" stroke-width="1.4" fill="none" stroke-linejoin="round"/>
    <rect x="15" y="40.5" width="18" height="3.5" rx="1.2" fill="#2563EB"/>
  </svg>`;
}
