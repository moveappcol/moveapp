import { getPaseDisponible, marcarPaseUsado, devolverPaseDeReserva } from "./challenge";
import { claseEnCierre } from "./cierres";
import { getAirtableBase, escapeFormulaValue } from "./airtable";
import { getUserCreditsByEmail, deductCredits, addCredits } from "./users";
import { cancelarReservaPremium } from "./experiencias-premium";
import { getClaseById, getClaseByIdBasic, precioEfectivo, invalidateClasesCupos, getAllClasesDeTodosLosGimnasios, claseAbiertaEnFecha } from "./classes";
import { esFestivo } from "./festivos";
import { cuentaBloqueada, MENSAJE_RESERVA_BLOQUEADA } from "./antifraude";
import { toBogotaDateString } from "./liquidaciones";
import {
  getGymById,
  getGymBillingInfo,
  getGyms,
  canAccessGymByGenero,
  esGimnasioDeExperiencias,
  DEFAULT_BOOKING_CUTOFF_MINUTES,
  reservationsAreOpen,
  reservationsOpenLabel,
} from "./gyms";
import { getPruebaActivaByEmail, type Prueba } from "./pruebas";
import { creditosQuedanDePrueba } from "./creditos-prueba";
import {
  sendLowRatingAlertEmail,
  sendNewReservationEmail,
  sendNuevaReservaGimnasioEmail,
  sendWaitlistPromotedEmail,
  sendCancelacionConAvisoEmail,
  sendCancelacionTardiaEmail,
} from "./email";
import { getWaitingInOrder, markWaitlistPromoted, markWaitlistDenied, getAllWaitingEntries } from "./waitlist";
import { sendPushNotification } from "./push";
import { crearNotificacion } from "./notificaciones";
import { formatFechaLarga, formatHora } from "./dias";

const OWNER_EMAIL = "gerencia@uniqueappcol.com";
const LOW_RATING_THRESHOLD = 3;

export type BookingResult =
  | { ok: true; reservationId: string; remainingCredits: number }
  | {
      ok: false;
      error: string;
      code?:
        | "perfil_incompleto"
        | "ya_reservada"
        | "sin_creditos"
        | "experiencia_requiere_plan"
        | "sin_pase_gratis";
    };

export type CancelResult =
  | { ok: true; refunded: boolean }
  | { ok: false; error: string };

export type ReservationParams = {
  userEmail: string;
  userName: string;
  claseId: string;
  gimnasioId: string;
  claseCredits: number;
  fechaISO: string;
  /** Texto libre y opcional — dolores o molestias que la persona quiere que
   * el gimnasio tenga en cuenta para esa clase. Va tal cual en el PDF de
   * "reservas finales" que recibe el gimnasio (ver pdf.tsx). */
  molestias?: string;
  /** Reservar con el pase de clase gratis del Challenge (ver challenge.ts):
   * no descuenta créditos ni pide tenerlos; no aplica a Experiencias. */
  usarPaseGratis?: boolean;
};

export type Reservation = {
  id: string;
  claseId: string | null;
  gimnasioId: string | null;
  fecha: string | null;
  estado: string | null;
  correo: string | null;
  calificacion: number | null;
  comentario: string | null;
};

export type ReservaDetalle = {
  id: string;
  userName: string;
  estado: string;
  cedula: string;
  correo: string;
  molestias: string;
  recordatorioEnviado: boolean;
  recordatorioCancelacionEnviado: boolean;
  correoDespuesClaseEnviado: boolean;
  listaFinalEnviada: boolean;
};

type ReservaConClaseYFecha = ReservaDetalle & { claseId: string; fecha: string | null };

function mapReservaRecord(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  r: any
): ReservaConClaseYFecha {
  return {
    id: r.id,
    claseId: (r.get("Clase") as string[] | undefined)?.[0] ?? "",
    fecha: (r.get("Fecha") as string) ?? null,
    userName: ((r.get("Usuario") as string) ?? "Desconocido").trim(),
    estado: ((r.get("Estado") as string) ?? "Reservado").trim(),
    cedula: ((r.get("Cedula") as string) ?? "").trim(),
    correo: ((r.get("Correo") as string) ?? "").trim(),
    molestias: ((r.get("Molestias") as string) ?? "").trim(),
    recordatorioEnviado: Boolean(r.get("Recordatorio enviado")),
    recordatorioCancelacionEnviado: Boolean(r.get("Recordatorio cancelacion enviado")),
    correoDespuesClaseEnviado: Boolean(r.get("Correo despues clase enviado")),
    listaFinalEnviada: Boolean(r.get("Lista final enviada")),
  };
}

/** Trae TODAS las reservas una sola vez. Los crons que recorren muchas
 * clases en un mismo run deben llamar esto UNA vez y filtrar en memoria con
 * `filterReservationsDetailForClase` — hacer una llamada nueva a Airtable
 * (trayendo la tabla completa) por cada clase fue lo que tumbó el cron de
 * liquidaciones por quedarse sin memoria (confirmado en producción:
 * contenedor reiniciándose por OOM cada pocas corridas). */
export async function fetchAllReservasDetalle(): Promise<ReservaConClaseYFecha[]> {
  const base = getAirtableBase();
  const records = await base("Reservas").select().all();
  return records.map(mapReservaRecord);
}

