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
  // CXM: cross40 x Momba — 25 de diciembre y del 31 de dic al 4 de enero
  recfAOY4fBpgFAzZZ: [
    { desde: "2026-12-25", hasta: "2026-12-25" },
    { desde: "2026-12-31", hasta: "2027-01-04" },
  ],
  // BLACKBOX — 24 y 25 de diciembre, y del 31 de dic al 1 de enero
  recx8zqLABKDMZ4oG: [
    { desde: "2026-12-24", hasta: "2026-12-25" },
    { desde: "2026-12-31", hasta: "2027-01-01" },
  ],
  // SMASH BOX — 25 de diciembre, y del 31 de dic al 1 de enero
  recOxVorDV8n5DQvh: [
    { desde: "2026-12-25", hasta: "2026-12-25" },
    { desde: "2026-12-31", hasta: "2027-01-01" },
  ],
  // RING CALLE 91, RING CALLE 107, TERRAOM y WORKOUT 120 — no mandaron
  // horario de fin de año: cerrados 24-25 de dic y 31 de dic-1 de enero
  recLASPHNiyA8PCWw: [
    { desde: "2026-12-24", hasta: "2026-12-25" },
    { desde: "2026-12-31", hasta: "2027-01-01" },
  ],
  recZABhVnc4smvUfM: [
    { desde: "2026-12-24", hasta: "2026-12-25" },
    { desde: "2026-12-31", hasta: "2027-01-01" },
  ],
  recxUEFr7x45si19t: [
    { desde: "2026-12-24", hasta: "2026-12-25" },
    { desde: "2026-12-31", hasta: "2027-01-01" },
  ],
  rec5bm4JcMUXVxX5Z: [
    { desde: "2026-12-24", hasta: "2026-12-25" },
    { desde: "2026-12-31", hasta: "2027-01-01" },
  ],
  // TALLER FORZA — 25 de diciembre y del 1 al 3 de enero
  recwU7K3oNHcDhMJg: [
    { desde: "2026-12-25", hasta: "2026-12-25" },
    { desde: "2027-01-01", hasta: "2027-01-03" },
  ],
};

/** Días en que el gimnasio abre solo una parte del día: desde `desdeHora`
 * (HH:MM, hora Colombia) no hay clases. Las de antes se dan normal, así que
 * no se muestra letrero de vacaciones — esas clases simplemente no salen. */
export type CierreParcial = { fecha: string; desdeHora: string };

const CIERRES_PARCIALES: Record<string, CierreParcial[]> = {
  // CXM: cross40 x Momba — el 24 de diciembre solo hasta las 11 a. m.
  recfAOY4fBpgFAzZZ: [{ fecha: "2026-12-24", desdeHora: "11:00" }],
  // TALLER FORZA — el 24 y el 31 de diciembre solo hasta las 12 m.
  recwU7K3oNHcDhMJg: [
    { fecha: "2026-12-24", desdeHora: "12:00" },
    { fecha: "2026-12-31", desdeHora: "12:00" },
  ],
};

const HORA_BOGOTA = new Intl.DateTimeFormat("en-GB", {
  timeZone: "America/Bogota",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});
const FECHA_BOGOTA = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Bogota" });

/** true si la clase de `fechaISO` cae en un cierre de día completo o en la
 * parte cerrada de un día con cierre parcial. Es lo que hay que usar para
 * esconder clases y bloquear reservas. */
export function claseEnCierre(gimnasioId: string, fechaISO: string): boolean {
  const d = new Date(fechaISO);
  const fecha = FECHA_BOGOTA.format(d);
  if (cierreEnFecha(cierresDeGimnasio(gimnasioId), fecha)) return true;
  const hora = HORA_BOGOTA.format(d);
  return (CIERRES_PARCIALES[gimnasioId] ?? []).some((p) => p.fecha === fecha && hora >= p.desdeHora);
}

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
