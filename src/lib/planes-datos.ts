import { getGyms, esGimnasioDeExperiencias, type Gym } from "@/lib/gyms";
import { getAllClasesDeTodosLosGimnasios, type Clase } from "@/lib/classes";

/** Los números reales con los que /planes (web) y la pestaña Planes (app)
 * explican los créditos: cuánto cuesta una clase en la red, cuántas te
 * alcanzan con cada plan y el rango de cada gimnasio. */

export type CostoTipico = { creditos: number; ejemplos: string[] };
export type RangoGimnasio = { gym: Gym; min: number; max: number };
export type DatosPlanes = {
  minRed: number;
  maxRed: number;
  tipico: CostoTipico[];
  porGimnasio: RangoGimnasio[];
};

/** Cada clase distinta una sola vez (Taller Forza, por ejemplo, tiene una
 * clase cada 10 minutos y no debe pesar más que los demás). */
function clasesDistintas(clases: Clase[]): Clase[] {
  const vistas = new Map<string, Clase>();
  for (const c of clases) {
    if (!c.gimnasioId || c.credits <= 0 || c.linkExterno) continue;
    vistas.set(`${c.gimnasioId}|${c.name.trim().toLowerCase()}|${c.credits}`, c);
  }
  return [...vistas.values()];
}

export async function getDatosPlanes(): Promise<DatosPlanes> {
  const [{ gyms }, todas] = await Promise.all([getGyms(), getAllClasesDeTodosLosGimnasios()]);
  const clases = clasesDistintas(todas);
  const creditos = clases.map((c) => c.credits);
  const minRed = creditos.length ? Math.min(...creditos) : 4;
  const maxRed = creditos.length ? Math.max(...creditos) : 9;

  // Cuántas clases te alcanzan con cada plan, según lo que cueste la clase:
  // los 5 costos más bajos que existen hoy, cada uno con gimnasios reales
  // de ejemplo (sin contar Experiencias).
  const nombrePorId = new Map(gyms.map((g) => [g.id, g.name.trim()]));
  const deGimnasios = clases.filter((c) => !esGimnasioDeExperiencias(nombrePorId.get(c.gimnasioId as string) ?? ""));
  const tipico = [...new Set(deGimnasios.map((c) => c.credits))]
    .sort((a, b) => a - b)
    .slice(0, 5)
    .map((creditos) => ({
      creditos,
      ejemplos: [...new Set(deGimnasios.filter((c) => c.credits === creditos).map((c) => nombrePorId.get(c.gimnasioId as string) ?? ""))]
        .filter(Boolean)
        .slice(0, 2),
    }));

  const porGimnasio: RangoGimnasio[] = gyms
    .map((gym) => {
      const cs = clases.filter((c) => c.gimnasioId === gym.id).map((c) => c.credits);
      return cs.length ? { gym, min: Math.min(...cs), max: Math.max(...cs) } : null;
    })
    .filter((x): x is RangoGimnasio => x !== null)
    .sort((a, b) => (esGimnasioDeExperiencias(a.gym.name) ? 1 : 0) - (esGimnasioDeExperiencias(b.gym.name) ? 1 : 0) || a.min - b.min);

  return { minRed, maxRed, tipico, porGimnasio };
}
