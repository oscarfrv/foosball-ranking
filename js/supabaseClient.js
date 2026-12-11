// Cliente Supabase compartido.
// El SDK v2 se carga desde el CDN en index.html y expone `window.supabase`.

export const SUPABASE_URL = "https://qeejbusfbpzktpscrafd.supabase.co";
// La publishable key está pensada para usarse en el navegador (la protección real son las políticas RLS).
export const SUPABASE_ANON_KEY = "sb_publishable_xPTqzul2tS4x-QuKKviu6A_HzXGaL7S";

if (!window.supabase?.createClient) {
  throw new Error("No se pudo cargar el SDK de Supabase. Revisa tu conexión a internet.");
}

/* ---------- Resiliencia en redes móviles (Telcel, AT&T, Movistar…) ----------
   1) Toda petición HTTP tiene un tope de tiempo: una conexión celular congelada
      falla rápido (y la app responde con su caché) en vez de colgarse para siempre.
   2) Cero WebSockets: la app NO abre canales Realtime (wss://). Los NAT celulares
      (CGNAT) los cortan o congelan; los datos en vivo se piden por REST con sondeo
      suave solo mientras la pestaña está visible. */
const REQUEST_TIMEOUT_MS = 15000;

function fetchWithTimeout(input, init = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), REQUEST_TIMEOUT_MS);
  // Respeta una cancelación que ya traiga la petición
  if (init.signal) {
    if (init.signal.aborted) ctrl.abort();
    else init.signal.addEventListener("abort", () => ctrl.abort(), { once: true });
  }
  return fetch(input, { ...init, signal: ctrl.signal }).finally(() => clearTimeout(timer));
}

export const supabase = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: false,
  },
  global: { fetch: fetchWithTimeout },
  realtime: { params: { eventsPerSecond: 1 } },
});

// Por si alguna versión del SDK abriera el socket por su cuenta: se cierra sin frenar nada
try { supabase.realtime?.disconnect?.(); } catch { /* sin realtime */ }

/**
 * Único punto permitido para un canal en vivo (opcional). Encapsulado: si el socket
 * falla o la red lo bloquea, devuelve null y la app sigue con el sondeo REST.
 */
export function safeChannel(name, setup) {
  try {
    const ch = supabase.channel(name);
    setup?.(ch);
    ch.subscribe((status) => { if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") { try { supabase.removeChannel(ch); } catch { /* nada */ } } });
    return ch;
  } catch {
    return null;
  }
}

export const SESSION_TIMEOUT_MS = 4500;
const AUTH_STORAGE_KEY = `sb-${new URL(SUPABASE_URL).hostname.split(".")[0]}-auth-token`;

/** Sesión guardada en este dispositivo, leída de forma SÍNCRONA (sin red). */
export function cachedSession() {
  try {
    const raw = localStorage.getItem(AUTH_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    const session = parsed?.currentSession || parsed;
    return session?.user?.id ? session : null;
  } catch {
    return null;
  }
}

/**
 * Valida la sesión contra Supabase en segundo plano.
 * @returns {Promise<"valid"|"expired"|"offline">}
 *  - valid: el token sirve (o se renovó)
 *  - expired: el servidor lo rechazó (401/403, refresh inválido, sesión borrada)
 *  - offline: error de red o timeout celular → se sigue operando con la caché
 */
export async function validateSessionInBackground(ms = 12000) {
  let timer;
  try {
    const res = await Promise.race([
      supabase.auth.getUser(),
      new Promise((resolve) => { timer = setTimeout(() => resolve(null), ms); }),
    ]);
    if (!res) return "offline";
    const { data, error } = res;
    if (!error && data?.user) return "valid";
    if (!error) return "expired";
    const msg = String(error.message || "").toLowerCase();
    const network = error.name === "AuthRetryableFetchError" || error.status === 0
      || /fetch|network|abort|timeout|load failed/.test(msg);
    if (network) return "offline";
    if ([400, 401, 403, 404].includes(error.status) || /jwt|expired|invalid|session|not found|missing/.test(msg)) return "expired";
    return "offline";
  } catch {
    return "offline";
  } finally {
    clearTimeout(timer);
  }
}

/**
 * getSession() con escape a los 4.5 s: si la red celular se congela, la app no se queda
 * atrapada en la pantalla de carga; sigue con la sesión en caché (o el login).
 * @returns {Promise<{ session: object|null, timedOut: boolean }>}
 */
export async function getSessionWithTimeout(ms = SESSION_TIMEOUT_MS) {
  let timer;
  const timeout = new Promise((resolve) => {
    timer = setTimeout(() => resolve({ session: cachedSession(), timedOut: true }), ms);
  });
  const real = supabase.auth.getSession()
    .then(({ data }) => ({ session: data?.session || null, timedOut: false }))
    .catch(() => ({ session: cachedSession(), timedOut: true }));
  try {
    return await Promise.race([real, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Cliente aislado y efímero (sesión solo en memoria).
 * Lo usa la "firma en este dispositivo": el rival inicia sesión con SU contraseña
 * para confirmar un partido sin cerrar la sesión del dueño del teléfono.
 */
export function createIsolatedClient() {
  const memory = new Map();
  return window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
      storageKey: `f247-quicksign-${Date.now()}`,
      storage: {
        getItem: (k) => memory.get(k) ?? null,
        setItem: (k, v) => memory.set(k, v),
        removeItem: (k) => memory.delete(k),
      },
    },
  });
}
