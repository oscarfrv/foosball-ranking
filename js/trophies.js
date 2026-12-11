import { supabase } from "./supabaseClient.js?v=8.0";
import { readCache, writeCache } from "./offlineCache.js?v=8.0";

/* =========================================================
   Trofeos FOOSLEAGUE · 10 esculturas SVG originales
   6 de la Gala Golden Ball + 4 de torneos, motes vigentes,
   vitrina permanente, salón de exhibición y ceremonia.
   (Este módulo no importa a avatarRenderer: es al revés.)
   ========================================================= */

export const TROPHIES = Object.freeze({
  golden_ball: { kind: "gala", name: "Balón de Oro", sculpture: "Balón de Oro FOOSLEAGUE", subtitle: "Mejor jugador del semestre", mote: "THE BEST IN THE GAME" },
  golden_boy: { kind: "gala", name: "Golden Boy", sculpture: "Antorcha y Estrella Ascendente", subtitle: "Mejor novato del semestre", mote: "THE GOLDEN PRODIGY" },
  best_offensive: { kind: "gala", name: "Best Offensive", sculpture: "Cáliz Cometa Supersónico", subtitle: "Mejor jugador ofensivo del semestre", mote: "LETHAL STRIKER" },
  best_defensive: { kind: "gala", name: "Best Defensive", sculpture: "Prisma Cero Absoluto", subtitle: "Mejor jugador defensivo del semestre", mote: "ICE-COLD DEFENSE" },
  best_doubles_team: { kind: "gala", name: "Best Doubles Team", sculpture: "Trofeo Pacto Gemelo", subtitle: "Mejor dupla del semestre", mote: "DUO DEMON" },
  rising_star: { kind: "gala", name: "Rising Star", sculpture: "Obelisco Supernova", subtitle: "Jugador revelación del semestre", mote: "THE WILDCARD" },
  tourney_league: { kind: "tourney", name: "Corona de Liga", sculpture: "Meisterschale", subtitle: "Campeón de Liga" },
  tourney_knockout: { kind: "tourney", name: "Copa de Eliminación", sculpture: "La Orejona", subtitle: "Campeón de Eliminación Directa" },
  tourney_dyp: { kind: "tourney", name: "Copa Alquimia DYP", sculpture: "Doble hélice", subtitle: "Campeón de DYP" },
  tourney_goal_rotation: { kind: "tourney", name: "Cáliz Fuego Rápido", sculpture: "Llama esculpida", subtitle: "Campeón de Rotación por Gol" },
});
export const GALA_KEYS = Object.freeze(Object.keys(TROPHIES).filter((k) => TROPHIES[k].kind === "gala"));
export const TOURNEY_KEYS = Object.freeze(Object.keys(TROPHIES).filter((k) => TROPHIES[k].kind === "tourney"));

function escapeHTML(value) {
  return String(value ?? "").replace(/[&<>"']/g, (c) => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]
  ));
}

/* =========================================================
   SVG · materiales y geometría
   ========================================================= */
let seq = 0;
const f1 = (n) => Math.round(n * 10) / 10;
const polar = (cx, cy, r, deg) => [f1(cx + r * Math.cos((deg * Math.PI) / 180)), f1(cy + r * Math.sin((deg * Math.PI) / 180))];
const pts = (list) => list.map((p) => p.join(",")).join(" ");

function materials(id) {
  // userSpaceOnUse: los trazos rectos (sin área) también reciben el degradado
  return `<defs>
    <linearGradient id="${id}g" gradientUnits="userSpaceOnUse" x1="30" y1="10" x2="130" y2="190"><stop offset="0" stop-color="#FFF6B7"/><stop offset=".42" stop-color="#F59E0B"/><stop offset="1" stop-color="#92400E"/></linearGradient>
    <linearGradient id="${id}m" gradientUnits="userSpaceOnUse" x1="36" y1="0" x2="124" y2="0"><stop offset="0" stop-color="#7A3E08"/><stop offset=".22" stop-color="#F0B93C"/><stop offset=".42" stop-color="#FFF6B7"/><stop offset=".62" stop-color="#E09A1A"/><stop offset="1" stop-color="#6B3306"/></linearGradient>
    <linearGradient id="${id}d" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#D98A12"/><stop offset="1" stop-color="#6B3306"/></linearGradient>
    <linearGradient id="${id}o" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#3A455C"/><stop offset=".35" stop-color="#141B2B"/><stop offset="1" stop-color="#04060B"/></linearGradient>
    <linearGradient id="${id}s" gradientUnits="userSpaceOnUse" x1="44" y1="0" x2="118" y2="0"><stop offset="0" stop-color="#64748B"/><stop offset=".28" stop-color="#F8FAFC"/><stop offset=".5" stop-color="#CBD5E1"/><stop offset=".72" stop-color="#FFFFFF"/><stop offset="1" stop-color="#475569"/></linearGradient>
    <linearGradient id="${id}i" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#F0F9FF"/><stop offset=".5" stop-color="#7DD3FC"/><stop offset="1" stop-color="#0284C7"/></linearGradient>
    <radialGradient id="${id}b" cx=".36" cy=".3" r=".78"><stop offset="0" stop-color="#FFFBE0"/><stop offset=".3" stop-color="#FDE68A"/><stop offset=".62" stop-color="#F59E0B"/><stop offset="1" stop-color="#7A3E08"/></radialGradient>
    <radialGradient id="${id}h" cx=".4" cy=".36" r=".72"><stop offset="0" stop-color="#FFFFFF"/><stop offset=".3" stop-color="#FDE68A"/><stop offset=".62" stop-color="#F97316"/><stop offset="1" stop-color="#C81E32"/></radialGradient>
    <radialGradient id="${id}w"><stop offset="0" stop-color="#FDE68A" stop-opacity=".5"/><stop offset="1" stop-color="#F59E0B" stop-opacity="0"/></radialGradient>
  </defs>`;
}

