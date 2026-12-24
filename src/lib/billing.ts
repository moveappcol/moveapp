import { chargeWithPaymentSource, crearTransaccionNequi, fetchFreshAcceptanceTokens } from "./wompi";
import { motivoParaNoCobrar } from "./antifraude";
import { findCatalogItem, buildReference, buildSueltoItemId } from "./orders";
import {
  createPendingPago,
  updatePagoEstado,
  updatePagoFactura,
  claimPagoAprobado,
  reserveNextFacturaNumero,
  reserveNextNotaCreditoNumero,
  type Pago,
} from "./pagos";
import { addCreditsByEmail, deductCreditsByEmail, getUserCreditsByEmail } from "./users";
import { createElectronicInvoice, createCreditNote, extractInvoiceUuidFromPdfUrl } from "./dataico";
import { isTipoDocumento } from "./documento";
import { sendOpsAlertEmail, sendInvoiceEmail, sendGiftPurchaseEmail, sendGiftFisicaCompraEmail } from "./email";
import { procesarReferido } from "./referidos";
import {
  crearRegalo,
  prepararRegalo,
  fechaLargaRegalo,
  type Regalo,
  type DatosTarjetaRegalo,
} from "./regalos";
import { crearPrueba, type Prueba } from "./pruebas";
import { creditosQuedanDePrueba } from "./creditos-prueba";
import { acreditarRenovacion } from "./renovacion-creditos";
import { upsertSubscription, trackPruebaSubscription } from "./subscriptions";
import { TRIAL_PLAN, CREDIT_PLANS, creditosCompraPlan, formatCOP } from "./credits-pricing";

const STARTER_PLAN_ID = "plan-starter";

const OWNER_EMAIL = "gerencia@uniqueappcol.com";

/** Cuántos números seguidos se prueban si Dataico dice que ya están usados
 * antes de rendirse y avisar para facturar manual. */
const MAX_INTENTOS_NUMERO_FACTURA = 10;

/** Genera la factura electrónica por una compra ya cobrada y acreditada.
 * Nunca deja que un fallo acá se propague — el pago y el abono de
 * créditos ya pasaron; si Dataico falla, se avisa por correo para
 * facturar manual en vez de romper la respuesta al comprador. */
export async function facturarCompra(params: {
  correo: string;
  /** Id del catálogo (ej. "topup-5", "plan-starter") — Dataico lo exige
   * como "sku" de cada ítem de la factura. */
  sku: string;
  concepto: string;
  totalConIva: number;
  /** Record de "Pagos" a actualizar con el link al PDF y el CUFE cuando la
   * factura se genera bien, y donde se reserva el número de factura —
   * siempre debería venir; si no, no hay dónde reservar el número y no se
   * puede facturar. */
  pagoId?: string;
}): Promise<void> {
  try {
    if (!params.pagoId) {
      await sendOpsAlertEmail({
        ownerEmail: OWNER_EMAIL,
        asunto: "No se pudo generar la factura electrónica",
        detalle: `Compra: ${params.concepto}\nCorreo: ${params.correo}\nValor: ${params.totalConIva}\n\nFalta el pagoId — no hay dónde reservar el número de factura.\n\nHay que facturar esta compra manual mientras se revisa.`,
      });
      return;
    }
    const pagoId = params.pagoId;
    const account = await getUserCreditsByEmail(params.correo);
    const emitir = async () =>
      createElectronicInvoice({
        numero: await reserveNextFacturaNumero(pagoId),
        sku: params.sku,
        concepto: params.concepto,
        totalConIva: params.totalConIva,
        correo: params.correo,
        nombre: account?.nombre ?? "",
        apellido: account?.apellido ?? "",
        tipoDocumento:
          account?.tipoDocumento && isTipoDocumento(account.tipoDocumento) ? account.tipoDocumento : null,
        cedula: account?.cedula ?? "",
        telefono: account?.telefono ?? null,
      });
    // Si el número ya estaba usado en Dataico (ej. una factura hecha a mano
    // en el panel), se reserva el siguiente y se reintenta — reservar de
    // nuevo da max+1, y el número ocupado ya quedó en este mismo pago.
    let result = await emitir();
    for (let intento = 1; !result.ok && result.numeroOcupado && intento < MAX_INTENTOS_NUMERO_FACTURA; intento++) {
      result = await emitir();
    }
    if (result.ok) {
      await updatePagoFactura(pagoId, { pdfUrl: result.pdfUrl, cufe: result.cufe });
      try {
        await sendInvoiceEmail({
          correo: params.correo,
          concepto: params.concepto,
          totalConIva: params.totalConIva,
          pdfUrl: result.pdfUrl,
        });
      } catch (err) {
        // La factura ya quedó generada y guardada — que falle el aviso por
        // correo no debe bloquear nada más, solo se deja constancia.
        await sendOpsAlertEmail({
          ownerEmail: OWNER_EMAIL,
          asunto: "No se pudo enviar el correo de la factura",
          detalle: `Compra: ${params.concepto}\nCorreo: ${params.correo}\nFactura: ${result.pdfUrl}\n\nError: ${err instanceof Error ? err.message : String(err)}\n\nLa factura sí se generó bien, solo falló el aviso por correo.`,
        }).catch(() => {});
      }
    } else {
      await sendOpsAlertEmail({
        ownerEmail: OWNER_EMAIL,
        asunto: "No se pudo generar la factura electrónica",
        detalle: `Compra: ${params.concepto}\nCorreo: ${params.correo}\nValor: ${params.totalConIva}\n\nError de Dataico: ${result.error}\n\nHay que facturar esta compra manual mientras se revisa.`,
      });
    }
  } catch (err) {
    await sendOpsAlertEmail({
      ownerEmail: OWNER_EMAIL,
      asunto: "No se pudo generar la factura electrónica",
      detalle: `Compra: ${params.concepto}\nCorreo: ${params.correo}\nValor: ${params.totalConIva}\n\nExcepción: ${err instanceof Error ? err.message : String(err)}\n\nHay que facturar esta compra manual mientras se revisa.`,
    }).catch(() => {});
  }
}