/** Filtra en memoria (sin llamar a Airtable) las reservas de una clase
 * específica, a partir de lo que trajo fetchAllReservasDetalle.
 *
 * `fechaEsperada` (el `fecha` real de la clase, ISO) es un segundo filtro
 * obligatorio, no cosmético: hay reservas viejas (de antes de que existiera
 * el flujo real de reservar) cuyo campo "Clase" quedó enlazado a decenas de
 * clases en vez de una sola — filtrar solo por `Clase[0] === claseId` hacía
 * que esas reservas aparecieran en la lista de asistentes de clases que esa
 * persona nunca reservó de verdad (confirmado en producción: gente
 * apareciendo en listas de clases ajenas). El campo "Fecha" de la reserva sí
 * queda confiable — se guarda igual a `clase.fecha` al momento de reservar
 * (ver createReservation) — así que cruzarlo descarta esas reservas mal
 * enlazadas sin tener que arreglar cada fila vieja a mano. */
export function filterReservationsDetailForClase(
  todas: ReservaConClaseYFecha[],
  claseId: string,
  fechaEsperada: string
): ReservaDetalle[] {
  return todas.filter((r) => r.claseId === claseId && r.fecha === fechaEsperada);
}

/** Todas las reservas de una clase (cualquier estado), para armar el
 * reporte de liquidación. Trae la tabla completa cada vez que se llama —
 * bien para un uso puntual (ej. el webhook de corrección, que solo procesa
 * una clase por invocación), pero un cron que recorre muchas clases en el
 * mismo run debe usar fetchAllReservasDetalle + filterReservationsDetailForClase
 * en su lugar (ver el comentario ahí). */
export async function getReservationsDetailForClase(
  claseId: string,
  fechaEsperada: string
): Promise<ReservaDetalle[]> {
  const todas = await fetchAllReservasDetalle();
  return filterReservationsDetailForClase(todas, claseId, fechaEsperada);
}

/** Marca que ya se le mandó el recordatorio de 3h antes a esta reserva —
 * evita reenviarlo si el cron corre varias veces dentro de la ventana. */
export async function markRecordatorioEnviado(reservationId: string): Promise<void> {
  const base = getAirtableBase();
  await base("Reservas").update([{ id: reservationId, fields: { "Recordatorio enviado": true } }], {
    typecast: true,
  });
}

/** Marca que ya se le mandó el recordatorio de 27h (todavía puedes
 * cancelar sin costo) a esta reserva. Checkbox "Recordatorio cancelacion
 * enviado" en Reservas. */
export async function markRecordatorioCancelacionEnviado(reservationId: string): Promise<void> {
  const base = getAirtableBase();
  await base("Reservas").update(
    [{ id: reservationId, fields: { "Recordatorio cancelacion enviado": true } }],
    { typecast: true }
  );
}

/** Marca que ya se le mandó el correo "AFTER CLASS" a esta reserva — evita
 * reenviarlo si el cron corre varias veces dentro de la ventana. */
export async function markCorreoDespuesClaseEnviado(reservationId: string): Promise<void> {
  const base = getAirtableBase();
  await base("Reservas").update(
    [{ id: reservationId, fields: { "Correo despues clase enviado": true } }],
    { typecast: true }
  );
}

/** Marca que ya se incluyó esta reserva en la "lista final de asistentes"
 * que se le manda al gimnasio (ver cron reservas-finales) — vive en la
 * reserva, no en Liquidacion, porque Liquidacion pasó a ser una fila por
 * gimnasio por quincena (ver liquidaciones.ts) y este aviso es por clase
 * puntual, no por periodo. Se marcan solo las confirmadas, que son las que
 * de verdad salen en el PDF. */
export async function marcarListaFinalEnviada(reservationIds: string[]): Promise<void> {
  if (reservationIds.length === 0) return;
  const base = getAirtableBase();
  for (let i = 0; i < reservationIds.length; i += 10) {
    const lote = reservationIds.slice(i, i + 10).map((id) => ({
      id,
      fields: { "Lista final enviada": true },
    }));
    await base("Reservas").update(lote, { typecast: true });
  }
}

export const CANCELLATION_WINDOW_HOURS = 24;
/** Las Experiencias de UNIQUE (caminatas, salidas) se organizan con días de
 * anticipación — entradas, guía, café —, así que los créditos solo se
 * devuelven si se cancela hasta 3 días antes. Las Premium tienen su propia
 * regla (ver CANCELACION_PREMIUM_DIAS). */
export const CANCELLATION_WINDOW_HOURS_EXPERIENCIAS = 72;

/** Horas antes de la clase hasta las que cancelar devuelve los créditos. */
export function horasParaCancelar(gimnasioNombre: string | null | undefined): number {
  return gimnasioNombre && esGimnasioDeExperiencias(gimnasioNombre)
    ? CANCELLATION_WINDOW_HOURS_EXPERIENCIAS
    : CANCELLATION_WINDOW_HOURS;
}
const MAX_MONTHLY_RESERVATIONS_PER_GYM = 3;

/** "Y-M" del mes de una fecha en hora de Bogotá (no la del proceso del
 * servidor, que en producción puede no ser America/Bogota). */
function toBogotaMonthKey(iso: string): string {
  const fmt = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Bogota",
    year: "numeric",
    month: "2-digit",
  });
  const parts = fmt.formatToParts(new Date(iso));
  const year = parts.find((p) => p.type === "year")?.value;
  const month = parts.find((p) => p.type === "month")?.value;
  return `${year}-${month}`;
}

// Colombia no usa horario de verano — Bogotá es UTC-5 todo el año, así que
// este offset fijo sí es seguro (no como asumir un offset fijo en zonas
// horarias con DST).
const BOGOTA_UTC_OFFSET_HOURS = 5;

function bogotaCalendarMonthRange(aroundISO: string): { start: Date; end: Date } {
  const [year, month] = toBogotaMonthKey(aroundISO).split("-").map(Number);
  return {
    start: new Date(Date.UTC(year, month - 1, 1, BOGOTA_UTC_OFFSET_HOURS, 0, 0)),
    end: new Date(Date.UTC(year, month, 1, BOGOTA_UTC_OFFSET_HOURS, 0, 0)),
  };
}

