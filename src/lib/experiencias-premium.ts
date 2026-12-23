import { getAirtableBase, escapeFormulaValue } from "./airtable";
import { getClaseById, invalidateClasesCupos, type Clase } from "./classes";
import { getSubscriptionByEmail } from "./subscriptions";
import { getUserCreditsByEmail, deductCredits, addCredits } from "./users";
import { getGymBillingInfo } from "./gyms";
import { buildReference } from "./orders";
import { createPendingPago, findPagoByReferencia, claimPagoAprobado, updatePagoEstado, type Pago } from "./pagos";
import {
  buildIntegritySignature,
  wompiPublicKey,
  WOMPI_CHECKOUT_URL,
  fetchFreshAcceptanceTokens,
  createPaymentSource,
  chargeWithPaymentSource,
  crearTransaccionNequi,
} from "./wompi";
import { facturarCompra } from "./billing";
import { sendNewReservationEmail, sendOpsAlertEmail, sendExperienciaPremiumConfirmadaEmail } from "./email";

/**
 * Experiencias Premium: se pagan con créditos + plata (modelo "aerolínea").
 *
 * - Quien tiene plan UNIQUE paga el "Precio comunidad"; quien no, el "Precio
 *   público" (los dos se muestran siempre, para que se vea el beneficio).
 * - Con plan puede cubrir parte con créditos: cada uno vale
 *   VALOR_CREDITO_PREMIUM y hay un máximo por experiencia ("Max creditos
 *   premium" en Clases). El resto se paga en el Web Checkout de Wompi.
 * - La reserva se crea solo cuando Wompi aprueba el pago (webhook). Los
 *   créditos también se descuentan ahí — no se apartan antes, así un
 *   checkout abandonado no deja créditos congelados.
 * - Cancelar: hasta CANCELACION_PREMIUM_DIAS días antes se devuelven los
 *   créditos y se avisa para devolver la plata desde Wompi; después no se
 *   puede cancelar.
 *
 * Campos en Airtable — Clases: Premium (casilla), Precio comunidad, Precio
 * público, Max creditos premium. Reservas: Pago premium (referencia).
 */

export const VALOR_CREDITO_PREMIUM = 8_000;
export const CANCELACION_PREMIUM_DIAS = 5;

const OWNER_EMAIL = "gerencia@uniqueappcol.com";

export type CotizacionPremium = {
  precioPublico: number;
  precioComunidad: number;
  /** true si tiene plan UNIQUE (paga el precio comunidad y puede usar créditos). */
  esComunidad: boolean;
  /** Créditos que de verdad puede usar: el menor entre el máximo de la
   * experiencia y su saldo (0 si no tiene plan). */
  maxCreditos: number;
  valorCredito: number;
};

function hoyBogota(): string {
  return new Date().toLocaleDateString("en-CA", { timeZone: "America/Bogota" });
}

/** Mismo criterio del Challenge: suscripción "Activa", o tuvo un plan
 * (pagado o regalado) y sus créditos no se han vencido. La Prueba UNIQUE y
 * quien solo compró créditos sueltos pagan el precio público. */
async function tienePlan(correo: string): Promise<boolean> {
  const sub = await getSubscriptionByEmail(correo);
  if (!sub || sub.estado === "Prueba") return false;
  if (sub.estado === "Activa") return true;
  const cuenta = await getUserCreditsByEmail(correo);
  const vencimiento = cuenta?.vencimiento?.slice(0, 10);
  return Boolean(vencimiento && hoyBogota() <= vencimiento);
}

export function esPremiumValida(clase: Clase): clase is Clase & { precioComunidad: number; precioPublico: number } {
  return clase.premium && (clase.precioComunidad ?? 0) > 0 && (clase.precioPublico ?? 0) > 0;
}

/** Lo que ve la persona antes de pagar. Sin sesión (correo null): precio
 * público, sin créditos. */
