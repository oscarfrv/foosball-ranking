import { supabase } from "./supabaseClient.js?v=8.2";
import { cachedFetch, readCache, rememberedProbe, isNetworkFailure } from "./offlineCache.js?v=8.2";
import { DEFAULT_AVATAR, isValidAvatar } from "./avatarRenderer.js?v=8.2";

const EMAIL_DOMAIN = "foosball.local";
const USERNAME_RE = /^[a-z0-9_.]{3,20}$/;
const DEFAULT_ELO = 1200;

/** Normaliza el nombre de usuario (minúsculas, sin espacios). */
export function normalizeUsername(username = "") {
  return String(username).toLowerCase().trim();
}

/** Conversión interna y silenciosa: username -> identificador de Supabase Auth. */
export function toAuthEmail(username) {
  return `${normalizeUsername(username)}@${EMAIL_DOMAIN}`;
}

/* ---------- Sondeo de columnas con memoria (arranque sin esperar a la red) ----------
   Un "sí" se recuerda en el dispositivo; un fallo de red nunca lo convierte en "no". */
export function columnProbe(name, table, column) {
  return rememberedProbe(name, async () => {
    const { error } = await supabase.from(table).select(column).limit(0);
    if (error && isNetworkFailure(error)) throw error;
    return !error;
  });
}

/* Columna `avatar` (avatars.sql): sin ella se usa la figura por defecto */
const avatarProbe = columnProbe("avatar", "profiles", "avatar");
export const hasAvatarColumn = () => avatarProbe().catch(() => false);

/* Columnas de la actualización v2 (economía / cosméticos) */
const v2Probe = columnProbe("v2", "profiles", "equipped_title");
export const hasV2Columns = () => v2Probe().catch(() => false);

/**
 * Añade a la lista de columnas: `avatar` (si existe), `avatar_url` y,
 * tras update_v2.sql, los cosméticos equipados (título, marco, emote).
 */
export async function profileSelect(columns) {
  const [avatar, v2, v6] = await Promise.all([hasAvatarColumn(), hasV2Columns(), hasV6Columns()]);
  let cols = avatar ? `${columns}, avatar, avatar_url` : `${columns}, avatar_url`;
  if (v2) cols += ", equipped_title, equipped_frame, equipped_emote";
  if (v6) cols += ", equipped_sticker";
  if (await hasV7Columns()) cols += ", avatar_fig_color";
  return cols;
}

/* Columna de la actualización v7 (muñeco con color libre) */
const v7Probe = columnProbe("v7", "profiles", "avatar_fig_color");
export const hasV7Columns = () => v7Probe().catch(() => false);