/** Anula ante la DIAN la factura de un pago que ya se había facturado y
 * luego se revirtió (ej. anulación manual desde el dashboard de Wompi) —
 * anular el pago ahí NO anula la factura electrónica, hace falta emitir una
 * nota crédito aparte. No hace nada si el pago nunca llegó a tener factura
 * (compra que nunca se facturó, o falló), ni si ya tiene una nota crédito
 * emitida (idempotencia — evita duplicarla si el webhook de Wompi llega más
 * de una vez). Nunca deja que un fallo acá se propague — si Dataico falla,
 * se avisa por correo para anularla manual. */
export async function anularFacturaPorReversion(pago: Pago): Promise<void> {
  if (!pago.facturaPdfUrl || pago.notaCredito) return;
  try {
    const invoiceUuid = extractInvoiceUuidFromPdfUrl(pago.facturaPdfUrl);
    if (!invoiceUuid) {
      await sendOpsAlertEmail({
        ownerEmail: OWNER_EMAIL,
        asunto: "No se pudo anular la factura electrónica",
        detalle: `Correo: ${pago.correo}\nItem: ${pago.item}\nReferencia: ${pago.referencia}\n\nEl pago tenía factura generada pero no se pudo leer el UUID de su link (${pago.facturaPdfUrl}).\n\nHay que anularla manual con una nota crédito en Dataico.`,
      });
      return;
    }
    const numero = await reserveNextNotaCreditoNumero(pago.id);
    const result = await createCreditNote({ invoiceUuid, numero });
    if (!result.ok) {
      await sendOpsAlertEmail({
        ownerEmail: OWNER_EMAIL,
        asunto: "No se pudo anular la factura electrónica",
        detalle: `Correo: ${pago.correo}\nItem: ${pago.item}\nReferencia: ${pago.referencia}\nFactura: ${pago.facturaPdfUrl}\n\nError de Dataico al emitir la nota crédito: ${result.error}\n\nHay que anularla manual mientras se resuelve.`,
      });
      return;
    }
    await sendOpsAlertEmail({
      ownerEmail: OWNER_EMAIL,
      asunto: "Factura electrónica anulada (nota crédito emitida)",
      detalle: `Correo: ${pago.correo}\nItem: ${pago.item}\nReferencia: ${pago.referencia}\n\nSe emitió la nota crédito que anula la factura ante la DIAN.\nCUFE nota crédito: ${result.cufe}\nPDF: ${result.pdfUrl}`,
    });
  } catch (err) {
    await sendOpsAlertEmail({
      ownerEmail: OWNER_EMAIL,
      asunto: "No se pudo anular la factura electrónica",
      detalle: `Correo: ${pago.correo}\nItem: ${pago.item}\nReferencia: ${pago.referencia}\nFactura: ${pago.facturaPdfUrl}\n\nExcepción: ${err instanceof Error ? err.message : String(err)}\n\nHay que anularla manual mientras se revisa.`,
    }).catch(() => {});
  }
}