export async function cotizarPremium(clase: Clase, correo: string | null): Promise<CotizacionPremium | null> {
  if (!esPremiumValida(clase)) return null;
  const esComunidad = correo ? await tienePlan(correo) : false;
  let maxCreditos = 0;
  if (esComunidad && correo) {
    const cuenta = await getUserCreditsByEmail(correo);
    // Nunca más de la mitad del precio en créditos, aunque en Airtable se
    // haya puesto un máximo más alto.
    const tope = Math.floor(clase.precioComunidad / 2 / VALOR_CREDITO_PREMIUM);
    maxCreditos = Math.max(0, Math.min(clase.maxCreditosPremium, tope, cuenta?.credits ?? 0));
  }
  return {
    precioPublico: clase.precioPublico,
    precioComunidad: clase.precioComunidad,
    esComunidad,
    maxCreditos,
    valorCredito: VALOR_CREDITO_PREMIUM,
  };
}

/** Plata a pagar según el precio que le toca y los créditos que usa. */
export function plataAPagar(cot: CotizacionPremium, creditos: number): number {
  const precio = cot.esComunidad ? cot.precioComunidad : cot.precioPublico;
  return precio - creditos * VALOR_CREDITO_PREMIUM;
}

export type InicioCheckout = { ok: true; url: string; referencia: string } | { ok: false; error: string; code?: string };

type PagoPreparado =
  | { ok: true; clase: Clase; creditos: number; plata: number; itemId: string }
  | { ok: false; error: string; code?: string };

/** Todas las validaciones antes de cobrar (sirve para el pago dentro de la
 * app y para el Web Checkout). No reserva ni descuenta nada. */
async function prepararPagoPremium(correo: string, claseId: string, creditosPedidos: number): Promise<PagoPreparado> {
  const clase = await getClaseById(claseId);
  if (!clase || !esPremiumValida(clase)) return { ok: false, error: "Esta experiencia no está disponible." };
  if (clase.proximamente) return { ok: false, error: "Todavía no abrimos cupos para esta experiencia." };
  if (!clase.fecha || new Date(clase.fecha).getTime() <= Date.now()) {
    return { ok: false, error: "Esta experiencia ya pasó." };
  }
  if (clase.cuposDisponibles <= 0) return { ok: false, error: "Ya no quedan cupos para esta experiencia.", code: "sin_cupos" };

  const cuenta = await getUserCreditsByEmail(correo);
  if (!cuenta?.cedula) {
    return { ok: false, error: "Completa tu perfil (cédula) antes de reservar.", code: "perfil_incompleto" };
  }
  if (await yaTieneCupo(correo, clase.id)) {
    return { ok: false, error: "Ya tienes un cupo en esta experiencia.", code: "ya_reservada" };
  }

  const cot = await cotizarPremium(clase, correo);
  if (!cot) return { ok: false, error: "Esta experiencia no está disponible." };
  const creditos = Math.floor(creditosPedidos);
  if (!Number.isFinite(creditos) || creditos < 0 || creditos > cot.maxCreditos) {
    return { ok: false, error: `Puedes usar entre 0 y ${cot.maxCreditos} créditos.` };
  }
  const plata = plataAPagar(cot, creditos);
  if (plata <= 0) return { ok: false, error: "No pudimos calcular el valor a pagar." };
  return { ok: true, clase, creditos, plata, itemId: `${clase.id}-c${creditos}` };
}

/** Arma el link al Web Checkout de Wompi (respaldo; la app y la web pagan
 * dentro de UNIQUE con cobrarExperienciaPremium). */
export async function iniciarCheckoutPremium(params: {
  correo: string;
  nombre: string;
  ownerRef: string;
  claseId: string;
  creditos: number;
  redirectUrl: string;
}): Promise<InicioCheckout> {
  const prep = await prepararPagoPremium(params.correo, params.claseId, params.creditos);
  if (!prep.ok) return prep;
  const referencia = buildReference("experiencia", prep.itemId, params.ownerRef);
  await createPendingPago({
    referencia,
    correo: params.correo,
    nombre: params.nombre,
    tipo: "experiencia",
    item: prep.itemId,
    creditos: prep.creditos,
    valor: prep.plata,
  });

  const amountInCents = prep.plata * 100;
  const query = new URLSearchParams({
    "public-key": wompiPublicKey(),
    currency: "COP",
    "amount-in-cents": String(amountInCents),
    reference: referencia,
    "signature:integrity": buildIntegritySignature(referencia, amountInCents, "COP"),
    "redirect-url": params.redirectUrl,
    "customer-data:email": params.correo,
    "customer-data:full-name": params.nombre,
  });
  return { ok: true, url: `${WOMPI_CHECKOUT_URL}?${query.toString()}`, referencia };
}