/** Rango [inicio, fin) de "un mes" para contar el límite de reservas por
 * gimnasio — el ciclo real de SUS créditos, no el mes calendario ni
 * específicamente el de un plan. Se ancla en Vencimiento (users.ts), que
 * addCreditsByEmail siempre pone a 1 mes exacto desde el momento en que de
 * verdad se le dan créditos "reales": el cobro mensual de un plan, canjear
 * un regalo, o comprar créditos sueltos — las tres formas usan el mismo
 * oneMonthFrom, así que Vencimiento ya es el ancla correcta sin tener que
 * distinguir de dónde vinieron. Así, si su plan era hasta el 28 de octubre
 * y después canjeó un regalo, su ciclo ya no sigue contando desde el plan
 * vencido — arranca de nuevo desde el canje del regalo. Solo cae al mes
 * calendario (en hora de Bogotá) si nunca ha tenido Vencimiento (ej. solo
 * ha usado la Prueba, que no lo extiende a propósito — ver chargeTrial en
 * billing.ts). */
function reservationPeriodRange(
  vencimientoISO: string | null,
  aroundISO: string
): { start: Date; end: Date } {
  if (!vencimientoISO) return bogotaCalendarMonthRange(aroundISO);

  const around = new Date(aroundISO).getTime();
  let end = new Date(vencimientoISO);
  let start = new Date(end);
  // setUTCMonth (no setMonth) a propósito: setMonth usa la zona horaria
  // LOCAL del proceso, que en producción puede no ser UTC ni Bogotá — esto
  // tiene que dar el mismo resultado sin importar en qué TZ corra el
  // servidor.
  start.setUTCMonth(start.getUTCMonth() - 1);
  // Vencimiento puede estar un poco vencido (si el próximo cobro/canje
  // todavía no pasó) o la clase que se reserva puede caer en un período
  // futuro o pasado. Se ajusta de a un mes hasta encontrar el período que
  // de verdad contiene `aroundISO`, con un tope para nunca quedar en un
  // ciclo infinito si algo viniera mal.
  for (let i = 0; i < 24 && (around < start.getTime() || around >= end.getTime()); i++) {
    if (around < start.getTime()) {
      end = start;
      start = new Date(end);
      start.setUTCMonth(start.getUTCMonth() - 1);
    } else {
      start = end;
      end = new Date(start);
      end.setUTCMonth(end.getUTCMonth() + 1);
    }
  }
  return { start, end };
}

/** Cuántas reservas tiene esta persona en este gimnasio, en el período de
 * reservas vigente para ella (ver reservationPeriodRange) — sin contar las
 * que canceló a tiempo (esas no le "cuentan" un cupo). Se filtra en JS por
 * el mismo motivo que en otros lugares del código: no es confiable filtrar
 * por fecha/link en una fórmula de Airtable. */
/** Antes traía TODA la tabla Reservas (select().all() sin filtro) cada vez
 * que CUALQUIER persona intentaba reservar CUALQUIER clase — con la tabla
 * creciendo eso se volvió una de las causas principales de que la cuenta
 * de Airtable se pasara del límite mensual de llamadas (aparte del límite
 * aparte de 5 llamadas/segundo por base, que también se dispara más fácil
 * mientras más llamadas caras como esta hace la app). Ahora Airtable filtra
 * por Usuario+Estado del lado del servidor — el resto (gimnasio, período)
 * se sigue filtrando en JS porque ARRAYJOIN sobre el campo de link
 * concatena el NOMBRE del gimnasio vinculado, no su id, así que no se puede
 * filtrar por gimnasioId directo en la fórmula. */
async function countMonthlyReservationsAtGym(
  userName: string,
  gimnasioId: string,
  period: { start: Date; end: Date }
): Promise<number> {
  const base = getAirtableBase();
  const records = await base("Reservas")
    .select({
      // Ninguna cancelación cuenta para el límite — ni a tiempo ni tarde
      // ("Cancelado on time " trae un espacio al final en Airtable, por
      // eso LEFT/TRIM). Si la persona no fue, no gastó una de sus 3
      // reservas del ciclo en ese gimnasio. Se filtra también abajo en JS.
      filterByFormula: `AND({Usuario} = "${escapeFormulaValue(userName)}", LEFT(TRIM({Estado}&""), 9) != "Cancelado")`,
    })
    .all();
  return records.filter((r) => {
    const estado = ((r.get("Estado") as string | undefined) ?? "").trim();
    if (estado.startsWith("Cancelado")) return false;

    const gimnasios = r.get("Gimnasios") as string[] | undefined;
    if (!gimnasios?.includes(gimnasioId)) return false;

    const fecha = r.get("Fecha") as string | undefined;
    if (!fecha) return false;
    const fechaMs = new Date(fecha).getTime();
    if (fechaMs < period.start.getTime() || fechaMs >= period.end.getTime()) return false;

    return true;
  }).length;
}