export type ChargeResult =
  | {
      ok: true;
      transactionId: string;
      credits: number;
      /** false si el webhook de Wompi ya había aprobado y acreditado este
       * mismo pago un instante antes que esta respuesta síncrona — el
       * llamador NO debe activar/renovar la suscripción de nuevo en ese
       * caso, el webhook ya lo hizo. */
      credited: boolean;
    }
  | { ok: false; error: string; pending?: boolean; reference?: string };

/** Cobra un plan contra una fuente de pago guardada y, si Wompi aprueba,
 * acredita los créditos. Usado tanto por el primer cobro (al suscribirse)
 * como por la renovación mensual del cron — misma lógica, mismo registro
 * de auditoría en "Pagos". */
export async function chargeSubscriptionPlan(params: {
  correo: string;
  planId: string;
  paymentSourceId: number;
  ownerRef: string;
  /** Fracción entre 0 y 1 (0.2 = 20% de descuento) — ya validada por el
   * llamador contra un cupón real, nunca confiar en un valor del cliente. */
  descuento?: number;
  /** Fecha (YYYY-MM-DD) desde la que empieza a correr el plan — solo para
   * promos de prepago (ver Cupon.inicioDiferido). Si no se pasa, el plan
   * empieza a correr desde hoy, como siempre. */
  fechaInicio?: string;
  /** Cookies "_fbp"/"_fbc" del pixel de Meta (ver getMetaRequestContext) —
   * solo vienen en el primer cobro (desde el navegador de la persona); la
   * renovación mensual del cron no tiene de dónde sacarlas. */
  fbp?: string | null;
  fbc?: string | null;
  /** Código de referido escrito en el checkout, si había (ver referidos.ts)
   * — nunca confiar en que sea válido, se revisa todo de nuevo en
   * procesarReferido antes de dar ningún crédito. */
  codigoReferido?: string | null;
  /** true solo en la compra de un plan nuevo (web y app) — nunca en la
   * renovación del cron. Durante Black Friday suma los créditos extra
   * (ver creditosCompraPlan); fuera de esas fechas no cambia nada. */
  compraNueva?: boolean;
  /** Créditos de regalo de un cupón "Créditos con plan" (ver
   * cuponParaCompraDePlan) — se suman solo a este cobro, nunca a las
   * renovaciones. */
  creditosExtra?: number;
  /** Solo en la renovación mensual del cron: los créditos del plan no se
   * acumulan, el saldo se reinicia (ver acreditarRenovacion). Lleva el
   * ProximoCobro que se está cobrando, para saber cuándo empezó el ciclo. */
  renovacion?: { proximoCobro: string | null };
  /** Preventa de enero (ver preventa-enero.ts): día futuro en que empieza el
   * plan. Se cobra hoy pero los créditos NO se suman: quien llama los deja
   * pendientes en la suscripción (upsertSubscription con
   * creditosPendientes) y llegan ese día. */
  inicioProgramado?: string;
}): Promise<ChargeResult> {
  const item = findCatalogItem("plan", params.planId);
  if (!item) return { ok: false, error: "Plan desconocido." };
  if (params.compraNueva) {
    const motivo = await motivoParaNoCobrar(params.correo);
    if (motivo) return { ok: false, error: motivo };
  }

  const precio = params.descuento ? Math.round(item.price * (1 - params.descuento)) : item.price;
  const plan = CREDIT_PLANS.find((p) => p.id === params.planId);
  const creditos =
    (params.compraNueva && plan ? creditosCompraPlan(plan) : item.credits) +
    (params.compraNueva && params.creditosExtra ? params.creditosExtra : 0);

  const reference = buildReference("plan", params.planId, params.ownerRef);
  const pagoId = await createPendingPago({
    referencia: reference,
    correo: params.correo,
    tipo: "plan",
    item: params.planId,
    creditos,
    fbp: params.fbp,
    fbc: params.fbc,
    valor: precio,
    paymentSourceId: params.paymentSourceId,
    codigoReferido: params.codigoReferido,
    inicioPlan: params.inicioProgramado,
  });

  let tx;
  try {
    tx = await chargeWithPaymentSource({
      amountInCents: precio * 100,
      customerEmail: params.correo,
      paymentSourceId: params.paymentSourceId,
      reference,
    });
  } catch (err) {
    await updatePagoEstado(pagoId, "Rechazado", "");
    return { ok: false, error: err instanceof Error ? err.message : "No pudimos cobrar la tarjeta." };
  }

  if (tx.status === "PENDING") {
    // Sigue en proceso del lado de Wompi. Dejamos el Pago en "Pendiente"
    // (con el TransaccionId real) y el webhook lo confirma más tarde.
    await updatePagoEstado(pagoId, "Pendiente", tx.id);
    return { ok: false, pending: true, reference, error: "Tu pago está siendo procesado. Te avisaremos apenas se confirme." };
  }

  if (tx.status !== "APPROVED") {
    await updatePagoEstado(pagoId, "Rechazado", tx.id);
    return { ok: false, error: `Pago ${tx.status.toLowerCase()}.` };
  }

  // El webhook de Wompi puede llegar y aprobar este mismo pago un instante
  // antes que este punto — claimPagoAprobado decide quién de los dos queda
  // a cargo de acreditar, para no hacerlo dos veces.
  const credited = await claimPagoAprobado(reference, tx.id);
  if (credited) {
    if (params.renovacion) {
      await acreditarRenovacion({
        correo: params.correo,
        creditosPlan: creditos,
        proximoCobro: params.renovacion.proximoCobro,
      });
    } else if (!params.inicioProgramado) {
      await addCreditsByEmail(params.correo, creditos, true, params.fechaInicio);
    }
    await facturarCompra({
      correo: params.correo,
      sku: item.id,
      concepto: `Suscripción UNIQUE — Plan ${item.name ?? item.label}`,
      totalConIva: precio,
      pagoId,
    });
    if (params.codigoReferido) {
      await procesarReferido({ correoReferido: params.correo, codigo: params.codigoReferido, pagoId });
    }
  }
  return { ok: true, transactionId: tx.id, credits: creditos, credited };
}