export type CobroPremium =
  | { ok: true; referencia: string }
  | { ok: false; error: string; code?: string; pending?: boolean; referencia?: string };

/** Pago dentro de la app/web (mismo formulario de tarjeta y Nequi de los
 * planes): cobra con Wompi por API. Si se aprueba de una, confirma la
 * reserva acá mismo; si queda pendiente (Nequi), la confirma el webhook y
 * el cliente consulta estadoPagoExperiencia con la referencia. */
export async function cobrarExperienciaPremium(params: {
  correo: string;
  nombre: string;
  ownerRef: string;
  claseId: string;
  creditos: number;
  cardToken?: string;
  telefonoNequi?: string;
}): Promise<CobroPremium> {
  const prep = await prepararPagoPremium(params.correo, params.claseId, params.creditos);
  if (!prep.ok) return prep;

  const telefono = params.telefonoNequi?.replace(/\D/g, "") ?? null;
  if (telefono !== null && telefono.length !== 10) {
    return { ok: false, error: "Escribe el número de celular de tu cuenta Nequi (10 dígitos)." };
  }
  if (telefono === null && !params.cardToken) return { ok: false, error: "Falta la tarjeta." };

  const referencia = buildReference("experiencia", prep.itemId, params.ownerRef);
  const pagoId = await createPendingPago({
    referencia,
    correo: params.correo,
    nombre: params.nombre,
    tipo: "experiencia",
    item: prep.itemId,
    creditos: prep.creditos,
    valor: prep.plata,
  });

  let tx: { id: string; status: string };
  try {
    const tokens = await fetchFreshAcceptanceTokens();
    if (telefono !== null) {
      tx = await crearTransaccionNequi({
        amountInCents: prep.plata * 100,
        customerEmail: params.correo,
        reference: referencia,
        telefono,
        acceptanceToken: tokens.acceptanceToken,
        personalAuthToken: tokens.personalAuthToken,
      });
    } else {
      const fuente = await createPaymentSource({
        cardToken: params.cardToken!,
        customerEmail: params.correo,
        acceptanceToken: tokens.acceptanceToken,
        personalAuthToken: tokens.personalAuthToken,
      });
      tx = await chargeWithPaymentSource({
        amountInCents: prep.plata * 100,
        customerEmail: params.correo,
        paymentSourceId: fuente.id,
        reference: referencia,
      });
    }
  } catch (err) {
    await updatePagoEstado(pagoId, "Rechazado", "");
    return { ok: false, error: err instanceof Error ? err.message : "No pudimos procesar el pago." };
  }

  if (tx.status === "PENDING") {
    await updatePagoEstado(pagoId, "Pendiente", tx.id);
    return { ok: false, pending: true, referencia, error: "Tu pago se está procesando." };
  }
  if (tx.status !== "APPROVED") {
    await updatePagoEstado(pagoId, "Rechazado", tx.id);
    return { ok: false, error: "El pago no se aprobó. No se cobró nada ni se usaron tus créditos." };
  }
  if (await claimPagoAprobado(referencia, tx.id)) {
    const pago = await findPagoByReferencia(referencia);
    if (pago) await confirmarReservaPremium(pago);
  }
  return { ok: true, referencia };
}

/** Reserva activa ("Reservado") de esta persona en esta experiencia. Se
 * consulta acá y no con getActiveReservationClaseIds para no importar
 * reservations.ts (que importa este archivo para cancelar). */
async function yaTieneCupo(correo: string, claseId: string): Promise<boolean> {
  const base = getAirtableBase();
  const rs = await base("Reservas")
    .select({ filterByFormula: `AND(LOWER({Correo}) = LOWER("${escapeFormulaValue(correo)}"), {Estado} = "Reservado")` })
    .all();
  return rs.some((r) => (r.get("Clase") as string[] | undefined)?.[0] === claseId);
}