/**
 * Esquema en Airtable — tabla "Reservas":
 *   - Usuario    (texto — nombre de quien reserva)
 *   - Clase      (link a Clases)
 *   - Gimnasios  (link a Gimnasios)
 *   - Fecha      (fecha y hora)
 *   - Estado     (selección: "Reservado", "Cancelado on time", "Asistió", "No asistió", ...)
 *   - Cedula     (texto — copiada del perfil del usuario al reservar)
 *   - Correo     (texto — copiado de la cuenta del usuario al reservar)
 *   - "Recordatorio enviado" (casilla — evita reenviar el correo de 3h antes
 *      cuando el cron corre varias veces dentro de la ventana)
 *   - "Correo despues clase enviado" (casilla — evita reenviar el correo
 *      "AFTER CLASS" cuando el cron corre varias veces dentro de la ventana)
 *   - Calificación (número 1–5 — opcional, la pone el usuario desde "Mis
 *      reservas" hasta 24h después de terminada la clase)
 *   - Comentario    (texto largo, opcional — junto con la calificación)
 *   - Molestias     (texto largo, opcional — dolores o molestias que la
 *      persona quiere que el gimnasio tenga en cuenta; sale en el PDF de
 *      "reservas finales" que recibe el gimnasio)
 *
 * Puede seguir existiendo un campo "Tipo" acá de cuando esta clasificación
 * vivía por reserva — ya no se lee: el Tipo A/B es del cupo de la clase
 * (ver TipoClase en classes.ts), no de cada persona que la reserva.
 */
/** Créditos del saldo que NO son de la Prueba UNIQUE activa (sueltos,
 * regalos, referidos…) — con esos sí se pueden reservar Experiencias
 * durante la Prueba (ver creditosQuedanDePrueba). */
async function creditosFueraDePrueba(prueba: Prueba, saldo: number): Promise<number> {
  return Math.max(0, saldo - (await creditosQuedanDePrueba(prueba)));
}

const MENSAJE_EXPERIENCIA_CON_PRUEBA =
  "Los créditos de la Prueba UNIQUE no sirven para Experiencias. Compra créditos sueltos o accede a uno de nuestros planes para reservarla.";

/** Requisitos para entrar a una lista de espera — los mismos de reservar
 * (ver createReservation) que dependen de la persona y no del cupo:
 * créditos suficientes para esa clase, cédula registrada, acceso al gimnasio
 * por género y, si es una Experiencia durante la Prueba UNIQUE, créditos
 * suficientes que no sean de la Prueba.
 * Sin esto, cualquiera recién registrado y sin comprar nada podía meterse a
 * la fila (el gimnasio la veía en su panel y le llegaba el correo), aunque
 * después nunca se le iba a poder concretar la reserva al tocarle el turno. */
export async function validarEntradaListaEspera(params: {
  userEmail: string;
  gimnasioId: string;
  claseCredits: number;
  /** Experiencia Premium: no tiene lista de espera (ver abajo). */
  premium?: boolean;
}): Promise<
  | { ok: true }
  | {
      ok: false;
      error: string;
      code?: "perfil_incompleto" | "sin_creditos" | "experiencia_requiere_plan";
    }
> {
  const [account, gym] = await Promise.all([
    getUserCreditsByEmail(params.userEmail),
    getGymById(params.gimnasioId),
  ]);

  // Premium (créditos + plata): la lista de espera promueve cobrando solo
  // créditos, así que no aplica.
  if (params.premium) {
    return { ok: false, error: "Esta experiencia Premium no tiene lista de espera. Escríbenos si quieres que te avisemos si se libera un cupo." };
  }

  if (!account || account.credits < params.claseCredits) {
    const tienes = account?.credits ?? 0;
    return {
      ok: false,
      error: `Para unirte a la lista de espera necesitas créditos suficientes: tienes ${tienes} y esta clase vale ${params.claseCredits}.`,
      code: "sin_creditos",
    };
  }
  if (!account.cedula) {
    return {
      ok: false,
      error: "Completa tu perfil (cédula) antes de unirte a la lista de espera.",
      code: "perfil_incompleto",
    };
  }
  if (gym && !canAccessGymByGenero(gym.genero, account.genero)) {
    return { ok: false, error: "Este gimnasio no está disponible para tu perfil." };
  }
  // Basta con tener créditos suficientes (sean de un plan o sueltos). La
  // única excepción son las Experiencias durante la Prueba UNIQUE, igual
  // que al reservar.
  if (gym && esGimnasioDeExperiencias(gym.name)) {
    const pruebaActiva = await getPruebaActivaByEmail(params.userEmail);
    if (
      pruebaActiva &&
      (await creditosFueraDePrueba(pruebaActiva, account.credits)) < params.claseCredits
    ) {
      return {
        ok: false,
        error: MENSAJE_EXPERIENCIA_CON_PRUEBA,
        code: "experiencia_requiere_plan",
      };
    }
  }
  return { ok: true };
}