/** Compra de créditos sueltos (ver precioCreditosSueltos en
 * credits-pricing.ts): no requiere plan activo y SÍ extiende el
 * vencimiento 1 mes desde hoy (como un plan o un regalo) — es la entrada
 * para quien no tiene cuenta con créditos todavía y solo quiere probar una
 * clase o experiencia puntual. Reemplazó a los paquetes fijos de
 * "créditos adicionales" (topups), que exigían un plan activo para
 * comprarse. */
export async function chargeCreditosSueltos(params: {
  correo: string;
  cantidad: number;
  paymentSourceId: number;
  ownerRef: string;
  fbp?: string | null;
  fbc?: string | null;
}): Promise<ChargeResult> {
  const itemId = buildSueltoItemId(params.cantidad);
  const item = findCatalogItem("suelto", itemId);
  if (!item) return { ok: false, error: "Cantidad de créditos inválida." };
  const motivo = await motivoParaNoCobrar(params.correo);
  if (motivo) return { ok: false, error: motivo };

  const reference = buildReference("suelto", itemId, params.ownerRef);
  const pagoId = await createPendingPago({
    referencia: reference,
    correo: params.correo,
    tipo: "suelto",
    item: itemId,
    creditos: item.credits,
    fbp: params.fbp,
    fbc: params.fbc,
    valor: item.price,
  });

  let tx;
  try {
    tx = await chargeWithPaymentSource({
      amountInCents: item.price * 100,
      customerEmail: params.correo,
      paymentSourceId: params.paymentSourceId,
      reference,
    });
  } catch (err) {
    await updatePagoEstado(pagoId, "Rechazado", "");
    return { ok: false, error: err instanceof Error ? err.message : "No pudimos cobrar la tarjeta." };
  }

  return cerrarCompraSuelto({ tx, pagoId, reference, item, correo: params.correo });
}

