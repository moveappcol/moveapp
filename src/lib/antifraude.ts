import { getAirtableBase, escapeFormulaValue } from "./airtable";

/** Frena a quien usa UNIQUE para probar tarjetas robadas: cuentas nuevas
 * que intentan muchos cobros pequeños seguidos y casi todos salen
 * rechazados. Cada fraude que pasa termina en un contracargo, y si se
 * acumulan Wompi puede retener o suspender la cuenta de cobro de UNIQUE.
 *
 * - "Bloqueado" (casilla en "usuarios", la marca el equipo a mano): esa
 *   cuenta no puede pagar ni reservar.
 * - Más de MAX_RECHAZOS_POR_HORA cobros rechazados en la última hora: no
 *   se intenta otro hasta que pase la hora. */
export const MAX_RECHAZOS_POR_HORA = 3;

const MENSAJE_BLOQUEADA = "Tu cuenta está en revisión. Escríbenos a gerencia@uniqueappcol.com para ayudarte.";

export async function cuentaBloqueada(correo: string): Promise<boolean> {
  const records = await getAirtableBase()("usuarios")
    .select({
      filterByFormula: `AND(LOWER({Correo}) = LOWER("${escapeFormulaValue(correo)}"), {Bloqueado})`,
      maxRecords: 1,
    })
    .all();
  return records.length > 0;
}

async function rechazosUltimaHora(correo: string): Promise<number> {
  const records = await getAirtableBase()("Pagos")
    .select({
      filterByFormula: `AND(LOWER({Correo}) = LOWER("${escapeFormulaValue(correo)}"), {Estado} = "Rechazado", IS_AFTER(CREATED_TIME(), DATEADD(NOW(), -1, 'hours')))`,
      fields: ["Estado"],
    })
    .all();
  return records.length;
}

/** null si puede intentar el cobro; si no, el mensaje para la persona. Se
 * llama antes de cada cobro con tarjeta o Nequi que inicia la persona (no
 * en las renovaciones del cron). */
export async function motivoParaNoCobrar(correo: string): Promise<string | null> {
  // Si Airtable falla (o falta la columna), se deja pasar el cobro: este
  // freno nunca debe tumbar una venta legítima.
  const [bloqueada, rechazos] = await Promise.all([
    cuentaBloqueada(correo).catch(() => false),
    rechazosUltimaHora(correo).catch(() => 0),
  ]);
  if (bloqueada) return MENSAJE_BLOQUEADA;
  if (rechazos >= MAX_RECHAZOS_POR_HORA) {
    return "Tuviste varios pagos rechazados seguidos. Por seguridad, espera una hora antes de intentarlo otra vez, o usa otro medio de pago.";
  }
  return null;
}

export const MENSAJE_RESERVA_BLOQUEADA = MENSAJE_BLOQUEADA;