export async function createReservation(params: ReservationParams): Promise<BookingResult> {
  const { userEmail, userName, claseId, gimnasioId, claseCredits, fechaISO, molestias, usarPaseGratis } = params;

  if (!reservationsAreOpen()) {
    return {
      ok: false,
      error: `Todavía estamos cargando los cupos — las reservas abren el ${reservationsOpenLabel()}.`,
    };
  }

  const gym = await getGymById(gimnasioId);
  const bookingCutoffMinutes = gym?.bookingCutoffMinutes ?? DEFAULT_BOOKING_CUTOFF_MINUTES;
  const minutesUntilClass = (new Date(fechaISO).getTime() - Date.now()) / (1000 * 60);
  if (minutesUntilClass < bookingCutoffMinutes) {
    return {
      ok: false,
      error: `Las reservas para esta clase cierran ${bookingCutoffMinutes} minutos antes de que empiece.`,
    };
  }

  // Un festivo con horario especial o cerrado (ver claseAbiertaEnFecha):
  // la clase de siempre no se da ese día aunque alguien tenga el link.
  if (gym?.horarioFestivos && gym.horarioFestivos !== "normal" && esFestivo(toBogotaDateString(fechaISO))) {
    const clase = await getClaseByIdBasic(claseId);
    if (clase && !claseAbiertaEnFecha({ fecha: fechaISO, soloFestivos: clase.soloFestivos }, gym.horarioFestivos)) {
      return { ok: false, error: "Esta clase no se da este festivo. Mira el horario de festivo del gimnasio." };
    }
  }

  // Gimnasio de vacaciones (ver cierres.ts): aunque alguien tenga el link
  // de una clase de esas fechas, no se puede reservar.
  if (gym && claseEnCierre(gym.id, fechaISO)) {
    return { ok: false, error: "El gimnasio está cerrado a esa hora por temporada de fiestas. ¡Felices fiestas!" };
  }

  // Las experiencias Premium se pagan con créditos + plata desde su propio
  // checkout (ver experiencias-premium.ts) — nunca solo con créditos.
  if (gym && esGimnasioDeExperiencias(gym.name)) {
    const claseInfo = await getClaseByIdBasic(claseId);
    if (claseInfo?.premium) {
      return { ok: false, error: "Esta experiencia es Premium: resérvala desde su tarjeta, con créditos + plata." };
    }
  }

  if (await cuentaBloqueada(userEmail).catch(() => false)) {
    return { ok: false, error: MENSAJE_RESERVA_BLOQUEADA };
  }

  const account = await getUserCreditsByEmail(userEmail);
  if (!account) {
    return {
      ok: false,
      error: "No encontramos un plan de créditos activo para tu cuenta todavía.",
    };
  }
  // Con el pase de clase gratis no hace falta tener créditos — pero sí
  // tener un pase vigente, y no sirve para Experiencias.
  const pase = usarPaseGratis ? await getPaseDisponible(userEmail) : null;
  if (usarPaseGratis) {
    if (!pase) {
      return { ok: false, error: "No tienes una clase gratis disponible.", code: "sin_pase_gratis" };
    }
    if (gym && esGimnasioDeExperiencias(gym.name)) {
      return { ok: false, error: "La clase gratis del challenge no aplica para Experiencias." };
    }
  } else if (account.credits < claseCredits) {
    return {
      ok: false,
      error: `No tienes créditos suficientes: te quedan ${account.credits} y esta clase vale ${claseCredits}.`,
      code: "sin_creditos",
    };
  }
  if (!account.cedula) {
    return {
      ok: false,
      error: "Completa tu perfil (cédula) antes de reservar.",
      code: "perfil_incompleto",
    };
  }
  if (gym && !canAccessGymByGenero(gym.genero, account.genero)) {
    return {
      ok: false,
      error: "Este gimnasio no está disponible para tu perfil.",
    };
  }

  // Las Experiencias (eventos especiales, cupos limitados — ver
  // esGimnasioDeExperiencias en gyms.ts) se reservan con créditos de un
  // plan o con créditos sueltos, pero no con los de la Prueba UNIQUE: si la
  // tiene activa, solo cuentan los créditos que no son de la Prueba (ver
  // creditosFueraDePrueba).
  if (gym && esGimnasioDeExperiencias(gym.name)) {
    const pruebaActiva = await getPruebaActivaByEmail(userEmail);
    if (pruebaActiva && (await creditosFueraDePrueba(pruebaActiva, account.credits)) < claseCredits) {
      return {
        ok: false,
        error: MENSAJE_EXPERIENCIA_CON_PRUEBA,
        code: "experiencia_requiere_plan",
      };
    }
  }

  const period = reservationPeriodRange(account.vencimiento, fechaISO);
  const monthlyCount = await countMonthlyReservationsAtGym(userName, gimnasioId, period);
  if (monthlyCount >= MAX_MONTHLY_RESERVATIONS_PER_GYM) {
    return {
      ok: false,
      error: `Ya llegaste al máximo de ${MAX_MONTHLY_RESERVATIONS_PER_GYM} reservas este mes en este gimnasio.`,
    };
  }

  const yaReservada = (await getActiveReservationClaseIds(userEmail)).has(claseId);
  if (yaReservada) {
    return {
      ok: false,
      error: "Ya tienes una reserva activa para esta clase.",
      code: "ya_reservada",
    };
  }

  const base = getAirtableBase();
  const created = await base("Reservas").create([
    {
      fields: {
        Usuario: userName,
        Clase: [claseId],
        Gimnasios: [gimnasioId],
        Fecha: fechaISO,
        Estado: "Reservado",
        Cedula: account.cedula,
        Correo: userEmail,
        Molestias: molestias?.trim() || "",
        ...(pase ? { PaseGratis: true } : {}),
      },
    },
  ]);

  let remainingCredits = account.credits;
  if (pase) {
    await marcarPaseUsado(pase.id, created[0].id);
  } else {
    remainingCredits = await deductCredits(account.recordId, claseCredits);
  }
  invalidateClasesCupos();

  // Si esta persona ya estaba en la lista de espera de esta misma clase y
  // reservó directo (sin pasar por la promoción automática), su entrada se
  // queda "Esperando" para siempre — nada más la cerraba. Eso hacía que el
  // gimnasio la viera a la vez como inscrita Y en lista de espera en su
  // panel. No bloquea la reserva ya hecha si esto falla.
  try {
    const esperando = await getWaitingInOrder(claseId);
    const propia = esperando.find((e) => e.correo.toLowerCase() === userEmail.toLowerCase());
    if (propia) await markWaitlistDenied(propia.id);
  } catch {
    // ver comentario arriba
  }

  await sendNewReservationEmail({
    ownerEmail: OWNER_EMAIL,
    userName,
    userEmail,
    gimnasio: gym?.name ?? gimnasioId,
    fechaISO,
    creditos: pase ? 0 : claseCredits,
    creditosRestantes: remainingCredits,
  }).catch(() => {});

  const claseReservada = await getClaseById(claseId).catch(() => null);
  try {
    await crearNotificacion({
      gimnasioId,
      tipo: "Nueva reserva",
      mensaje: `${userName} reservó ${claseReservada?.name ?? "una clase"} — ${formatFechaLarga(fechaISO)}, ${formatHora(fechaISO)}.`,
    });
  } catch {
    // ver crearNotificacion — nunca debe tumbar la reserva ya hecha.
  }

  // Correo al gimnasio por cada reserva, solo si lo pidió (casilla "Correo
  // por cada reserva" en Gimnasios). Tampoco debe tumbar la reserva.
  try {
    const gymInfo = await getGymBillingInfo(gimnasioId);
    if (gymInfo?.correoPorCadaReserva) {
      await sendNuevaReservaGimnasioEmail({
        gymEmail: gymInfo.email,
        gimnasio: gymInfo.name,
        userName,
        clase: claseReservada?.name ?? "Clase",
        fechaISO,
        molestias,
      });
    }
  } catch {
    // ver comentario arriba
  }

  return { ok: true, reservationId: created[0].id, remainingCredits };
}