/** Créditos sueltos pagados con Nequi como pago ÚNICO (sin vincular la
 * cuenta — ver crearTransaccionNequi). La persona aprueba en su app de
 * Nequi, así que casi siempre queda Pendiente y la acreditación la hace el
 * webhook; el cliente consulta el estado con la referencia. */
export async function cobrarCreditosSueltosConNequi(params: {
  correo: string;
  cantidad: number;
  telefono: string;
  ownerRef: string;
  fbp?: string | null;
  fbc?: string | null;
}): Promise<ChargeResult> {
  const telefono = params.telefono.replace(/\D/g, "");
  if (telefono.length !== 10) return { ok: false, error: "Escribe el número de celular de tu cuenta Nequi (10 dígitos)." };
  const motivo = await motivoParaNoCobrar(params.correo);
  if (motivo) return { ok: false, error: motivo };

  const itemId = buildSueltoItemId(params.cantidad);
  const item = findCatalogItem("suelto", itemId);
  if (!item) return { ok: false, error: "Cantidad de créditos inválida." };

  const reference = buildReference("suelto", itemId, params.ownerRef);
  const pagoId = await createPendingPago({
    referencia: reference,
    correo: params.correo,
    tipo: "suelto",
    item: itemId,
    creditos: item.credits,
    fbp: params.fbp,
    fbc: params.fbc,
    valor: item.price,
  });

  let tx;
  try {
    const tokens = await fetchFreshAcceptanceTokens();
    tx = await crearTransaccionNequi({
      amountInCents: item.price * 100,
      customerEmail: params.correo,
      reference,
      telefono,
      acceptanceToken: tokens.acceptanceToken,
      personalAuthToken: tokens.personalAuthToken,
    });
  } catch (err) {
    await updatePagoEstado(pagoId, "Rechazado", "");
    return { ok: false, error: err instanceof Error ? err.message : "No pudimos enviar el pago a tu Nequi." };
  }

  return cerrarCompraSuelto({ tx, pagoId, reference, item, correo: params.correo });
}

async function cerrarCompraSuelto(params: {
  tx: { id: string; status: string };
  pagoId: string;
  reference: string;
  item: { id: string; label: string; credits: number; price: number };
  correo: string;
}): Promise<ChargeResult> {
  const { tx, pagoId, reference, item, correo } = params;
  if (tx.status === "PENDING") {
    await updatePagoEstado(pagoId, "Pendiente", tx.id);
    return { ok: false, pending: true, reference, error: "Tu pago está siendo procesado. Te avisaremos apenas se confirme." };
  }

  if (tx.status !== "APPROVED") {
    await updatePagoEstado(pagoId, "Rechazado", tx.id);
    return { ok: false, error: `Pago ${tx.status.toLowerCase()}.` };
  }

  const credited = await claimPagoAprobado(reference, tx.id);
  if (credited) {
    await addCreditsByEmail(correo, item.credits, true);
    await facturarCompra({
      correo,
      sku: item.id,
      concepto: `Créditos sueltos UNIQUE — ${item.label}`,
      totalConIva: item.price,
      pagoId,
    });
  }
  return { ok: true, transactionId: tx.id, credits: item.credits, credited };
}

export type TrialChargeResult =
  | { ok: true; transactionId: string; credits: number; fechaFin: string; credited: boolean }
  | { ok: false; error: string; pending?: boolean; reference?: string };

/** Cobra la Prueba UNIQUE de 1 semana (ver TRIAL_PLAN en
 * credits-pricing.ts) — mismo patrón de tarjeta tokenizada que
 * chargeSubscriptionPlan, pero sin extender Vencimiento (la vigencia de 7
 * días vive en la tabla "Pruebas", no en ese campo compartido) y creando
 * ahí mismo el registro que controla la conversión automática y el
 * reintento de cobro. */
