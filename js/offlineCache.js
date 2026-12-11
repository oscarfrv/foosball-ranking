/* =========================================================
   Caché offline-first (localStorage) para redes celulares
   - Cada lectura exitosa se guarda; si la red falla, se congela
     o tarda demasiado, se responde con la última copia buena.
   - Nunca lanza por un error de red si hay copia en caché.
   ========================================================= */

const PREFIX = "f247.cache.";
const CAP_PREFIX = "f247.cap.";
export const NET_TIMEOUT_MS = 8000;

/** ¿Es un fallo de red/timeout (y no un error real del servidor)? */
export function isNetworkFailure(err) {
  if (!err) return false;
  if (err.timeout || err.name === "AbortError" || err.name === "AuthRetryableFetchError") return true;
  const msg = String(err.message || err).toLowerCase();
  return /failed to fetch|networkerror|network request failed|load failed|fetch|abort|timeout|sin conexión|internet/.test(msg);
}

export function readCache(key) {
  try {
    const raw = localStorage.getItem(PREFIX + key);
    return raw ? JSON.parse(raw).data : undefined;
  } catch {
    return undefined;
  }
}

export function writeCache(key, data) {
  try {
    localStorage.setItem(PREFIX + key, JSON.stringify({ at: Date.now(), data }));
  } catch {
    // Almacenamiento lleno: se libera la caché más vieja y se reintenta una vez
    try {
      const keys = Object.keys(localStorage).filter((k) => k.startsWith(PREFIX));
      const oldest = keys
        .map((k) => [k, JSON.parse(localStorage.getItem(k) || "{}").at || 0])
        .sort((a, b) => a[1] - b[1])
        .slice(0, Math.ceil(keys.length / 2));
      oldest.forEach(([k]) => localStorage.removeItem(k));
      localStorage.setItem(PREFIX + key, JSON.stringify({ at: Date.now(), data }));
    } catch { /* sin almacenamiento: se sigue sin caché */ }
  }
}

export function clearCache() {
  try {
    Object.keys(localStorage).filter((k) => k.startsWith(PREFIX)).forEach((k) => localStorage.removeItem(k));
  } catch { /* nada */ }
}

/** Rechaza con { timeout: true } si la promesa tarda más de `ms`. */
export function timeoutAfter(promise, ms = NET_TIMEOUT_MS) {
  let t;
  return Promise.race([
    promise,
    new Promise((_, reject) => { t = setTimeout(() => reject(Object.assign(new Error("timeout"), { timeout: true })), ms); }),
  ]).finally(() => clearTimeout(t));
}

/**
 * Lectura con red + respaldo local.
 * @param {string} key
 * @param {() => Promise<any>} loader
 * @returns {Promise<any>} datos frescos, o la última copia si la red falla
 */
export async function cachedFetch(key, loader, { timeout = NET_TIMEOUT_MS } = {}) {
  try {
    const data = await timeoutAfter(loader(), timeout);
    writeCache(key, data);
    return data;
  } catch (err) {
    const copy = readCache(key);
    if (copy !== undefined) return copy;
    throw err;
  }
}

/* ---------- Capacidades de la base (columnas/migraciones) ----------
   Un "sí" se recuerda: así el arranque no espera a sondear la red. */
export function readCapability(name) {
  try {
    const v = localStorage.getItem(CAP_PREFIX + name);
    return v === null ? null : v === "1";
  } catch {
    return null;
  }
}

export function writeCapability(name, value) {
  try { localStorage.setItem(CAP_PREFIX + name, value ? "1" : "0"); } catch { /* nada */ }
}

/**
 * Sondeo de capacidad con memoria: devuelve al instante el último valor conocido
 * y revalida en segundo plano. Un fallo de red nunca convierte un "sí" en "no".
 */
export function rememberedProbe(name, probe) {
  let inFlight = null;
  return async function check() {
    const known = readCapability(name);
    const run = () => (inFlight ||= probe()
      .then((ok) => { writeCapability(name, ok); return ok; })
      .catch((err) => { if (isNetworkFailure(err) && known !== null) return known; throw err; })
      .finally(() => { inFlight = null; }));
    if (known === true) {
      run().catch(() => {});
      return true;
    }
    return run();
  };
}
