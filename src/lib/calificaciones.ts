import { getAirtableBase } from "./airtable";
import { cachedSWR } from "./server-cache";

/** Calificaciones que deja la gente después de cada clase (campos
 * "Calificación" 1–5 y "Comentario" de la tabla "Reservas"), agrupadas por
 * gimnasio para mostrarlas en su página. Un gimnasio con menos de
 * MINIMO_PARA_MOSTRAR no muestra nada: con una o dos notas el promedio dice
 * poco y se ve vacío. */
export const MINIMO_PARA_MOSTRAR = 3;

export type CalificacionGimnasio = { promedio: number; cantidad: number; comentarios: string[] };

const CACHE_MS = 10 * 60 * 1000;

async function porGimnasio(): Promise<Map<string, CalificacionGimnasio>> {
  return cachedSWR("calificaciones-por-gimnasio", CACHE_MS, 24 * 60 * 60 * 1000, async () => {
    const records = await getAirtableBase()("Reservas")
      .select({ filterByFormula: "{Calificación}", fields: ["Calificación", "Comentario", "Gimnasios"] })
      .all();
    const acc = new Map<string, { suma: number; cantidad: number; comentarios: string[] }>();
    for (const r of records) {
      const gimnasioId = (r.get("Gimnasios") as string[] | undefined)?.[0];
      const nota = Number(r.get("Calificación"));
      if (!gimnasioId || !(nota >= 1 && nota <= 5)) continue;
      const g = acc.get(gimnasioId) ?? { suma: 0, cantidad: 0, comentarios: [] };
      g.suma += nota;
      g.cantidad += 1;
      const comentario = ((r.get("Comentario") as string | undefined) ?? "").trim();
      if (comentario && nota >= 4) g.comentarios.push(comentario);
      acc.set(gimnasioId, g);
    }
    return new Map(
      [...acc].map(([id, g]) => [id, { promedio: g.suma / g.cantidad, cantidad: g.cantidad, comentarios: g.comentarios }])
    );
  });
}

/** Promedio de todas las clases de la red, para los gimnasios que todavía
 * no tienen suficientes calificaciones propias. null si la red tampoco
 * tiene suficientes (MINIMO_RED). */
export const MINIMO_RED = 10;
export async function getCalificacionRed(): Promise<{ promedio: number; cantidad: number } | null> {
  const m = await porGimnasio().catch(() => null);
  if (!m) return null;
  let suma = 0;
  let cantidad = 0;
  for (const g of m.values()) {
    suma += g.promedio * g.cantidad;
    cantidad += g.cantidad;
  }
  return cantidad >= MINIMO_RED ? { promedio: suma / cantidad, cantidad } : null;
}

/** Comentarios reales (con 4 o 5 estrellas) de toda la red, con el
 * gimnasio de cada uno — para la portada. */
export async function getComentariosRed(max = 3): Promise<{ gimnasioId: string; comentario: string }[]> {
  const m = await porGimnasio().catch(() => null);
  if (!m) return [];
  return [...m].flatMap(([gimnasioId, g]) => g.comentarios.map((comentario) => ({ gimnasioId, comentario }))).slice(0, max);
}

/** null si el gimnasio todavía no tiene suficientes calificaciones, o si
 * Airtable falla: la página se ve igual, solo sin la calificación. */
export async function getCalificacionGimnasio(gimnasioId: string): Promise<CalificacionGimnasio | null> {
  const c = await porGimnasio().then((m) => m.get(gimnasioId)).catch(() => undefined);
  return c && c.cantidad >= MINIMO_PARA_MOSTRAR ? c : null;
}