export async function chargeTrial(params: {
  correo: string;
  telefono: string | null;
  paymentSourceId: number;
  ownerRef: string;
  tarjetaHash?: string | null;
  codigoReferido?: string | null;
  aceptacionTexto: string;
  aceptacionIp: string | null;
  aceptacionUserAgent: string | null;
  fbp?: string | null;
  fbc?: string | null;
}): Promise<TrialChargeResult> {
  const item = findCatalogItem("prueba", TRIAL_PLAN.id);
  if (!item) return { ok: false, error: "Prueba desconocida." };
  const motivo = await motivoParaNoCobrar(params.correo);
  if (motivo) return { ok: false, error: motivo };

  const reference = buildReference("prueba", item.id, params.ownerRef);
  const pagoId = await createPendingPago({
    referencia: reference,
    correo: params.correo,
    tipo: "prueba",
    item: item.id,
    creditos: item.credits,
    fbp: params.fbp,
    fbc: params.fbc,
    valor: item.price,
    paymentSourceId: params.paymentSourceId,
    // Se guarda también acá (no solo en "Pruebas") para que el webhook de
    // Wompi pueda reconstruir el código de referido si este cobro queda
    // "Pendiente" y se resuelve async — ver esa rama en api/wompi/webhook.
    codigoReferido: params.codigoReferido,
  });

  let tx;
  try {
    tx = await chargeWithPaymentSource({
      amountInCents: item.price * 100,
      customerEmail: params.correo,
      paymentSourceId: params.paymentSourceId,
      reference,
    });
  } catch (err) {
    await updatePagoEstado(pagoId, "Rechazado", "");
    return { ok: false, error: err instanceof Error ? err.message : "No pudimos cobrar la tarjeta." };
  }

  if (tx.status === "PENDING") {
    await updatePagoEstado(pagoId, "Pendiente", tx.id);
    return {
      ok: false,
      pending: true,
      reference,
      error: "Tu pago está siendo procesado. Te avisaremos apenas se confirme.",
    };
  }

  if (tx.status !== "APPROVED") {
    await updatePagoEstado(pagoId, "Rechazado", tx.id);
    return { ok: false, error: `Pago ${tx.status.toLowerCase()}.` };
  }

  const credited = await claimPagoAprobado(reference, tx.id);
  let fechaFin = "";
  if (credited) {
    await addCreditsByEmail(params.correo, item.credits, false);
    const prueba = await crearPrueba({
      correo: params.correo,
      telefono: params.telefono,
      tarjetaHash: params.tarjetaHash ?? null,
      codigoReferido: params.codigoReferido ?? null,
      pagoId,
      paymentSourceId: params.paymentSourceId,
      creditos: item.credits,
      aceptacionTexto: params.aceptacionTexto,
      aceptacionIp: params.aceptacionIp,
      aceptacionUserAgent: params.aceptacionUserAgent,
    });
    fechaFin = prueba.fechaFin;
    await trackPruebaSubscription({
      correo: params.correo,
      paymentSourceId: params.paymentSourceId,
      fechaFin: prueba.fechaFin,
    });
    await facturarCompra({
      correo: params.correo,
      sku: item.id,
      concepto: `Prueba UNIQUE 1 semana — ${item.label}`,
      totalConIva: item.price,
      pagoId,
    });
  }
  return { ok: true, transactionId: tx.id, credits: item.credits, fechaFin, credited };
}

/** Cobra el plan Starter al terminar una prueba no cancelada — llamado solo
 * desde el cron de conversión (ver api/cron/convertir-pruebas). Antes de
 * acreditar los 32 créditos del Starter, vence lo que haya sobrado de los
 * 16 de la prueba (nunca pasan al plan nuevo, como se prometió en el
 * checkout) — mismo deductCreditsByEmail que usa
 * expirarCreditosDePruebasVencidas para una prueba cancelada, y que tampoco
 * toca los sueltos que haya comprado aparte (ver creditosQuedanDePrueba). */
