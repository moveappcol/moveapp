/** Cierres por vacaciones de un gimnasio: en esas fechas no se muestran sus
 * clases, no se puede reservar y la app y la web muestran un letrero de
 * "estamos de vacaciones" en vez de "no hay clases". Fechas en hora
 * Colombia (YYYY-MM-DD), las dos incluidas. Un cierre ya pasado no
 * estorba, así que no hay que borrarlo. */
export type CierreGimnasio = { desde: string; hasta: string };

const CIERRES: Record<string, CierreGimnasio[]> = {
  // BALANCE & BODY LAB — vacaciones de fin de año 2026
  recVPaMkTEId9LW8X: [{ desde: "2026-12-20", hasta: "2027-01-05" }],
  // LUCKY GIRL PILATES — vacaciones de fin de año 2026
  recrom0vViErPkLSV: [{ desde: "2026-12-22", hasta: "2027-01-06" }],
};

export function cierresDeGimnasio(gimnasioId: string): CierreGimnasio[] {
  return CIERRES[gimnasioId] ?? [];
}

/** El cierre que cubre `fecha` (YYYY-MM-DD, hora Colombia), o null. */
export function cierreEnFecha(cierres: CierreGimnasio[], fecha: string): CierreGimnasio | null {
  return cierres.find((c) => fecha >= c.desde && fecha <= c.hasta) ?? null;
}

/** Día en que el gimnasio vuelve a abrir: el siguiente a `hasta`. */
export function diaDeRegreso(cierre: CierreGimnasio): string {
  const [y, m, d] = cierre.hasta.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
}
