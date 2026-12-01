// Cliente Supabase compartido.
// El SDK v2 se carga desde el CDN en index.html y expone `window.supabase`.

export const SUPABASE_URL = "https://qeejbusfbpzktpscrafd.supabase.co";
// La publishable key está pensada para usarse en el navegador (la protección real son las políticas RLS).
export const SUPABASE_ANON_KEY = "sb_publishable_xPTqzul2tS4x-QuKKviu6A_HzXGaL7S";

if (!window.supabase?.createClient) {
  throw new Error("No se pudo cargar el SDK de Supabase. Revisa tu conexión a internet.");
}

export const supabase = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: false,
  },
});

/* ---------- Resiliencia en redes móviles ---------- */
export const SESSION_TIMEOUT_MS = 4500;
const AUTH_STORAGE_KEY = `sb-${new URL(SUPABASE_URL).hostname.split(".")[0]}-auth-token`;

/** Sesión guardada en este dispositivo (sin red). */
export function cachedSession() {
  try {
    const raw = localStorage.getItem(AUTH_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    const session = parsed?.currentSession || parsed;
    return session?.user ? session : null;
  } catch {
    return null;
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