export async function convertirPruebaAStarter(prueba: Prueba): Promise<ChargeResult> {
  const item = findCatalogItem("plan", STARTER_PLAN_ID);
  if (!item) return { ok: false, error: "Plan Starter desconocido." };

  const reference = buildReference("plan", item.id, prueba.id);
  const pagoId = await createPendingPago({
    referencia: reference,
    correo: prueba.correo,
    tipo: "plan",
    item: item.id,
    creditos: item.credits,
    valor: item.price,
    paymentSourceId: prueba.paymentSourceId,
  });

  let tx;
  try {
    tx = await chargeWithPaymentSource({
      amountInCents: item.price * 100,
      customerEmail: prueba.correo,
      paymentSourceId: prueba.paymentSourceId,
      reference,
    });
  } catch (err) {
    await updatePagoEstado(pagoId, "Rechazado", "");
    return { ok: false, error: err instanceof Error ? err.message : "No pudimos cobrar la tarjeta." };
  }

  if (tx.status === "PENDING") {
    await updatePagoEstado(pagoId, "Pendiente", tx.id);
    return {
      ok: false,
      pending: true,
      reference,
      error: "Tu pago está siendo procesado. Te avisaremos apenas se confirme.",
    };
  }

  if (tx.status !== "APPROVED") {
    await updatePagoEstado(pagoId, "Rechazado", tx.id);
    return { ok: false, error: `Pago ${tx.status.toLowerCase()}.` };
  }

  const credited = await claimPagoAprobado(reference, tx.id);
  if (credited) {
    await deductCreditsByEmail(prueba.correo, await creditosQuedanDePrueba(prueba));
    await addCreditsByEmail(prueba.correo, item.credits, true);
    await upsertSubscription({
      correo: prueba.correo,
      plan: item.id,
      paymentSourceId: prueba.paymentSourceId,
    });
    await facturarCompra({
      correo: prueba.correo,
      sku: item.id,
      concepto: `Suscripción UNIQUE — Plan ${item.name ?? item.label} (conversión de prueba)`,
      totalConIva: item.price,
      pagoId,
    });
    if (prueba.codigoReferido) {
      await procesarReferido({ correoReferido: prueba.correo, codigo: prueba.codigoReferido, pagoId });
    }
  }
  return { ok: true, transactionId: tx.id, credits: item.credits, credited };
}

export type GiftChargeResult =
  | { ok: true; transactionId: string; codigo: string | null; credited: boolean }
  | { ok: false; error: string; pending?: boolean };

/** Todo lo que pasa cuando el pago de una tarjeta de regalo queda aprobado
 * — lo comparten el cobro tokenizado de la app (chargeGiftPlan) y el
 * webhook de Wompi (checkout web), para que no se desincronicen: genera el
 * código, factura, le manda el código al comprador y, si es física, avisa
 * a gerencia con los datos del envío. */
export async function completarRegaloAprobado(params: {
  itemId: string;
  correo: string;
  nombre: string;
  pagoId: string;
  totalConIva: number;
}): Promise<Regalo> {
  const item = findCatalogItem("regalo", params.itemId);
  if (!item) throw new Error(`Regalo desconocido: ${params.itemId}`);

  const regalo = await crearRegalo({
    itemId: params.itemId,
    compradoPorCorreo: params.correo,
    compradoPorNombre: params.nombre,
    pagoId: params.pagoId,
  });

  await facturarCompra({
    correo: params.correo,
    sku: item.id,
    concepto: `Regalo UNIQUE — Plan ${item.label}`,
    totalConIva: params.totalConIva,
    pagoId: params.pagoId,
  });

  const fechaLimiteLabel = fechaLargaRegalo(regalo.fechaLimite);
  const fechaCompraLabel = fechaLargaRegalo(regalo.fechaCompra);
  const fisica = regalo.tipo === "Física";
  try {
    if (fisica) {
      await sendGiftFisicaCompraEmail({
        compradorEmail: params.correo,
        compradorNombre: params.nombre,
        planLabel: item.label,
        codigo: regalo.codigo,
        para: regalo.para,
        deParte: regalo.deParte,
        direccion: regalo.direccion,
        ciudad: regalo.ciudad,
      });
    } else {
      await sendGiftPurchaseEmail({
        compradorEmail: params.correo,
        compradorNombre: params.nombre,
        planLabel: item.label,
        codigo: regalo.codigo,
        fechaCompraLabel,
        fechaLimiteLabel,
        voucherUrl: `${process.env.NEXT_PUBLIC_SITE_URL}/regalar/voucher/${regalo.codigo}`,
      });
    }
  } catch (err) {
    await sendOpsAlertEmail({
      ownerEmail: OWNER_EMAIL,
      asunto: "No se pudo enviar el correo del regalo",
      detalle: `Comprador: ${params.correo}\nCódigo: ${regalo.codigo}\n\nEl regalo sí se generó bien, solo falló el aviso por correo.\n\nError: ${err instanceof Error ? err.message : String(err)}`,
    }).catch(() => {});
  }

  if (fisica) {
    await sendOpsAlertEmail({
      ownerEmail: OWNER_EMAIL,
      asunto: `🎁 Tarjeta de regalo física por enviar — ${regalo.codigo}`,
      detalle: [
        `Plan: ${item.label}`,
        `Código (va en la tarjeta): ${regalo.codigo}`,
        `Para: ${regalo.para}`,
        `De parte de: ${regalo.deParte}`,
        "",
        `Ciudad: ${regalo.ciudad}`,
        `Dirección: ${regalo.direccion}`,
        `Celular: ${regalo.celular}`,
        "",
        `Comprador: ${params.nombre} — ${params.correo}`,
        `Total pagado: ${formatCOP(params.totalConIva)} (incluye envío)`,
        "",
        'Cuando la entregues, cambia "EstadoEnvio" a "Enviado" en la tabla Regalosnavidad de Airtable.',
      ].join("\n"),
    }).catch(() => {});
  }

  return regalo;
}

