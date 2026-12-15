/** Navegadores internos de apps (Instagram, Facebook, TikTok…). Google no
 * deja iniciar sesión con Google dentro de ellos (error 403
 * disallowed_useragent), y 37% de las visitas llegan desde Instagram. */
const APPS: [RegExp, string][] = [
  [/Instagram/i, "Instagram"],
  [/FBAN|FBAV|FB_IAB|FBIOS/i, "Facebook"],
  [/musical_ly|TikTok|BytedanceWebview/i, "TikTok"],
  [/LinkedInApp/i, "LinkedIn"],
  [/Snapchat/i, "Snapchat"],
  [/Twitter/i, "X"],
];

/** Nombre de la app si el navegador es uno interno; null si es Safari,
 * Chrome u otro navegador normal. */
export function appDelNavegador(userAgent: string | null | undefined): string | null {
  if (!userAgent) return null;
  for (const [re, nombre] of APPS) if (re.test(userAgent)) return nombre;
  return null;
}

export function plataformaMovil(userAgent: string | null | undefined): "android" | "ios" | null {
  if (!userAgent) return null;
  if (/android/i.test(userAgent)) return "android";
  if (/iphone|ipad|ipod/i.test(userAgent)) return "ios";
  return null;
}