/** Color libre del muñeco (#RRGGBB) o null para volver a los oficiales. Quita la foto. */
export async function updateMyFigureColor(hex) {
  if (hex !== null && !/^#[0-9a-f]{6}$/i.test(hex || "")) throw new Error("Elige un color válido (#RRGGBB).");
  const { data, error } = await supabase.rpc("set_my_avatar_color", { p_color: hex });
  if (error) {
    if (error.code === "PGRST202") throw new Error("Falta ejecutar supabase/update_v7.sql para guardar el color.");
    throw friendlyError(error);
  }
  return data?.avatar_fig_color ?? null;
}

/* Columnas de la actualización v6 (stickers de victoria y cambio obligatorio de clave) */
const v6Probe = columnProbe("v6", "profiles", "equipped_sticker");
export const hasV6Columns = () => v6Probe().catch(() => false);

/**
 * Traduce errores de Supabase a mensajes en español
 * que nunca mencionan el identificador interno.
 */
function friendlyError(error) {
  const msg = (error?.message || "").toLowerCase();
  const code = error?.code || "";

  if (msg.includes("invalid login credentials") || code === "invalid_credentials")
    return new Error("Usuario o contraseña incorrectos.");
  if (msg.includes("already registered") || code === "user_already_exists" || code === "23505")
    return new Error("Ese nombre de usuario ya está ocupado.");
  if (msg.includes("password") && (msg.includes("least") || msg.includes("weak")))
    return new Error("La contraseña es demasiado débil (mínimo 6 caracteres).");
  if (msg.includes("not confirmed"))
    return new Error("Tu cuenta aún no está activada. Pide ayuda al organizador.");
  if (msg.includes("rate limit") || code === "over_request_rate_limit")
    return new Error("Demasiados intentos. Espera un momento y vuelve a probar.");
  if (msg.includes("failed to fetch") || msg.includes("network"))
    return new Error("Sin conexión con el servidor. Revisa tu internet.");
  return new Error("Ocurrió un error inesperado. Inténtalo de nuevo.");
}

/**
 * Registro de jugador.
 * Crea el usuario en Supabase Auth y su fila en `profiles`.
 */
export async function signUpUser({ username, password, fullName, nickname, avatar = DEFAULT_AVATAR }) {
  const uname = normalizeUsername(username);
  const name = String(fullName || "").trim();
  const nick = String(nickname || "").trim() || null;
  const figure = isValidAvatar(avatar) ? avatar : DEFAULT_AVATAR;

  if (!USERNAME_RE.test(uname))
    throw new Error("El usuario debe tener 3–20 caracteres: minúsculas, números, punto o guion bajo.");
  if (!name) throw new Error("Escribe tu nombre completo.");
  if (!password || password.length < 6)
    throw new Error("La contraseña debe tener al menos 6 caracteres.");

  // Comprobación previa de disponibilidad (requiere SELECT público en profiles).
  const { data: taken, error: takenErr } = await supabase
    .from("profiles")
    .select("id")
    .eq("username", uname)
    .maybeSingle();
  if (!takenErr && taken) throw new Error("Ese nombre de usuario ya está ocupado.");

  const { data, error } = await supabase.auth.signUp({
    email: toAuthEmail(uname),
    password,
    options: {
      // También queda en user_metadata (útil si usas un trigger para crear el perfil).
      data: { username: uname, full_name: name, nickname: nick, avatar: figure },
    },
  });
  if (error) throw friendlyError(error);

  const user = data.user;
  // Supabase devuelve un usuario sin identidades cuando ya existía.
  if (!user || (Array.isArray(user.identities) && user.identities.length === 0))
    throw new Error("Ese nombre de usuario ya está ocupado.");

  if (!data.session) {
    // La confirmación por correo está activa en el proyecto: no hay sesión para insertar el perfil.
    throw new Error("Cuenta creada, pero falta activarla. El administrador debe desactivar la confirmación en Supabase.");
  }

  const profile = {
    id: user.id,
    username: uname,
    full_name: name,
    nickname: nick,
    role: "player",
    elo_singles: DEFAULT_ELO,
    elo_doubles: DEFAULT_ELO,
  };
  if (await hasAvatarColumn()) profile.avatar = figure;

  const { error: profileErr } = await supabase.from("profiles").insert(profile);
  if (profileErr) throw friendlyError(profileErr);

  return { user, profile: { avatar: figure, ...profile } };
}

/** Inicio de sesión con usuario + contraseña. */
export async function signInUser(username, password) {
  const uname = normalizeUsername(username);
  if (!uname || !password) throw new Error("Escribe tu usuario y contraseña.");

  const { data, error } = await supabase.auth.signInWithPassword({
    email: toAuthEmail(uname),
    password,
  });
  if (error) throw friendlyError(error);
  return data;
}

/* =========================================================
   CONTRASEÑAS
   ========================================================= */

function friendlyPasswordError(error) {
  const msg = (error?.message || "").toLowerCase();
  const code = error?.code || "";
  if (code === "same_password" || msg.includes("different from the old")) return new Error("La nueva contraseña debe ser distinta de la actual.");
  if (code === "weak_password" || msg.includes("weak") || msg.includes("at least")) return new Error("La contraseña es demasiado débil (mínimo 6 caracteres).");
  if (msg.includes("reauthentication") || msg.includes("nonce")) return new Error("Por seguridad, cierra sesión, vuelve a entrar y repite el cambio.");
  if (msg.includes("session") || msg.includes("jwt")) return new Error("Tu sesión expiró. Vuelve a iniciar sesión.");
  if (msg.includes("fetch") || msg.includes("network")) return new Error("Sin conexión con el servidor. Revisa tu internet.");
  return new Error("No se pudo cambiar la contraseña. Inténtalo de nuevo.");
}

/** Cambia la contraseña del usuario con sesión (Ajustes, clave temporal o enlace de recuperación). */
export async function changePassword(password, confirmation) {
  if (!password || password.length < 6) throw new Error("La contraseña debe tener al menos 6 caracteres.");
  if (password !== confirmation) throw new Error("Las contraseñas no coinciden.");
  const { error } = await supabase.auth.updateUser({ password });
  if (error) throw friendlyPasswordError(error);
  // Si era una clave temporal del admin, deja de pedirse el cambio
  try { await supabase.rpc("clear_must_change_password"); } catch { /* sin update_v6: no aplica */ }
}

/**
 * "¿Olvidaste tu contraseña?" sin sesión.
 * Las cuentas usan un identificador interno que no recibe mensajes, así que la
 * recuperación la completa el admin con una clave temporal (update_v6.sql).
 * Nunca revela si el usuario existe.
 */
export async function requestPasswordReset(username) {
  const uname = normalizeUsername(username);
  if (!USERNAME_RE.test(uname)) throw new Error("Escribe tu nombre de usuario (3–20 caracteres).");
  const { error } = await supabase.rpc("request_password_reset", { p_username: uname });
  if (error) {
    if (error.code === "PGRST202") throw new Error("La recuperación aún no está activa (falta supabase/update_v6.sql).");
    throw friendlyError(error);
  }
}

/**
 * Enlace de recuperación de Supabase Auth (para cuentas con una dirección real y SMTP
 * configurado). Al abrir el enlace, onAuthStateChange emite PASSWORD_RECOVERY y la app
 * abre el modal de nueva contraseña.
 */
export async function sendRecoveryLink(address) {
  const { error } = await supabase.auth.resetPasswordForEmail(address, {
    redirectTo: window.location.origin + window.location.pathname,
  });
  if (error) throw friendlyError(error);
}

/** Cierra la sesión actual. */
export async function signOutUser() {
  const { error } = await supabase.auth.signOut();
  if (error) throw friendlyError(error);
}

/** Perfil guardado en este dispositivo (lectura síncrona para el arranque instantáneo). */
export function cachedProfile(userId) {
  return userId ? readCache(`profile.${userId}`) || null : null;
}

/**
 * Obtiene el perfil del usuario. Devuelve null si aún no existe.
 * Sin red: responde con la última copia guardada en el teléfono.
 */
export async function getCurrentProfile(userId) {
  if (!userId) return null;
  return cachedFetch(`profile.${userId}`, async () => {
    let cols = await profileSelect("id, username, full_name, nickname, role, elo_singles, elo_doubles");
    if (await hasV2Columns()) cols += ", coins"; // el saldo solo se pide para el propio perfil
    if (await hasV6Columns()) cols += ", must_change_password";
    const { data, error } = await supabase
      .from("profiles")
      .select(cols)
      .eq("id", userId)
      .maybeSingle();
    if (error) throw isNetworkFailure(error) ? error : friendlyError(error);
    return data ? { avatar: DEFAULT_AVATAR, ...data } : null;
  });
}

/** Cambia la figura del usuario actual (función SQL set_my_avatar). */
export async function updateMyAvatar(avatar) {
  if (!isValidAvatar(avatar)) throw new Error("Esa figura no existe.");
  if (!(await hasAvatarColumn()))
    throw new Error("Falta ejecutar supabase/avatars.sql en Supabase para guardar figuras.");

  const { error } = await supabase.rpc("set_my_avatar", { p_avatar: avatar });
  if (error) {
    if (error.code === "PGRST202")
      throw new Error("Falta instalar la función set_my_avatar (supabase/avatars.sql).");
    throw friendlyError(error);
  }
  return avatar;
}

/* =========================================================
   Foto de perfil personalizada (Supabase Storage)
   ========================================================= */
const AVATAR_BUCKET = "avatars";
const PHOTO_SIZE = 300;
const PHOTO_QUALITY = 0.82;
const MAX_INPUT_BYTES = 15 * 1024 * 1024; // 15 MB antes de comprimir

/** Abre la imagen respetando la orientación EXIF cuando el navegador lo permite. */
async function loadImage(file) {
  if ("createImageBitmap" in window) {
    try {
      return await createImageBitmap(file, { imageOrientation: "from-image" });
    } catch { /* p. ej. HEIC en navegadores sin soporte: se intenta con <img> */ }
  }
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("No se pudo leer la imagen. Prueba con una foto JPG o PNG.")); };
    img.src = url;
  });
}