/** Cobra una tarjeta de regalo (sin dueño todavía) contra una fuente de
 * pago guardada — equivalente tokenizado del flujo web de /regalar, que en
 * vez de esto redirige al checkout alojado de Wompi (la web no tiene cómo
 * tokenizar tarjeta nativo). No acredita nada al comprador ni toca
 * "Suscripciones" — solo genera el código canjeable, igual que la rama
 * "regalo" del webhook de Wompi, con la que coexiste sin pisarse gracias a
 * claimPagoAprobado (la primera de las dos que gane la carrera es la que de
 * verdad genera el código). `itemId` codifica plan, meses y si es física
 * (ver buildRegaloItemId). */
export async function chargeGiftPlan(params: {
  correo: string;
  nombre: string;
  itemId: string;
  datos: DatosTarjetaRegalo;
  paymentSourceId: number;
  ownerRef: string;
}): Promise<GiftChargeResult> {
  const item = findCatalogItem("regalo", params.itemId);
  if (!item) return { ok: false, error: "Plan desconocido." };

  const reference = buildReference("regalo", params.itemId, params.ownerRef);
  const pagoId = await createPendingPago({
    referencia: reference,
    correo: params.correo,
    nombre: params.nombre,
    tipo: "regalo",
    item: params.itemId,
    creditos: item.credits,
    valor: item.price,
    paymentSourceId: params.paymentSourceId,
  });
  await prepararRegalo({
    itemId: params.itemId,
    compradoPorCorreo: params.correo,
    compradoPorNombre: params.nombre,
    pagoId,
    datos: params.datos,
  });

  let tx;
  try {
    tx = await chargeWithPaymentSource({
      amountInCents: item.price * 100,
      customerEmail: params.correo,
      paymentSourceId: params.paymentSourceId,
      reference,
    });
  } catch (err) {
    await updatePagoEstado(pagoId, "Rechazado", "");
    return { ok: false, error: err instanceof Error ? err.message : "No pudimos cobrar la tarjeta." };
  }

  if (tx.status === "PENDING") {
    await updatePagoEstado(pagoId, "Pendiente", tx.id);
    return { ok: false, pending: true, error: "Tu pago está siendo procesado. Te avisaremos apenas se confirme." };
  }

  if (tx.status !== "APPROVED") {
    await updatePagoEstado(pagoId, "Rechazado", tx.id);
    return { ok: false, error: `Pago ${tx.status.toLowerCase()}.` };
  }

  const credited = await claimPagoAprobado(reference, tx.id);
  let codigo: string | null = null;
  if (credited) {
    const regalo = await completarRegaloAprobado({
      itemId: params.itemId,
      correo: params.correo,
      nombre: params.nombre,
      pagoId,
      totalConIva: item.price,
    });
    codigo = regalo.codigo;
  }

  return { ok: true, transactionId: tx.id, codigo, credited };
}