function parseItem(item: string): { claseId: string; creditos: number } | null {
  const m = /^(rec[A-Za-z0-9]+)-c(\d+)$/.exec(item);
  return m ? { claseId: m[1], creditos: Number(m[2]) } : null;
}

function statusToEstado(status: string): "Aprobado" | "Rechazado" | "Pendiente" {
  if (status === "APPROVED") return "Aprobado";
  if (status === "DECLINED" || status === "VOIDED" || status === "ERROR") return "Rechazado";
  return "Pendiente";
}

/** Lo llama el webhook de Wompi para referencias "mv.experiencia.*". */
export async function procesarPagoExperiencia(tx: {
  id: string;
  status: string;
  reference: string;
  amount_in_cents: number;
}): Promise<void> {
  const pago = await findPagoByReferencia(tx.reference);
  if (!pago || pago.tipo !== "experiencia") return;
  if ((pago.valor ?? -1) * 100 !== tx.amount_in_cents) return; // monto distinto: no se confía

  const estado = statusToEstado(tx.status);
  if (estado !== "Aprobado") {
    if (pago.estado !== "Aprobado") {
      await updatePagoEstado(pago.id, estado, tx.id);
    } else if (tx.status === "VOIDED") {
      await sendOpsAlertEmail({
        ownerEmail: OWNER_EMAIL,
        asunto: "Pago de experiencia Premium anulado",
        detalle: `Wompi anuló un pago de experiencia que ya estaba aprobado.\n\nCorreo: ${pago.correo}\nReferencia: ${pago.referencia}\nValor: $${pago.valor}\nCréditos usados: ${pago.creditos}\n\nRevisa la reserva a mano (cancelarla y devolver créditos si corresponde).`,
      });
    }
    return;
  }

  if (!(await claimPagoAprobado(pago.referencia, tx.id))) return;
  await confirmarReservaPremium(pago);
}

/** Crea la reserva, descuenta los créditos, factura la plata y avisa. */
async function confirmarReservaPremium(pago: Pago): Promise<void> {
  const parsed = parseItem(pago.item);
  const clase = parsed ? await getClaseById(parsed.claseId) : null;
  const cuenta = await getUserCreditsByEmail(pago.correo);
  if (!parsed || !clase || !clase.fecha || !clase.gimnasioId || !cuenta) {
    await sendOpsAlertEmail({
      ownerEmail: OWNER_EMAIL,
      asunto: "Pago de experiencia aprobado SIN reserva",
      detalle: `Se aprobó el pago pero no se pudo crear la reserva (no se encontró la experiencia o la cuenta).\n\nCorreo: ${pago.correo}\nItem: ${pago.item}\nReferencia: ${pago.referencia}\nValor: $${pago.valor}\n\nHay que crear la reserva a mano.`,
    });
    return;
  }

  const nombre = [cuenta.nombre, cuenta.apellido].filter(Boolean).join(" ").trim() || pago.nombre || pago.correo;
  const base = getAirtableBase();
  const created = await base("Reservas").create(
    [
      {
        fields: {
          Usuario: nombre,
          Clase: [clase.id],
          Gimnasios: [clase.gimnasioId],
          Fecha: clase.fecha,
          Estado: "Reservado",
          Cedula: cuenta.cedula ?? "",
          Correo: pago.correo,
          "Pago premium": pago.referencia,
        },
      },
    ],
    { typecast: true }
  );

  let restantes = cuenta.credits;
  if (parsed.creditos > 0) {
    if (cuenta.credits < parsed.creditos) {
      await sendOpsAlertEmail({
        ownerEmail: OWNER_EMAIL,
        asunto: "Experiencia Premium: no alcanzaban los créditos",
        detalle: `${pago.correo} pagó la experiencia "${clase.name}" eligiendo ${parsed.creditos} créditos, pero al aprobarse el pago solo tenía ${cuenta.credits}. Se le descontó lo que tenía; falta cobrarle la diferencia (${parsed.creditos - cuenta.credits} créditos = $${((parsed.creditos - cuenta.credits) * VALOR_CREDITO_PREMIUM).toLocaleString("es-CO")}).`,
      });
    }
    restantes = await deductCredits(cuenta.recordId, parsed.creditos);
  }
  invalidateClasesCupos();

  if (clase.cuposDisponibles <= 0) {
    await sendOpsAlertEmail({
      ownerEmail: OWNER_EMAIL,
      asunto: "Experiencia Premium: se pasó del cupo",
      detalle: `Se aprobó un pago para "${clase.name}" cuando ya no quedaban cupos (dos personas pagaron casi al tiempo). La reserva quedó creada (${created[0].id}). Revisa si puedes sumar un cupo o devolverle el pago.`,
    });
  }

  const gym = await getGymBillingInfo(clase.gimnasioId).catch(() => null);
  await sendNewReservationEmail({
    ownerEmail: OWNER_EMAIL,
    userName: nombre,
    userEmail: pago.correo,
    gimnasio: `${gym?.name ?? "Experiencias"} — ${clase.name} (Premium: ${parsed.creditos} créditos + $${(pago.valor ?? 0).toLocaleString("es-CO")})`,
    fechaISO: clase.fecha,
    creditos: parsed.creditos,
    creditosRestantes: restantes,
  }).catch(() => {});
  await sendExperienciaPremiumConfirmadaEmail({
    userEmail: pago.correo,
    nombre: cuenta.nombre ?? nombre,
    experiencia: clase.name,
    fechaISO: clase.fecha,
    creditos: parsed.creditos,
    plata: pago.valor ?? 0,
  }).catch(() => {});
  await facturarCompra({
    correo: pago.correo,
    sku: "experiencia-premium",
    concepto: `Experiencia UNIQUE — ${clase.name}`,
    totalConIva: pago.valor ?? 0,
    pagoId: pago.id,
  });
}

