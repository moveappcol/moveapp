/** Aviso de horarios de fin de año: en diciembre y hasta el festivo de Reyes
 * (lun 11 ene 2027) los gimnasios cambian horarios o cierran algunos días.
 * Mismas fechas que components/AvisoTemporadaNavidad.tsx de la app móvil;
 * el aviso desaparece solo el 12 de enero. */
const TEMPORADA = {
  inicio: new Date("2026-12-01T00:00:00-05:00"),
  fin: new Date("2027-01-12T00:00:00-05:00"),
};

export function esTemporadaNavidena(ahora: Date = new Date()): boolean {
  return ahora >= TEMPORADA.inicio && ahora < TEMPORADA.fin;
}