/** Pedestal de obsidiana con filos de oro (y = borde superior). */
function pedestal(id, y = 160) {
  return `
    <path d="M58 ${y} H102 L108 ${y + 13} H52 Z" fill="url(#${id}o)"/>
    <path d="M58 ${y} H102" stroke="url(#${id}m)" stroke-width="2.4" stroke-linecap="round"/>
    <rect x="44" y="${y + 13}" width="72" height="15" rx="1.5" fill="url(#${id}o)"/>
    <rect x="44" y="${y + 13}" width="72" height="2.6" rx="1.3" fill="url(#${id}m)"/>
    <path d="M50 ${y + 25} L62 ${y + 16}" stroke="#fff" stroke-width="1.4" stroke-linecap="round" opacity=".22"/>
    <rect x="38" y="${y + 28}" width="84" height="5.5" rx="2" fill="url(#${id}m)"/>`;
}

/** Estrella facetada: cada punta con una cara de luz y otra de sombra. */
function facetedStar(cx, cy, n, R, r, light, dark, rot = -90) {
  let out = "";
  for (let k = 0; k < n; k++) {
    const a = rot + (k * 360) / n;
    const tip = polar(cx, cy, R, a);
    const L = polar(cx, cy, r, a - 180 / n);
    const D = polar(cx, cy, r, a + 180 / n);
    out += `<polygon points="${pts([[cx, cy], L, tip])}" fill="${light}"/><polygon points="${pts([[cx, cy], tip, D])}" fill="${dark}"/>`;
  }
  return out;
}

const glow = (id, cx, cy, r) => `<circle class="tr-glow" cx="${cx}" cy="${cy}" r="${r}" fill="url(#${id}w)"/>`;

