/** Preventa de enero 2027: hasta el 31 de dic de 2026 (hora Colombia) se
 * puede comprar un plan a precio 2026 y elegir el día de enero en que
 * empieza. Se cobra hoy; los créditos llegan ese día (ver
 * activarPlanesProgramados) y el siguiente cobro es un mes después del
 * inicio, no de la compra. */
export const PREVENTA_ENERO = {
  compraHasta: new Date("2027-01-01T00:00:00-05:00"),
  inicioDesde: "2027-01-01",
  inicioHasta: "2027-01-31",
};

export function preventaAbierta(ahora: Date = new Date()): boolean {
  return ahora < PREVENTA_ENERO.compraHasta;
}

/** Fecha de hoy (YYYY-MM-DD) en Bogotá, UTC-5 sin horario de verano. */
export function hoyBogota(ahora: Date = new Date()): string {
  return new Date(ahora.getTime() - 5 * 3600_000).toISOString().slice(0, 10);
}

/** Valida el día de inicio que eligió la persona — nunca confiar en el
 * cliente. undefined = empieza hoy, como siempre. */
export function validarInicioProgramado(
  fecha: unknown,
  ahora: Date = new Date()
): { ok: true; inicio?: string } | { ok: false; error: string } {
  if (fecha === undefined || fecha === null || fecha === "") return { ok: true };
  if (typeof fecha !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(fecha)) {
    return { ok: false, error: "La fecha de inicio no es válida." };
  }
  if (!preventaAbierta(ahora)) {
    return { ok: false, error: "La preventa de enero ya terminó: tu plan empieza hoy." };
  }
  if (fecha < PREVENTA_ENERO.inicioDesde || fecha > PREVENTA_ENERO.inicioHasta) {
    return { ok: false, error: "Elige un día entre el 1 y el 31 de enero de 2027." };
  }
  return { ok: true, inicio: fecha };
}
