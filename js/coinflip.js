import { renderAvatar } from "./avatarRenderer.js?v=8.2";

/* =========================================================
   Volado oficial pre-partido · Tornado vs Garlando
   - El resultado se decide al TOCAR, con crypto.getRandomValues()
     (la animación solo lo revela; no influye en el azar).
   - Animación 3D en el compositor: solo transform (rotateY + arco en Y).
   - Movimiento reducido: revelado corto, sin giro.
   ========================================================= */

export const COIN_FACES = Object.freeze({
  tornado: { key: "tornado", label: "Tornado", figure: "tornado-gold" },
  garlando: { key: "garlando", label: "Garlando", figure: "garlando-blue" },
});

/** Cara justa: 0 = Tornado, 1 = Garlando (sin sesgo, CSPRNG). */
export function secureCoinResult() {
  const buf = new Uint8Array(1);
  crypto.getRandomValues(buf);
  return buf[0] & 1 ? "garlando" : "tornado";
}

/** Caras de la moneda (frente = Tornado, reverso = Garlando). */
export function renderCoin() {
  return `
    <div class="coin" aria-hidden="true">
      <div class="coin-face coin-face--front">${renderAvatar(COIN_FACES.tornado.figure, 74, { title: "" })}<span>TORNADO</span></div>
      <div class="coin-face coin-face--back">${renderAvatar(COIN_FACES.garlando.figure, 74, { title: "" })}<span>GARLANDO</span></div>
      <div class="coin-edge"></div>
    </div>`;
}

let audioCtx = null;
/** Golpe seco al caer (ruido corto filtrado + tono grave). */
function landingThud() {
  try {
    audioCtx ||= new (window.AudioContext || window.webkitAudioContext)();
    const t = audioCtx.currentTime;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(180, t);
    osc.frequency.exponentialRampToValueAtTime(60, t + 0.12);
    gain.gain.setValueAtTime(0.25, t);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);
    osc.connect(gain).connect(audioCtx.destination);
    osc.start(t);
    osc.stop(t + 0.18);
  } catch { /* sin audio: no es crítico */ }
}

/**
 * Lanza la moneda y resuelve cuando aterriza.
 * @param {HTMLElement} coinEl  .coin
 * @param {"tornado"|"garlando"} result  decidido ANTES de animar
 * @returns {Promise<string>} el resultado
 */
export function flipCoin(coinEl, result, { duration = 3500 } = {}) {
  const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  const endY = result === "garlando" ? 180 : 0;

  // Movimiento reducido: sin giro ni arco, solo revela la cara (opacidad)
  if (reduce) {
    coinEl.style.transform = `rotateY(${endY}deg)`;
    const a = coinEl.animate([{ opacity: 0.3 }, { opacity: 1 }], { duration: 300, easing: "ease-out", fill: "forwards" });
    return a.finished.then(() => result);
  }

  // 7–8 vueltas completas + la cara final; desaceleración fuerte (rápido → lento)
  const turns = 7 + (result === "garlando" ? 0 : 1);
  const total = turns * 360 + endY;
  const spin = coinEl.animate(
    [{ transform: "translateY(0) rotateY(0deg)" }, { transform: `translateY(0) rotateY(${total}deg)` }],
    { duration, easing: "cubic-bezier(0.23, 1, 0.32, 1)", fill: "forwards" }
  );
  // Arco: sube y cae en el primer 70% del tiempo (el resto es el giro final ya en la mesa)
  const wrap = coinEl.parentElement;
  wrap?.animate(
    [
      { transform: "translateY(0) scale(1)" },
      { transform: "translateY(-46%) scale(1.12)", offset: 0.3 },
      { transform: "translateY(0) scale(1)", offset: 0.7 },
      { transform: "translateY(-3%) scale(1)", offset: 0.8 },
      { transform: "translateY(0) scale(1)" },
    ],
    { duration, easing: "ease-in-out" }
  );
  setTimeout(landingThud, duration * 0.7);
  return spin.finished.then(() => {
    coinEl.style.transform = `rotateY(${endY}deg)`;
    spin.cancel();
    landingThud();
    return result;
  });
}