const SCULPT = {
  /* Balón facetado clásico, laureles y pedestal */
  golden_ball(id) {
    const cx = 80, cy = 74, R = 44;
    let seams = "", patches = "";
    const center = [];
    for (let k = 0; k < 5; k++) {
      const a = -90 + k * 72;
      center.push(polar(cx, cy, 16, a));
      const p = polar(cx, cy, 16, a), q = polar(cx, cy, 28, a);
      const e1 = polar(cx, cy, 37, a - 19), e2 = polar(cx, cy, 37, a + 19), o1 = polar(cx, cy, 47, a - 13), o2 = polar(cx, cy, 47, a + 13);
      const n1 = polar(cx, cy, 37, a + 72 - 19), mid = polar(cx, cy, 33, a + 36);
      patches += `<polygon points="${pts([q, e2, o2, o1, e1])}"/>`;
      seams += `<path d="M${p} L${q} M${e2} L${mid} L${n1} M${mid} L${polar(cx, cy, 46, a + 36)}"/>`;
    }
    let leaves = "";
    for (const side of [-1, 1]) {
      for (let k = 0; k < 8; k++) {
        const deg = 100 + k * 15;
        for (const [off, tilt] of [[52, 26], [60, -22]]) {
          const [x, y] = polar(0, 0, off, deg);
          const px = f1(cx + (side === -1 ? x : -x)), py = f1(cy + y);
          const rot = (side === -1 ? deg + 90 + tilt : 90 - deg - tilt);
          leaves += `<ellipse cx="${px}" cy="${py}" rx="8.4" ry="3.1" transform="rotate(${rot} ${px} ${py})" fill="url(#${id}${off === 52 ? "g" : "d"})"/>`;
        }
      }
    }
    const arc = `<path d="M${polar(cx, cy, 56, 96)} A56 56 0 0 1 ${polar(cx, cy, 56, 212)} M${polar(cx, cy, 56, 84)} A56 56 0 0 0 ${polar(cx, cy, 56, -32)}" fill="none" stroke="url(#${id}g)" stroke-width="2"/>`;
    return `${glow(id, cx, cy, 76)}${arc}${leaves}
      <clipPath id="${id}c"><circle cx="${cx}" cy="${cy}" r="${R}"/></clipPath>
      <circle cx="${cx}" cy="${cy}" r="${R}" fill="url(#${id}b)"/>
      <g clip-path="url(#${id}c)"><g fill="url(#${id}d)" opacity=".9">${patches}<polygon points="${pts(center)}"/></g>
        <g fill="none" stroke="#6B3306" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" opacity=".8">${seams}</g>
        <ellipse cx="64" cy="50" rx="17" ry="9" transform="rotate(-38 64 50)" fill="#fff" opacity=".42"/></g>
      <path d="M70 117 H90 L86 132 Q85 146 96 160 H64 Q75 146 74 132 Z" fill="url(#${id}m)"/>
      <rect x="66" y="128" width="28" height="4.6" rx="2.3" fill="url(#${id}d)"/>
      ${pedestal(id)}`;
  },

  /* Antorcha de oro pulido con estrella de cinco puntas en oro y platino */
  golden_boy(id) {
    return `${glow(id, 80, 46, 62)}
      <path d="M72 160 L75 112 H85 L88 160 Z" fill="url(#${id}m)"/>
      <path d="M78.6 116 L77.6 156" stroke="#fff" stroke-width="1.6" stroke-linecap="round" opacity=".5"/>
      <path d="M46 78 Q50 108 72 114 H88 Q110 108 114 78 Z" fill="url(#${id}m)"/>
      <path d="M57 84 Q60 100 74 108 M80 84 V108 M103 84 Q100 100 86 108" fill="none" stroke="#7A3E08" stroke-width="1.5" opacity=".55"/>
      <ellipse cx="80" cy="78" rx="34" ry="6.5" fill="url(#${id}g)"/><ellipse cx="80" cy="78" rx="27" ry="4" fill="#0B0F1A"/>
      <rect x="69" y="112" width="22" height="6" rx="3" fill="url(#${id}g)"/><rect x="67" y="152" width="26" height="6" rx="3" fill="url(#${id}g)"/>
      ${facetedStar(80, 44, 5, 38, 16, "#FFF6B7", "#D98A12")}
      ${facetedStar(80, 44, 5, 19, 8, "#FFFFFF", "#CBD5E1")}
      <path d="M118 22 v10 M113 27 h10 M40 34 v7 M36.5 37.5 h7" stroke="#FDE68A" stroke-width="1.8" stroke-linecap="round"/>
      ${pedestal(id)}`;
  },

  /* Cometa dorado con triple estela sobre cáliz de obsidiana */
  best_offensive(id) {
    return `${glow(id, 108, 42, 48)}
      <path d="M78 118 C44 108 34 84 40 58 C48 84 62 92 92 60 C96 72 92 100 78 118 Z" fill="url(#${id}d)"/>
      <path d="M78 118 C54 106 48 92 52 76 C62 90 76 82 96 52 C102 68 98 98 78 118 Z" fill="#C81E32"/>
      <path d="M78 118 C64 106 60 98 64 88 C74 92 88 76 102 48 C108 70 102 100 78 118 Z" fill="url(#${id}g)"/>
      <path d="M79 112 C72 104 74 98 80 92 C90 84 96 72 104 54" fill="none" stroke="#FFFBE0" stroke-width="2.2" stroke-linecap="round" opacity=".85"/>
      <circle cx="109" cy="40" r="24" fill="url(#${id}h)"/>
      <path d="M94 30 A19 19 0 0 1 112 20" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round" opacity=".8"/>
      <path d="M48 112 H112 L99 140 H61 Z" fill="url(#${id}o)" stroke="url(#${id}m)" stroke-width="2" stroke-linejoin="round"/>
      <path d="M48 112 L72 140 M112 112 L88 140 M80 112 L72 140 M80 112 L88 140" stroke="url(#${id}m)" stroke-width="1.3" opacity=".8"/>
      <path d="M48 112 H112" stroke="url(#${id}m)" stroke-width="3.4" stroke-linecap="round"/>
      <path d="M72 140 H88 L92 160 H68 Z" fill="url(#${id}m)"/><rect x="66" y="147" width="28" height="4.4" rx="2.2" fill="#C81E32"/>
      ${pedestal(id)}`;
  },

  /* Cristales de hielo suspendidos en dos anillos orbitales de oro */
  best_defensive(id) {
    const ring = (rot, half) => `<path d="M16 78 A64 19 0 0 ${half ? 0 : 1} 144 78" transform="rotate(${rot} 80 78)" fill="none" stroke="url(#${id}g)" stroke-width="${half ? 5.4 : 3.4}" ${half ? "" : 'opacity=".65"'}/>`;
    const tip = (rot) => `<g transform="rotate(${rot} 80 78)"><path d="M16 70 L8 78 L16 86 L21 78 Z M144 70 L152 78 L144 86 L139 78 Z" fill="url(#${id}g)"/></g>`;
    return `<circle class="tr-glow" cx="80" cy="78" r="60" fill="#38BDF8" opacity=".12"/>
      ${ring(-27, false)}${ring(27, false)}
      <g stroke="#E0F2FE" stroke-width=".9" stroke-linejoin="round">
        <polygon points="55,62 62,52 68,66 66,100 59,108 53,92" fill="url(#${id}i)" opacity=".82"/>
        <polygon points="105,56 98,48 92,64 94,100 101,110 107,90" fill="url(#${id}i)" opacity=".82"/>
        <polygon points="80,20 96,46 92,112 80,132 68,112 64,46" fill="url(#${id}i)"/>
        <polygon points="80,20 64,46 78,52" fill="#F8FDFF"/><polygon points="80,20 96,46 78,52" fill="#BAE6FD"/>
        <polygon points="64,46 78,52 76,114 68,112" fill="#E0F2FE" opacity=".95"/><polygon points="78,52 96,46 92,112 76,114" fill="#38BDF8" opacity=".75"/>
        <polygon points="68,112 76,114 80,132" fill="#7DD3FC"/><polygon points="76,114 92,112 80,132" fill="#0284C7" opacity=".85"/>
      </g>
      <path d="M71 54 L70.5 102" stroke="#fff" stroke-width="2.2" stroke-linecap="round" opacity=".9"/>
      ${ring(-27, true)}${ring(27, true)}${tip(-27)}${tip(27)}
      <path d="M80 136 L86 148 L92 160 H68 L74 148 Z" fill="url(#${id}m)"/>
      <path d="M60 160 Q62 144 76 140 M100 160 Q98 144 84 140" fill="none" stroke="url(#${id}m)" stroke-width="3.6" stroke-linecap="round"/>
      ${pedestal(id)}`;
  },

  /* Dos atletas de oro: flexión simétrica y apretón de manos sobre doble columna */
  best_doubles_team(id) {
    const athlete = `
      <g fill="none" stroke-linecap="round" stroke-linejoin="round">
        <path d="M49 92 L43 112 L46 132 M57 92 L64 111 L60 132" stroke="#6B3306" stroke-width="12.4"/>
        <path d="M49 92 L43 112 L46 132 M57 92 L64 111 L60 132" stroke="url(#${id}g)" stroke-width="10"/>
        <path d="M42 57 L24 60 L27 37" stroke="#6B3306" stroke-width="11.4"/>
        <path d="M42 57 L24 60 L27 37" stroke="url(#${id}g)" stroke-width="9"/>
      </g>
      <ellipse cx="32" cy="54" rx="9" ry="6.4" transform="rotate(-8 32 54)" fill="url(#${id}g)"/>
      <circle cx="27" cy="34" r="6.4" fill="url(#${id}g)" stroke="#6B3306" stroke-width="1"/>
      <path d="M39 50 Q53 44 67 51 L63 76 Q62 88 60 96 H46 Q44 88 43 76 Z" fill="url(#${id}g)" stroke="#6B3306" stroke-width="1.2" stroke-linejoin="round"/>
      <path d="M53 54 V90 M45 63 Q53 69 61 63 M46.5 75 H59.5 M47.5 83 H58.5" fill="none" stroke="#7A3E08" stroke-width="1.4" stroke-linecap="round" opacity=".7"/>
      <rect x="49" y="40" width="8" height="9" rx="3" fill="url(#${id}d)"/>
      <ellipse cx="53" cy="32" rx="8.4" ry="10" fill="url(#${id}g)" stroke="#6B3306" stroke-width="1.2"/>
      <path d="M41 132 H51 M55 132 H66" stroke="url(#${id}d)" stroke-width="6" stroke-linecap="round"/>
      <path d="M66 54 L72 70 L80 77" fill="none" stroke="#6B3306" stroke-width="10.6" stroke-linecap="round" stroke-linejoin="round"/>
      <path d="M66 54 L72 70 L80 77" fill="none" stroke="url(#${id}g)" stroke-width="8.4" stroke-linecap="round" stroke-linejoin="round"/>`;
    const column = (x) => `<rect x="${x}" y="138" width="30" height="5" rx="1.5" fill="url(#${id}g)"/><rect x="${x + 4}" y="143" width="22" height="18" fill="url(#${id}m)"/><path d="M${x + 9} 144 V160 M${x + 15} 144 V160 M${x + 21} 144 V160" stroke="#6B3306" stroke-width="1.5" opacity=".6"/>`;
    return `${glow(id, 80, 74, 72)}${athlete}<g transform="translate(160 0) scale(-1 1)">${athlete}</g>
      <circle cx="80" cy="77" r="7.4" fill="url(#${id}b)" stroke="#6B3306" stroke-width="1.2"/>
      <path d="M76 74 Q80 78 84 74 M76.5 79.5 Q80 82 83.5 79.5" fill="none" stroke="#6B3306" stroke-width="1.3" stroke-linecap="round"/>
      <path d="M80 56 v9 M71 60 l4 6 M89 60 l-4 6" stroke="#FDE68A" stroke-width="1.8" stroke-linecap="round"/>
      ${column(38)}${column(92)}${pedestal(id)}`;
  },

  /* Monolito de obsidiana y oro líquido en espiral con estrella de cuatro puntas */
  rising_star(id) {
    const half = (y) => 6 + ((y - 58) / 102) * 19; // mitad del ancho a cada altura
    let bands = "";
    for (let k = 0; k < 6; k++) {
      const y0 = 152 - k * 17, y1 = y0 - 22;
      const a = half(y0), b = half(Math.max(58, y1));
      const t = 7 - k * 0.8;
      bands += `<path d="M${f1(80 - a)} ${y0} C${f1(80 - a * 0.2)} ${y0 + 2} ${f1(80 + b * 0.5)} ${f1(y1 + 12)} ${f1(80 + b)} ${y1} V${f1(y1 + t)} C${f1(80 + b * 0.5)} ${f1(y1 + 13 + t)} ${f1(80 - a * 0.2)} ${f1(y0 + 2 + t)} ${f1(80 - a)} ${f1(y0 + t)} Z" fill="url(#${id}g)"/>`;
    }
    return `${glow(id, 80, 36, 56)}
      <clipPath id="${id}c"><path d="M55 160 C60 128 66 92 74 58 H86 C94 92 100 128 105 160 Z"/></clipPath>
      <path d="M55 160 C60 128 66 92 74 58 H86 C94 92 100 128 105 160 Z" fill="url(#${id}o)"/>
      <g clip-path="url(#${id}c)">${bands}<path d="M80 58 L105 160 H86 Z" fill="#000" opacity=".28"/></g>
      <path d="M72 88 L66 124" stroke="#fff" stroke-width="1.6" stroke-linecap="round" opacity=".35"/>
      ${facetedStar(80, 36, 4, 35, 9, "#FFFBE0", "#F59E0B")}
      ${facetedStar(80, 36, 4, 16, 5, "#FFFFFF", "#FDE68A", -45)}
      <path d="M72 60 H88" stroke="url(#${id}g)" stroke-width="4" stroke-linecap="round"/>
      ${pedestal(id)}`;
  },

  /* Plato ceremonial con grabado radial */
  tourney_league(id) {
    const cx = 80, cy = 80;
    let radial = "", studs = "";
    for (let k = 0; k < 40; k++) radial += `<path d="M${polar(cx, cy, 33, k * 9)} L${polar(cx, cy, 47, k * 9)}"/>`;
    for (let k = 0; k < 16; k++) { const [x, y] = polar(cx, cy, 57.5, k * 22.5); studs += `<circle cx="${x}" cy="${y}" r="3.6" fill="url(#${id}b)" stroke="#6B3306" stroke-width=".8"/>`; }
    return `${glow(id, cx, cy, 80)}
      <path d="M58 160 L72 128 M102 160 L88 128" stroke="url(#${id}m)" stroke-width="6" stroke-linecap="round"/>
      <circle cx="${cx}" cy="${cy}" r="66" fill="url(#${id}g)"/><circle cx="${cx}" cy="${cy}" r="64" fill="none" stroke="#FFF6B7" stroke-width="1.4" opacity=".8"/>
      <circle cx="${cx}" cy="${cy}" r="51" fill="url(#${id}b)" stroke="#92400E" stroke-width="1.6"/>
      <g stroke="#7A3E08" stroke-width="1.5" opacity=".55">${radial}</g>${studs}
      <circle cx="${cx}" cy="${cy}" r="31" fill="url(#${id}g)" stroke="#7A3E08" stroke-width="1.6"/>
      <circle cx="${cx}" cy="${cy}" r="24" fill="url(#${id}o)" stroke="url(#${id}m)" stroke-width="2"/>
      ${facetedStar(cx, cy, 5, 17, 7, "#FFF6B7", "#D98A12")}
      <path d="M34 46 A58 58 0 0 1 62 25" fill="none" stroke="#fff" stroke-width="4" stroke-linecap="round" opacity=".5"/>
      ${pedestal(id)}`;
  },

  /* Ánfora de plata con grandes asas y corona real */
  tourney_knockout(id) {
    const handle = `<path d="M54 52 C20 36 14 88 66 106" fill="none" stroke="#475569" stroke-width="9.6" stroke-linecap="round"/><path d="M54 52 C20 36 14 88 66 106" fill="none" stroke="url(#${id}s)" stroke-width="7" stroke-linecap="round"/><path d="M50 56 C28 46 24 82 60 99" fill="none" stroke="url(#${id}g)" stroke-width="1.6" opacity=".9"/>`;
    return `${glow(id, 80, 66, 70)}${handle}<g transform="translate(160 0) scale(-1 1)">${handle}</g>
      <path d="M53 46 C48 84 58 108 73 120 L70 146 Q66 154 60 160 H100 Q94 154 90 146 L87 120 C102 108 112 84 107 46 Z" fill="url(#${id}s)"/>
      <path d="M52 64 Q80 74 108 64 M55 86 Q80 97 105 86" fill="none" stroke="url(#${id}m)" stroke-width="3"/>
      <path d="M63 56 C61 84 66 102 76 114" fill="none" stroke="#fff" stroke-width="3.4" stroke-linecap="round" opacity=".75"/>
      <rect x="68" y="118" width="24" height="6" rx="3" fill="url(#${id}g)"/>
      <ellipse cx="80" cy="46" rx="28" ry="6.4" fill="url(#${id}g)"/><ellipse cx="80" cy="46" rx="23" ry="4" fill="#1E293B"/>
      <path d="M58 40 L54 14 L67 26 L80 8 L93 26 L106 14 L102 40 Z" fill="url(#${id}g)" stroke="#7A3E08" stroke-width="1.4" stroke-linejoin="round"/>
      <rect x="57" y="35" width="46" height="7" rx="2" fill="url(#${id}m)"/>
      <g fill="url(#${id}b)"><circle cx="54" cy="13" r="3.6"/><circle cx="80" cy="7" r="4.2"/><circle cx="106" cy="13" r="3.6"/></g>
      <g fill="#C81E32"><circle cx="68" cy="38.5" r="2.2"/><circle cx="92" cy="38.5" r="2.2"/></g><circle cx="80" cy="38.5" r="2.6" fill="#38BDF8"/>
      ${pedestal(id)}`;
  },

  /* Doble hélice de cintas doradas con esfera */
  tourney_dyp(id) {
    const strand = (phase) => {
      const segs = { back: "", front: "" };
      let prev = null;
      for (let k = 0; k <= 72; k++) {
        const t = k / 72, a = phase + t * Math.PI * 3;
        const amp = 13 + 13 * (1 - t);
        const p = [f1(80 + Math.sin(a) * amp), f1(158 - t * 92)];
        if (prev) segs[Math.cos(a) >= 0 ? "front" : "back"] += `M${prev} L${p} `;
        prev = p;
      }
      return segs;
    };
    const s1 = strand(0), s2 = strand(Math.PI);
    const draw = (d, w, stroke) => `<path d="${d}" fill="none" stroke="${stroke}" stroke-width="${w}" stroke-linecap="round"/>`;
    let rungs = "";
    for (let k = 1; k < 12; k++) {
      const t = k / 12, a = t * Math.PI * 3, amp = (13 + 13 * (1 - t)) * Math.sin(a), y = f1(158 - t * 92);
      if (Math.abs(amp) > 6) rungs += `<path d="M${f1(80 - amp)} ${y} H${f1(80 + amp)}"/>`;
    }
    return `${glow(id, 80, 44, 60)}
      ${draw(s1.back + s2.back, 9, "#4A2405")}${draw(s1.back + s2.back, 6.4, `url(#${id}d)`)}
      <g stroke="#FDE68A" stroke-width="1.8" opacity=".75">${rungs}</g>
      ${draw(s1.front + s2.front, 11, "#4A2405")}${draw(s1.front + s2.front, 8, `url(#${id}g)`)}${draw(s1.front + s2.front, 1.6, "#FFFBE0")}
      <path d="M62 62 Q80 76 98 62" fill="none" stroke="url(#${id}m)" stroke-width="5" stroke-linecap="round"/>
      <circle cx="80" cy="42" r="26" fill="url(#${id}b)"/>
      <path d="M56 34 Q80 46 104 34 M56 50 Q80 62 104 50" fill="none" stroke="#7A3E08" stroke-width="1.6" opacity=".5"/>
      <ellipse cx="70" cy="29" rx="9" ry="5" transform="rotate(-35 70 29)" fill="#fff" opacity=".55"/>
      ${pedestal(id)}`;
  },

  /* Trofeo afilado de llamas con esfera incandescente en la punta */
  tourney_goal_rotation(id) {
    return `${glow(id, 80, 60, 70)}
      <path d="M78 160 C48 148 42 118 54 92 C54 108 60 112 64 112 C56 84 70 66 80 34 C90 66 104 84 96 112 C100 112 106 108 106 92 C118 118 112 148 82 160 Z" fill="url(#${id}d)"/>
      <path d="M79 158 C58 146 54 124 64 104 C66 114 70 116 72 114 C66 88 76 70 80 46 C84 70 94 88 88 114 C90 116 94 114 96 104 C106 124 102 146 81 158 Z" fill="url(#${id}g)"/>
      <path d="M80 152 C68 142 66 126 74 112 C76 98 78 88 80 74 C82 88 84 98 86 112 C94 126 92 142 80 152 Z" fill="#C81E32"/>
      <path d="M80 148 C73 140 73 128 80 106 C87 128 87 140 80 148 Z" fill="#FDE68A"/>
      <path d="M66 122 C64 132 67 142 74 149 M60 106 C55 118 56 130 60 138" fill="none" stroke="#FFFBE0" stroke-width="2" stroke-linecap="round" opacity=".7"/>
      <circle cx="80" cy="28" r="17" fill="url(#${id}h)"/>
      <path d="M69 22 A13 13 0 0 1 81 14.5" fill="none" stroke="#fff" stroke-width="2.6" stroke-linecap="round" opacity=".85"/>
      <path d="M80 4 v-2 M60 14 l-4 -4 M100 14 l4 -4 M56 30 h-6 M104 30 h6" stroke="#FDE68A" stroke-width="2" stroke-linecap="round"/>
      <path d="M64 154 Q80 166 96 154 L98 161 H62 Z" fill="url(#${id}m)"/>
      ${pedestal(id)}`;
  },
};

/** Escultura en alta definición. */
export function renderTrophySVG(key, size = 160, { title } = {}) {
  const t = TROPHIES[key];
  if (!t) return "";
  const id = `tr${++seq}`;
  const label = title ?? t.name;
  return `<svg class="tr-svg" viewBox="0 0 160 200" width="${Math.round(size * 0.8)}" height="${size}" ${label ? `role="img" aria-label="${escapeHTML(label)}"` : 'aria-hidden="true"'} focusable="false">${materials(id)}${SCULPT[key](id)}</svg>`;
}

/* ---------- Mini-trofeo (icono plano, sin degradados: se repite mucho en listas) ---------- */
const MINI = {
  golden_ball: '<circle cx="8" cy="6" r="4.6"/><path d="M8 3.6 10.2 5.2 9.4 7.8H6.6L5.8 5.2Z" fill="#7A3E08"/>',
  golden_boy: '<path d="M8 .8 9.6 4.6 13.6 4.9 10.5 7.5 11.5 11.4 8 9.3 4.5 11.4 5.5 7.5 2.4 4.9 6.4 4.6Z"/>',
  best_offensive: '<circle cx="11" cy="4.2" r="3.2"/><path d="M8.4 5.2 2 11.4 6.6 9.8 5 12 10.4 8Z"/>',
  best_defensive: '<path d="M8 .6 11.6 4.4 8 12 4.4 4.4Z" fill="#7DD3FC"/><path d="M1.4 8.4Q8 11.6 14.6 4.4" fill="none" stroke="#F59E0B" stroke-width="1.4"/>',
  best_doubles_team: '<circle cx="4.8" cy="3" r="2.1"/><circle cx="11.2" cy="3" r="2.1"/><path d="M2.2 11.6Q2.4 6 4.8 6T8 8.4Q8.8 6 11.2 6t2.6 5.6Z"/>',
  rising_star: '<path d="M8 .4 9.4 4.9 13.9 6.3 9.4 7.7 8 12.2 6.6 7.7 2.1 6.3 6.6 4.9Z"/>',
};
function miniTrophy(key, size = 14) {
  return `<svg class="mini-trophy" viewBox="0 0 16 16" width="${size}" height="${size}" aria-hidden="true" focusable="false" fill="#F59E0B">${MINI[key] || ""}<rect x="4.4" y="13" width="7.2" height="2.2" rx=".8"/></svg>`;
}

/* =========================================================
   MOTES VIGENTES (ganadores de la última gala cerrada)
   ========================================================= */
let reigning = { season: null, winners: [] };
let motesByPlayer = {};

function indexReigning(data) {
  reigning = data && Array.isArray(data.winners) ? data : { season: null, winners: [] };
  motesByPlayer = {};
  reigning.winners.forEach((w) => {
    if (!TROPHIES[w.category]?.mote) return;
    [w.winner_profile_id, w.partner_profile_id].filter(Boolean).forEach((id) => (motesByPlayer[id] ||= []).push(w.category));
  });
  Object.values(motesByPlayer).forEach((l) => l.sort((a, b) => GALA_KEYS.indexOf(a) - GALA_KEYS.indexOf(b)));
}
indexReigning(readCache("reigning")); // arranque sin red: última gala conocida

export const getReigning = () => reigning;

/** Refresca los campeones vigentes. Emite `fooslea:reigning` si cambiaron. */
export async function refreshReigning() {
  try {
    const { data: seasons, error } = await supabase
      .from("award_seasons").select("id, season_label, closed_at")
      .eq("status", "closed").order("closed_at", { ascending: false }).limit(1);
    if (error) return reigning; // sin update_v8 o sin red: se conserva lo que había
    const season = seasons?.[0] || null;
    let winners = [];
    if (season) {
      const res = await supabase.from("award_winners")
        .select("id, category, winner_profile_id, partner_profile_id, partner_guest_name, photo_url, total_points")
        .eq("season_id", season.id);
      if (res.error) return reigning;
      winners = res.data || [];
    }
    const next = { season, winners };
    const changed = JSON.stringify(next) !== JSON.stringify(reigning);
    indexReigning(next);
    writeCache("reigning", next);
    if (changed) window.dispatchEvent(new CustomEvent("fooslea:reigning"));
  } catch { /* sin red: siguen los motes guardados */ }
  return reigning;
}

export const reigningCategories = (playerId) => motesByPlayer[playerId] || [];

/** Badge(s) dorados con mini-trofeo y mote oficial, o "" si no es campeón vigente. */
export function renderReigningMotes(playerId) {
  const cats = reigningCategories(playerId);
  if (!cats.length) return "";
  return `<span class="motes">${cats.map((c) => `<span class="mote" title="${escapeHTML(`${TROPHIES[c].name} · ${reigning.season?.season_label || ""}`)}">${miniTrophy(c, 12)}${TROPHIES[c].mote}</span>`).join("")}</span>`;
}

/** Corona mínima para los avatares (cubre todos los lugares donde aparece un jugador). */
export function renderMoteDot(playerId, avatarSize = 44) {
  const cats = reigningCategories(playerId);
  if (!cats.length) return "";
  return `<span class="mote-dot" style="--dot:${Math.round(Math.min(22, Math.max(13, avatarSize * 0.4)))}px" title="${escapeHTML(cats.map((c) => TROPHIES[c].mote).join(" · "))}">${miniTrophy(cats[0], 14)}</span>`;
}

/* =========================================================
   VITRINA PERMANENTE
   ========================================================= */
export async function fetchTrophies(playerId) {
  const { data, error } = await supabase.from("player_trophies")
    .select("id, profile_id, trophy_key, season_label, title, partner_profile_id, partner_guest_name, details, awarded_at")
    .eq("profile_id", playerId).order("awarded_at", { ascending: false });
  if (error) return []; // sin update_v8: sin vitrina
  return (data || []).filter((t) => TROPHIES[t.trophy_key]);
}

/** @param {Array} list trofeos con `partnerName` ya resuelto */
export function renderShowcase(list) {
  if (!list.length) return `<div class="vt-empty"><span class="vt-ghost">${renderTrophySVG("golden_ball", 74, { title: "" })}</span><p>Su primera copa va aquí. Se gana en la Gala Golden Ball o siendo campeón de un torneo.</p></div>`;
  return `<ul class="vt-shelf">${list.map((t) => `
    <li><button class="vt-item" type="button" data-trophy="${escapeHTML(t.id)}" aria-label="${escapeHTML(`${TROPHIES[t.trophy_key].name}, ${t.season_label}. Ver detalle`)}">
      ${renderTrophySVG(t.trophy_key, 92, { title: "" })}
      <b>${escapeHTML(TROPHIES[t.trophy_key].name)}</b><small>${escapeHTML(t.season_label)}</small>
    </button></li>`).join("")}</ul>`;
}

/* ---------- Capas de gala (modal, salón y ceremonia) ---------- */
let layer = null;
let layerFocus = null;
let layerCleanup = null;

export const isLayerOpen = () => Boolean(layer);

export function closeLayer() {
  if (!layer) return;
  layerCleanup?.();
  layerCleanup = null;
  layer.remove();
  layer = null;
  document.body.classList.remove("has-gala-layer");
  if (layerFocus?.isConnected) layerFocus.focus({ preventScroll: true });
  layerFocus = null;
}

function openLayer(cls, label, html) {
  closeLayer();
  layerFocus = document.activeElement;
  layer = document.createElement("div");
  layer.className = `gala-layer ${cls}`;
  layer.setAttribute("role", "dialog");
  layer.setAttribute("aria-modal", "true");
  layer.setAttribute("aria-label", label);
  layer.innerHTML = html;
  document.body.append(layer);
  document.body.classList.add("has-gala-layer");
  layer.addEventListener("click", (e) => {
    if (e.target === layer || e.target.closest("[data-layer-close]")) closeLayer();
  });
  layer.querySelector("[data-layer-close]")?.focus({ preventScroll: true });
  return layer;
}

// En fase de captura: Escape cierra solo la capa de arriba, no lo que haya debajo
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && layer) { e.stopPropagation(); closeLayer(); }
}, true);

export function openTrophyDetail(t) {
  const meta = TROPHIES[t.trophy_key];
  const row = (k, v) => (v ? `<div><dt>${k}</dt><dd>${escapeHTML(v)}</dd></div>` : "");
  openLayer("gl-detail", meta.name, `
    <div class="gl-card">
      ${renderTrophySVG(t.trophy_key, 210, { title: meta.sculpture })}
      <h2>${escapeHTML(meta.name)}</h2>
      <p class="gl-sub">${escapeHTML(meta.sculpture)}</p>
      <dl class="gl-facts">
        ${row("Premio", meta.subtitle)}
        ${row("Temporada", t.season_label)}
        ${meta.kind === "tourney" ? row("Torneo", t.title) : ""}
        ${row("En pareja con", t.partnerName)}
        ${t.partner_guest_name ? row("Nota", "Compañero invitado, sin cuenta en la app") : ""}
        ${row("Entregado", new Date(t.awarded_at).toLocaleDateString("es", { day: "numeric", month: "long", year: "numeric" }))}
      </dl>
      <button class="gx-btn" type="button" data-layer-close>Cerrar</button>
    </div>`);
}

/** Salón de exhibición: los 10 trofeos + prueba de ceremonia (solo admin). */
export function openTrophyHall() {
  const item = (k) => `<li class="gl-piece">${renderTrophySVG(k, 168)}<b>${TROPHIES[k].name}</b><small>${TROPHIES[k].sculpture}</small>${TROPHIES[k].mote ? `<span class="mote">${miniTrophy(k, 12)}${TROPHIES[k].mote}</span>` : ""}</li>`;
  const el = openLayer("gl-hall", "Salón de trofeos", `
    <header class="gl-bar"><h2>Salón de trofeos</h2><button class="gx-btn gx-btn--ghost" type="button" data-layer-close>Cerrar</button></header>
    <button class="gx-btn gx-btn--wide" type="button" data-hall-ceremony>✨ Probar Animación de Ceremonia</button>
    <h3 class="gl-h">Gala Golden Ball</h3><ul class="gl-grid">${GALA_KEYS.map(item).join("")}</ul>
    <h3 class="gl-h">Torneos</h3><ul class="gl-grid">${TOURNEY_KEYS.map(item).join("")}</ul>`);
  el.querySelector("[data-hall-ceremony]").addEventListener("click", () => {
    playCeremony(GALA_KEYS.slice().reverse().map((k) => ({ category: k, name: "Nombre del campeón" })), { label: "Ensayo de ceremonia", onDone: openTrophyHall });
  });
}

/**
 * Ceremonia de premiación: rayos, destellos y revelación uno por uno
 * (el Balón de Oro cierra la noche).
 * @param {Array<{category, name}>} awards en orden de revelación
 */
export function playCeremony(awards, { label = "Gala Golden Ball", onDone = null } = {}) {
  if (!awards.length) return;
  const sparks = Array.from({ length: 22 }, (_, i) => `<i style="--x:${(i * 37) % 100};--d:${((i * 13) % 20) / 10}s;--s:${0.6 + ((i * 7) % 8) / 10}">✦</i>`).join("");
  const el = openLayer("gl-ceremony", label, `
    <div class="cer-rays" aria-hidden="true"></div><div class="cer-sparks" aria-hidden="true">${sparks}</div>
    <p class="cer-label">${escapeHTML(label)}</p>
    <div class="cer-stage" aria-live="polite"></div>
    <div class="cer-actions">
      <button class="gx-btn" type="button" data-cer-next>Siguiente</button>
      <button class="gx-btn gx-btn--ghost" type="button" data-layer-close>Saltar</button>
    </div>
    <div class="cer-dots" aria-hidden="true">${awards.map(() => "<span></span>").join("")}</div>`);
  const stage = el.querySelector(".cer-stage");
  const next = el.querySelector("[data-cer-next]");
  let i = -1;
  let timer = null;
  const advance = () => {
    clearTimeout(timer);
    i += 1;
    if (i >= awards.length) { closeLayer(); onDone?.(); return; }
    const a = awards[i];
    const t = TROPHIES[a.category];
    const last = i === awards.length - 1;
    stage.innerHTML = `<div class="cer-item${last ? " is-finale" : ""}">
      <div class="cer-trophy">${renderTrophySVG(a.category, last ? 290 : 240)}</div>
      <p class="cer-cat">${t.name}</p>
      <h2 class="cer-name">${escapeHTML(a.name)}</h2>
      <span class="mote mote--lg">${miniTrophy(a.category, 16)}${t.mote}</span>
    </div>`;
    el.querySelectorAll(".cer-dots span").forEach((d, k) => d.classList.toggle("is-on", k <= i));
    next.textContent = last ? "Terminar" : "Siguiente";
    if (!last) timer = setTimeout(advance, 3400); // el final se queda hasta que lo cierren
  };
  next.addEventListener("click", advance);
  layerCleanup = () => clearTimeout(timer);
  advance();
}