/** Ids de clase con una reserva "Reservado" activa de esta persona (por
 * correo, no por nombre — dos personas pueden compartir nombre). Se filtra
 * en JS porque ARRAYJOIN sobre un campo de link junta el nombre del link,
 * no su id. Sirve tanto para no mostrar "Reservar"/lista de espera en una
 * clase que ya se tiene reservada, como para bloquear que se reserve o se
 * entre a la lista de espera dos veces para la misma clase.
 *
 * Solo cuentan reservas de clases que TODAVÍA no pasaron: las clases
 * recurrentes reutilizan la misma fila semana a semana (el "Horario" se
 * adelanta 7 días en vez de crear una fila nueva — ver renovarClasesPasadas
 * en classes.ts), así que si no se filtrara por fecha, haber ido a esa
 * clase la semana pasada bloquearía para siempre volver a reservarla. */
export async function getActiveReservationClaseIds(userEmail: string): Promise<Set<string>> {
  const base = getAirtableBase();
  const records = await base("Reservas")
    .select({
      filterByFormula: `AND(LOWER({Correo}) = LOWER("${escapeFormulaValue(userEmail)}"), {Estado} = "Reservado")`,
    })
    .all();

  const ahora = Date.now();
  const ids = new Set<string>();
  for (const record of records) {
    const claseId = (record.get("Clase") as string[] | undefined)?.[0];
    if (!claseId) continue;
    const fecha = record.get("Fecha") as string | undefined;
    if (fecha && new Date(fecha).getTime() <= ahora) continue;
    ids.add(claseId);
  }
  return ids;
}

const RESERVATION_HISTORY_WINDOW_HOURS = 24;

export async function getReservationsForUser(userEmail: string): Promise<Reservation[]> {
  const base = getAirtableBase();
  const records = await base("Reservas")
    .select({
      filterByFormula: `LOWER({Correo}) = LOWER("${escapeFormulaValue(userEmail)}")`,
    })
    .all();

  const now = Date.now();

  return records
    .map((record) => ({
      id: record.id,
      claseId: (record.get("Clase") as string[] | undefined)?.[0] ?? null,
      gimnasioId: (record.get("Gimnasios") as string[] | undefined)?.[0] ?? null,
      fecha: (record.get("Fecha") as string) ?? null,
      estado: (record.get("Estado") as string) ?? null,
      correo: (record.get("Correo") as string) ?? null,
      calificacion: (record.get("Calificación") as number) ?? null,
      comentario: (record.get("Comentario") as string) ?? null,
    }))
    // Una vez pasa la fecha de la clase, la reserva se sigue mostrando 24h
    // más y después desaparece de "Mis reservas" (no se borra de Airtable —
    // liquidaciones y otros reportes siguen leyendo la tabla completa).
    .filter(
      (r) => !r.fecha || now - new Date(r.fecha).getTime() < RESERVATION_HISTORY_WINDOW_HOURS * 60 * 60 * 1000
    )
    .sort((a, b) => (b.fecha ?? "").localeCompare(a.fecha ?? ""));
}

/**
 * Cancela una reserva. Si faltan 24h o más para la clase (72h en las
 * Experiencias, ver horasParaCancelar), se devuelven los créditos
 * ("Cancelado on time"). Si no, los créditos quedan cobrados igual
 * ("Cancelado").
 */
