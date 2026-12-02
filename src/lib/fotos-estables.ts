import { getGymById, type FotoRef, type Gym } from "./gyms";

/** Las URLs de adjuntos de Airtable vencen a las pocas horas y cambian cada
 * vez que se leen. La app guardaba la lista de gimnasios en memoria: al
 * volver después de un rato, las fotos ya no cargaban, y como la dirección
 * cambia siempre, el celular nunca las podía dejar en caché. Por eso la app
 * recibe una dirección fija de este servidor por foto
 * (/api/fotos/gimnasio/<gimnasio>/<adjunto>/<tamaño>), que busca la URL
 * vigente en Airtable y devuelve la imagen con caché larga: un adjunto de
 * Airtable nunca cambia de contenido (si se reemplaza la foto, cambia el id). */

const BASE_URL = (process.env.NEXT_PUBLIC_SITE_URL || "https://www.uniqueappcol.com").replace(/\/$/, "");

export type TamanoFoto = "large" | "full";

function urlEstable(gymId: string, foto: FotoRef, tamano: TamanoFoto): string {
  return `${BASE_URL}/api/fotos/gimnasio/${gymId}/${foto.id}/${tamano}`;
}

/** El gimnasio tal como lo recibe la app: mismas fotos, pero con direcciones
 * fijas. Si a una foto le falta el id (datos de prueba), deja la URL de
 * Airtable como estaba. */
export function gymConFotosEstables(gym: Gym): Omit<Gym, "fotos"> {
  const { fotos, ...resto } = gym;
  if (!fotos) return resto;
  return {
    ...resto,
    photoUrl: fotos.principal ? urlEstable(gym.id, fotos.principal, "large") : gym.photoUrl,
    photoDetailUrls:
      fotos.detalle.length === gym.photoDetailUrls.length
        ? fotos.detalle.map((f) => urlEstable(gym.id, f, "large"))
        : gym.photoDetailUrls,
    photoDetailFullUrls:
      fotos.detalle.length === gym.photoDetailFullUrls.length
        ? fotos.detalle.map((f) => urlEstable(gym.id, f, "full"))
        : gym.photoDetailFullUrls,
  };
}

/** La URL vigente en Airtable de una foto de un gimnasio, o null si ese
 * adjunto ya no es una de sus fotos. */
export async function urlVigenteDeFoto(gymId: string, fotoId: string, tamano: TamanoFoto): Promise<string | null> {
  const gym = await getGymById(gymId);
  const todas = [gym?.fotos?.principal, ...(gym?.fotos?.detalle ?? [])];
  const foto = todas.find((f) => f?.id === fotoId);
  return foto ? foto[tamano] : null;
}

/** Copia en memoria de las imágenes ya descargadas, para no ir a Airtable
 * por cada persona que abre la app. Con tope de tamaño: al pasarse, se
 * borran las más viejas. */
const MAX_BYTES = 60 * 1024 * 1024;
const imagenes = new Map<string, { bytes: ArrayBuffer; tipo: string }>();
let totalBytes = 0;

export function imagenEnCache(clave: string) {
  return imagenes.get(clave) ?? null;
}

export function guardarImagen(clave: string, bytes: ArrayBuffer, tipo: string) {
  if (bytes.byteLength > MAX_BYTES / 4 || imagenes.has(clave)) return;
  imagenes.set(clave, { bytes, tipo });
  totalBytes += bytes.byteLength;
  for (const [k, v] of imagenes) {
    if (totalBytes <= MAX_BYTES) break;
    imagenes.delete(k);
    totalBytes -= v.bytes.byteLength;
  }
}
