/** Festivos de Colombia (Ley 51 de 1983, "Ley Emiliani"), calculados — no
 * hay que actualizar ninguna lista cada año. Todas las fechas son días de
 * calendario "YYYY-MM-DD" en hora de Bogotá, igual que toBogotaDateString.
 *
 * Tres tipos:
 * - Fijos: caen el día que es, sin moverse.
 * - Trasladables: si no caen lunes, se pasan al lunes siguiente.
 * - Según Semana Santa: Jueves y Viernes Santo, y tres lunes contados
 *   desde el Domingo de Pascua (Ascensión, Corpus Christi y Sagrado
 *   Corazón, que ya caen lunes). */

const DIA_MS = 86_400_000;

const FIJOS: [number, number][] = [
  [1, 1], // Año Nuevo
  [5, 1], // Día del Trabajo
  [7, 20], // Independencia
  [8, 7], // Batalla de Boyacá
  [12, 8], // Inmaculada Concepción
  [12, 25], // Navidad
];

const TRASLADABLES: [number, number][] = [
  [1, 6], // Reyes Magos
  [3, 19], // San José
  [6, 29], // San Pedro y San Pablo
  [8, 15], // Asunción de la Virgen
  [10, 12], // Día de la Raza
  [11, 1], // Todos los Santos
  [11, 11], // Independencia de Cartagena
];

/** Días después del Domingo de Pascua. */
const SEGUN_PASCUA = [-3, -2, 43, 64, 71];

function ymd(utcMs: number): string {
  return new Date(utcMs).toISOString().slice(0, 10);
}

/** Domingo de Pascua (algoritmo de Meeus/Jones/Butcher), en ms UTC. */
function pascua(anio: number): number {
  const a = anio % 19;
  const b = Math.floor(anio / 100);
  const c = anio % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const mes = Math.floor((h + l - 7 * m + 114) / 31);
  const dia = ((h + l - 7 * m + 114) % 31) + 1;
  return Date.UTC(anio, mes - 1, dia);
}

function alLunes(utcMs: number): number {
  const diaSemana = new Date(utcMs).getUTCDay(); // domingo=0, lunes=1
  return utcMs + ((8 - diaSemana) % 7) * DIA_MS;
}

const cache = new Map<number, Set<string>>();

export function festivosDelAnio(anio: number): Set<string> {
  const guardado = cache.get(anio);
  if (guardado) return guardado;
  const fechas = new Set<string>();
  for (const [mes, dia] of FIJOS) fechas.add(ymd(Date.UTC(anio, mes - 1, dia)));
  for (const [mes, dia] of TRASLADABLES) fechas.add(ymd(alLunes(Date.UTC(anio, mes - 1, dia))));
  const domingoPascua = pascua(anio);
  for (const dias of SEGUN_PASCUA) fechas.add(ymd(domingoPascua + dias * DIA_MS));
  cache.set(anio, fechas);
  return fechas;
}

/** `fecha` es "YYYY-MM-DD" (día en Bogotá). */
export function esFestivo(fecha: string): boolean {
  const anio = Number(fecha.slice(0, 4));
  return Number.isFinite(anio) && festivosDelAnio(anio).has(fecha);
}

/** El primer festivo estrictamente después de `fecha` ("YYYY-MM-DD"). */
export function siguienteFestivo(fecha: string): string {
  const anio = Number(fecha.slice(0, 4));
  const candidatos = [...festivosDelAnio(anio), ...festivosDelAnio(anio + 1)].sort();
  return candidatos.find((f) => f > fecha)!;
}