export async function cancelReservation(params: {
  reservationId: string;
  userEmail: string;
}): Promise<CancelResult> {
  const base = getAirtableBase();
  const record = await base("Reservas").find(params.reservationId);

  const fecha = record.get("Fecha") as string | undefined;
  if (!fecha) {
    return { ok: false, error: "Esta reserva no tiene fecha registrada." };
  }

  const estadoActual = record.get("Estado") as string | undefined;
  if (estadoActual && estadoActual.startsWith("Cancelado")) {
    return { ok: false, error: "Esta reserva ya está cancelada." };
  }

  const claseId = (record.get("Clase") as string[] | undefined)?.[0];
  const clase = claseId ? await getClaseById(claseId) : null;
  if (!clase) {
    return { ok: false, error: "No se encontró la clase de esta reserva." };
  }

  // Reserva de una experiencia Premium (pagada con créditos + plata): tiene
  // su propia regla de cancelación (ver cancelarReservaPremium).
  const pagoPremium = (record.get("Pago premium") as string | undefined)?.trim();
  if (pagoPremium) {
    const r = await cancelarReservaPremium({
      reservationId: params.reservationId,
      referencia: pagoPremium,
      fechaISO: fecha,
      userEmail: params.userEmail,
    });
    return r.ok ? { ok: true, refunded: true } : { ok: false, error: r.error };
  }

  const account = await getUserCreditsByEmail(params.userEmail);
  if (!account) {
    return { ok: false, error: "No encontramos tu cuenta de créditos." };
  }

  const gimnasioId = (record.get("Gimnasios") as string[] | undefined)?.[0];
  const gym = gimnasioId ? await getGymBillingInfo(gimnasioId) : null;

  const hoursUntilClass = (new Date(fecha).getTime() - Date.now()) / (1000 * 60 * 60);
  const onTime = hoursUntilClass >= horasParaCancelar(gym?.name);

  await base("Reservas").update(
    [
      {
        id: params.reservationId,
        fields: { Estado: onTime ? "Cancelado on time" : "Cancelado" },
      },
    ],
    { typecast: true }
  );

  // Reserva hecha con el pase de clase gratis: no se devuelven créditos
  // (no se cobraron); si canceló a tiempo, se le devuelve el pase.
  if (record.get("PaseGratis")) {
    if (onTime) await devolverPaseDeReserva(params.reservationId);
  } else if (onTime) {
    await addCredits(account.recordId, clase.credits);
  }
  invalidateClasesCupos();

  if (gimnasioId) {
    await promoverDeListaDeEspera({
      claseId: clase.id,
      gimnasioId,
      gimnasioNombre: gym?.name ?? "",
      claseCredits: precioEfectivo(clase),
      fechaISO: fecha,
      cuposLibres: 1,
    });

    const userName = ((record.get("Usuario") as string) ?? "Alguien").trim();
    const emailParams = {
      ownerEmail: OWNER_EMAIL,
      gymEmail: gym?.email ?? null,
      userName,
      gimnasio: gym?.name ?? gimnasioId,
      fechaISO: fecha,
    };
    await (onTime
      ? sendCancelacionConAvisoEmail(emailParams)
      : sendCancelacionTardiaEmail(emailParams)
    ).catch(() => {});

    try {
      await crearNotificacion({
        gimnasioId,
        tipo: "Cancelación",
        mensaje: `${userName} canceló ${clase.name} — ${formatFechaLarga(fecha)}, ${formatHora(fecha)}.${
          onTime ? "" : " Cancelación tardía: igual se les paga ese cupo."
        }`,
      });
    } catch {
      // ver crearNotificacion — nunca debe tumbar la cancelación ya hecha.
    }
  }

  return { ok: true, refunded: onTime };
}

/** Promueve hasta `cuposLibres` personas de la fila de esa clase — cada una
 * reserva de verdad (cobra créditos) y recibe correo + push. Si a alguien le
 * falla la reserva (sin créditos, perfil incompleto, etc.) se sigue con la
 * siguiente en la fila sin gastar ahí un cupo libre. La llama tanto
 * cancelReservation (siempre con cuposLibres=1, porque cancelar libera
 * exactamente uno) como promoverListasDeEsperaConCupo (el cron que revisa
 * cupos subidos a mano en Airtable, donde puede haber más de uno libre). No
 * valida cupo por su cuenta — confía en que quien llama ya lo calculó bien,
 * así que nunca hay que llamarla con más `cuposLibres` del que de verdad
 * hay disponible. */
async function promoverDeListaDeEspera(params: {
  claseId: string;
  gimnasioId: string;
  gimnasioNombre: string;
  claseCredits: number;
  fechaISO: string;
  cuposLibres: number;
}): Promise<number> {
  if (params.cuposLibres <= 0) return 0;
  const waiting = await getWaitingInOrder(params.claseId);

  let promovidos = 0;
  for (const entry of waiting) {
    if (promovidos >= params.cuposLibres) break;

    const result = await promoverEntradaListaEspera({
      entryId: entry.id,
      correo: entry.correo,
      nombre: entry.nombre,
      claseId: params.claseId,
      gimnasioId: params.gimnasioId,
      gimnasioNombre: params.gimnasioNombre,
      claseCredits: params.claseCredits,
      fechaISO: params.fechaISO,
    });

    if (result.ok) promovidos += 1;
  }
  return promovidos;
}

/** Promueve UNA entrada puntual de lista de espera a reserva confirmada —
 * cobra créditos, marca la entrada como "Promovido" y avisa a la persona
 * (push + correo). Factorizada de promoverDeListaDeEspera para que la
 * reutilice también la aprobación manual que hace el gimnasio desde su
 * panel (ver aprobarListaEspera en app/gimnasio/panel/actions.ts) — ahí
 * siempre hay exactamente una entrada de por medio, no una fila. */
export async function promoverEntradaListaEspera(params: {
  entryId: string;
  correo: string;
  nombre: string;
  claseId: string;
  gimnasioId: string;
  gimnasioNombre: string;
  claseCredits: number;
  fechaISO: string;
}): Promise<BookingResult> {
  const result = await createReservation({
    userEmail: params.correo,
    userName: params.nombre,
    claseId: params.claseId,
    gimnasioId: params.gimnasioId,
    claseCredits: params.claseCredits,
    fechaISO: params.fechaISO,
  });

  if (result.ok) {
    await markWaitlistPromoted(params.entryId);
    const persona = await getUserCreditsByEmail(params.correo);
    await sendPushNotification({
      to: persona?.pushToken ?? null,
      title: "¡Se liberó un cupo! 🎉",
      body: "Te inscribimos automáticamente en la clase de tu lista de espera.",
      data: { type: "lista-espera-promovido", claseId: params.claseId },
    });
    await sendWaitlistPromotedEmail({
      correo: params.correo,
      userName: params.nombre,
      gimnasio: params.gimnasioNombre,
      fechaISO: params.fechaISO,
    });
  }

  return result;
}