/**
 * Recorta al centro (cuadrado) y redimensiona a 300×300 px en un <canvas>,
 * exportando JPEG con calidad 0.82.
 * @param {File} file
 * @returns {Promise<Blob>}
 */
export async function compressProfilePhoto(file, outSize = PHOTO_SIZE) {
  if (!file || !String(file.type || "").startsWith("image/"))
    throw new Error("Elige un archivo de imagen.");
  if (file.size > MAX_INPUT_BYTES)
    throw new Error("La imagen pesa demasiado (máx. 15 MB).");

  const img = await loadImage(file);
  const w = img.width || img.naturalWidth;
  const h = img.height || img.naturalHeight;
  const side = Math.min(w, h);
  const sx = (w - side) / 2;
  const sy = (h - side) / 2;

  const canvas = document.createElement("canvas");
  canvas.width = outSize;
  canvas.height = outSize;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#FFFFFF"; // fondo blanco para PNG con transparencia
  ctx.fillRect(0, 0, outSize, outSize);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img, sx, sy, side, side, 0, 0, outSize, outSize);
  if (typeof img.close === "function") img.close();

  const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", PHOTO_QUALITY));
  if (!blob) throw new Error("No se pudo procesar la imagen.");
  return blob;
}

/**
 * Sube la foto (ya comprimida) a avatars/<userId>/avatar_<timestamp>.jpg,
 * guarda la URL pública en profiles.avatar_url y borra las fotos anteriores.
 * @returns {Promise<string>} URL pública
 */