/** Estado de un pago para la pantalla de resultado (web y app). */
export async function estadoPagoExperiencia(
  referencia: string,
  correo: string
): Promise<"Aprobado" | "Rechazado" | "Pendiente" | null> {
  const pago = await findPagoByReferencia(referencia);
  if (!pago || pago.tipo !== "experiencia" || pago.correo.toLowerCase() !== correo.toLowerCase()) return null;
  return pago.estado;
}

export type CancelPremium = { ok: true; refunded: true } | { ok: false; error: string };

/** Cancelación de una reserva Premium (la llama cancelReservation cuando la
 * reserva tiene "Pago premium"). Hasta CANCELACION_PREMIUM_DIAS antes:
 * devuelve créditos y avisa para devolver la plata desde Wompi. */
export async function cancelarReservaPremium(params: {
  reservationId: string;
  referencia: string;
  fechaISO: string;
  userEmail: string;
}): Promise<CancelPremium> {
  const diasFaltan = (new Date(params.fechaISO).getTime() - Date.now()) / (1000 * 60 * 60 * 24);
  if (diasFaltan < CANCELACION_PREMIUM_DIAS) {
    return {
      ok: false,
      error: `Las experiencias Premium se pueden cancelar hasta ${CANCELACION_PREMIUM_DIAS} días antes. Si no puedes ir, escríbenos y te ayudamos a pasarle el cupo a otra persona.`,
    };
  }
  const pago = await findPagoByReferencia(params.referencia);
  const base = getAirtableBase();
  await base("Reservas").update([{ id: params.reservationId, fields: { Estado: "Cancelado on time" } }], { typecast: true });
  const cuenta = await getUserCreditsByEmail(params.userEmail);
  if (cuenta && pago && pago.creditos > 0) await addCredits(cuenta.recordId, pago.creditos);
  invalidateClasesCupos();
  await sendOpsAlertEmail({
    ownerEmail: OWNER_EMAIL,
    asunto: "Cancelación de experiencia Premium — devolver la plata",
    detalle: `${params.userEmail} canceló a tiempo su experiencia Premium.\n\nYa se le devolvieron ${pago?.creditos ?? 0} créditos.\nFalta devolverle $${(pago?.valor ?? 0).toLocaleString("es-CO")} desde el dashboard de Wompi (referencia ${params.referencia}) y anular la factura si ya se emitió.`,
  }).catch(() => {});
  return { ok: true, refunded: true };
}