/** Revisa TODAS las clases futuras con lista de espera y promueve a quien
 * corresponda si ya tienen cupo disponible — para cuando el cupo se libera
 * por fuera de la app (ej. el dueño sube "Cupos totales" a mano en
 * Airtable, que no dispara nada por sí solo; una cancelación desde la app sí
 * promueve sola, ver cancelReservation). Pensada para correr desde un cron,
 * no desde el camino de reservar. Cuesta como mucho un puñado de llamadas a
 * Airtable por corrida sin importar cuántas clases haya (una para todas las
 * clases con sus cupos, una para todos los gimnasios, una para toda la
 * lista de espera) — el costo real de por sí solo lo paga cada persona que
 * de verdad se termina promoviendo. */
export async function promoverListasDeEsperaConCupo(): Promise<{ promovidos: number }> {
  const [clases, { gyms }, esperandoTodos] = await Promise.all([
    getAllClasesDeTodosLosGimnasios(),
    getGyms(),
    getAllWaitingEntries(),
  ]);

  const gymNameById = new Map(gyms.map((g) => [g.id, g.name]));
  const esperandoPorClase = new Map<string, number>();
  for (const entry of esperandoTodos) {
    esperandoPorClase.set(entry.claseId, (esperandoPorClase.get(entry.claseId) ?? 0) + 1);
  }

  const ahora = Date.now();
  let promovidos = 0;
  for (const clase of clases) {
    if (clase.cuposDisponibles <= 0) continue;
    if (!clase.gimnasioId) continue;
    if (!clase.fecha || new Date(clase.fecha).getTime() <= ahora) continue;
    if (!esperandoPorClase.has(clase.id)) continue;
    // Una clase "Próximamente" (ver proximamente en classes.ts) reutiliza
    // esta misma lista de espera para el botón "¡Quiero ser parte!", pero
    // nunca debe promoverse sola solo porque tiene cupos — normalmente SÍ
    // tiene cupos libres (nadie puede reservarla todavía), así que sin
    // este freno este cron reservaba y cobraba créditos automáticamente
    // a cualquiera que se anotara, sin que el gimnasio hubiera abierto
    // reservas de verdad. Confirmado en producción: pasó con una cuenta
    // real antes de agregar este chequeo.
    if (clase.proximamente) continue;
    // Premium (créditos + plata): promover reservaría cobrando solo créditos.
    // Quien se anotó en "Avísame" tiene que pagar por su cuenta.
    if (clase.premium) continue;

    promovidos += await promoverDeListaDeEspera({
      claseId: clase.id,
      gimnasioId: clase.gimnasioId,
      gimnasioNombre: gymNameById.get(clase.gimnasioId) ?? "",
      claseCredits: precioEfectivo(clase),
      fechaISO: clase.fecha,
      cuposLibres: clase.cuposDisponibles,
    });
  }

  return { promovidos };
}

export type RatingResult = { ok: true } | { ok: false; error: string };

const RATING_WINDOW_HOURS = 24;

/** Califica una clase ya tomada (1–5 estrellas, comentario opcional) —
 * solo dentro de las 24h siguientes a que terminó la clase (fecha + la
 * duración de la clase). Es opcional, no bloquea nada más. */
export async function submitRating(params: {
  reservationId: string;
  userEmail: string;
  calificacion: number;
  comentario: string;
}): Promise<RatingResult> {
  if (!Number.isInteger(params.calificacion) || params.calificacion < 1 || params.calificacion > 5) {
    return { ok: false, error: "La calificación debe ser de 1 a 5 estrellas." };
  }

  const base = getAirtableBase();
  const record = await base("Reservas").find(params.reservationId);

  const correoReserva = ((record.get("Correo") as string) ?? "").trim().toLowerCase();
  if (!correoReserva || correoReserva !== params.userEmail.trim().toLowerCase()) {
    return { ok: false, error: "Esta reserva no te pertenece." };
  }

  const estado = ((record.get("Estado") as string) ?? "").trim();
  if (estado.startsWith("Cancelado")) {
    return { ok: false, error: "No puedes calificar una clase cancelada." };
  }

  const fecha = record.get("Fecha") as string | undefined;
  const claseId = (record.get("Clase") as string[] | undefined)?.[0];
  if (!fecha || !claseId) {
    return { ok: false, error: "Esta reserva no tiene información suficiente." };
  }

  const clase = await getClaseById(claseId);
  if (!clase) {
    return { ok: false, error: "No se encontró la clase de esta reserva." };
  }

  const finClase = new Date(fecha).getTime() + clase.duracionMinutos * 60_000;
  const now = Date.now();
  if (now < finClase) {
    return { ok: false, error: "Todavía no termina la clase." };
  }
  if (now > finClase + RATING_WINDOW_HOURS * 60 * 60 * 1000) {
    return { ok: false, error: "Ya pasaron las 24 horas para calificar esta clase." };
  }

  await base("Reservas").update(
    [
      {
        id: params.reservationId,
        fields: { "Calificación": params.calificacion, Comentario: params.comentario },
      },
    ],
    { typecast: true }
  );

  if (params.calificacion <= LOW_RATING_THRESHOLD) {
    try {
      const [gym, account] = await Promise.all([
        clase.gimnasioId ? getGymById(clase.gimnasioId) : Promise.resolve(null),
        getUserCreditsByEmail(params.userEmail),
      ]);
      const userName = ((record.get("Usuario") as string) ?? "Desconocido").trim();
      await sendLowRatingAlertEmail({
        ownerEmail: OWNER_EMAIL,
        gimnasio: gym?.name ?? "Gimnasio desconocido",
        clase: clase.name,
        userName,
        userEmail: params.userEmail,
        userTelefono: account?.telefono ?? null,
        calificacion: params.calificacion,
        comentario: params.comentario,
      });
    } catch {
      // no bloqueamos la calificación si falla el aviso interno
    }
  }

  return { ok: true };
}