export async function uploadProfilePhoto(userId, blob) {
  if (!userId) throw new Error("Tu sesión expiró. Vuelve a iniciar sesión.");
  const path = `${userId}/avatar_${Date.now()}.jpg`;
  const storage = supabase.storage.from(AVATAR_BUCKET);

  const { error: upErr } = await storage.upload(path, blob, {
    contentType: "image/jpeg",
    cacheControl: "31536000",
    upsert: false,
  });
  if (upErr) {
    const msg = (upErr.message || "").toLowerCase();
    if (msg.includes("bucket not found")) throw new Error("Falta crear el bucket 'avatars' (ejecuta supabase/sprint5.sql).");
    if (msg.includes("row-level security") || msg.includes("unauthorized")) throw new Error("No tienes permiso para subir fotos. Revisa las políticas de Storage.");
    if (msg.includes("exceeded") || msg.includes("too large")) throw new Error("La foto supera el tamaño permitido.");
    throw new Error("No se pudo subir la foto. Inténtalo de nuevo.");
  }

  const { data } = storage.getPublicUrl(path);
  const url = data?.publicUrl;
  if (!url) throw new Error("No se pudo obtener la dirección de la foto.");

  const { error } = await supabase.rpc("set_my_avatar_url", { p_url: url });
  if (error) {
    await storage.remove([path]); // no dejar archivos huérfanos
    if (error.code === "PGRST202") throw new Error("Falta ejecutar supabase/sprint5.sql en Supabase.");
    throw friendlyError(error);
  }

  // Limpieza: se borran fotos anteriores del usuario (no es crítico si falla)
  try {
    const { data: files } = await storage.list(userId, { limit: 100 });
    const old = (files || []).map((f) => `${userId}/${f.name}`).filter((p) => p !== path);
    if (old.length) await storage.remove(old);
  } catch { /* nada */ }

  return url;
}

/** Quita la foto personalizada y vuelve a la figura oficial. */
export async function removeProfilePhoto(userId) {
  const { error } = await supabase.rpc("set_my_avatar_url", { p_url: null });
  if (error) {
    if (error.code === "PGRST202") throw new Error("Falta ejecutar supabase/sprint5.sql en Supabase.");
    throw friendlyError(error);
  }
  try {
    const storage = supabase.storage.from(AVATAR_BUCKET);
    const { data: files } = await storage.list(userId, { limit: 100 });
    if (files?.length) await storage.remove(files.map((f) => `${userId}/${f.name}`));
  } catch { /* nada */ }
}

/** ELO combinado = promedio de individual y parejas. */
export function combinedElo(p) {
  return Math.round(((Number(p.elo_singles) || 0) + (Number(p.elo_doubles) || 0)) / 2);
}
