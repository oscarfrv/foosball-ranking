// Cliente Supabase compartido.
// El SDK v2 se carga desde el CDN en index.html y expone `window.supabase`.

const SUPABASE_URL = "https://qeejbusfbpzktpscrafd.supabase.co";
// La publishable key está pensada para usarse en el navegador (la protección real son las políticas RLS).
const SUPABASE_ANON_KEY = "sb_publishable_xPTqzul2tS4x-QuKKviu6A_HzXGaL7S";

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
