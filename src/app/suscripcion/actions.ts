"use server";

import { auth, currentUser } from "@clerk/nextjs/server";
import { revalidatePath } from "next/cache";
import { fetchFreshAcceptanceTokens, createPaymentSource } from "@/lib/wompi";
import { chargeSubscriptionPlan } from "@/lib/billing";
import { getMetaRequestContext } from "@/lib/meta-request-context";
import {
  upsertSubscription,
  cancelSubscription,
  scheduleChangePlan,
  getSubscriptionByEmail,
} from "@/lib/subscriptions";
import { findCatalogItem } from "@/lib/orders";
import { findPagoByReferencia } from "@/lib/pagos";
import {
  validateCoupon,
  cuponParaCompraDePlan,
  markCouponRedeemed,
  fechaInicioVigente,
  redeemFreeCouponForEmail,
  LANZAMIENTO_INICIO_DIFERIDO,
} from "@/lib/cupones";
import { getPruebaActivaByEmail, cancelarPrueba, reactivarPrueba } from "@/lib/pruebas";
import { sendTrialCancelledEmail } from "@/lib/email";
import { validarCodigoReferido, type ValidacionCodigoReferido } from "@/lib/referidos";
import { validarInicioProgramado } from "@/lib/preventa-enero";

export type SubscribeResult =
  | { ok: true; credits: number; inicioProgramado?: string }
  | { ok: false; error: string; pending?: boolean; reference?: string };

export type PagoEstadoResult = { estado: "Pendiente" | "Aprobado" | "Rechazado"; creditos: number } | null;

/** Para la pantalla de "tu pago está en proceso" — consulta si ya se
 * resolvió sin que la persona tenga que quedarse adivinando. Solo deja ver
 * el estado de un pago del correo que de verdad tiene la sesión abierta. */
export async function checkPagoStatus(referencia: string): Promise<PagoEstadoResult> {
  const { userId } = await auth();
  if (!userId) return null;
  const user = await currentUser();
  const email = user?.primaryEmailAddress?.emailAddress;
  if (!email) return null;

  const pago = await findPagoByReferencia(referencia);
  if (!pago || pago.correo.toLowerCase() !== email.toLowerCase()) return null;
  if (pago.estado !== "Pendiente" && pago.estado !== "Aprobado" && pago.estado !== "Rechazado") return null;
  return { estado: pago.estado, creditos: pago.creditos };
}

export type CouponPreview =
  | { ok: true; tipo: "Créditos gratis"; creditos: number }
  | { ok: true; tipo: "Descuento"; descuentoPorcentaje: number; fechaInicio?: string }
  | { ok: true; tipo: "Créditos con plan"; creditos: number }
  | { ok: false; error: string };

/** Valida un cupón para mostrarlo en la UI antes de cobrar — no lo marca
 * como usado todavía (eso pasa solo si la compra/canje tiene éxito). */
export async function applyCoupon(code: string): Promise<CouponPreview> {
  const { userId } = await auth();
  if (!userId) return { ok: false, error: "Debes iniciar sesión." };

  const result = await validateCoupon(code);
  if (!result.ok) return { ok: false, error: result.error };

  if (result.cupon.tipo === "Créditos gratis") {
    return { ok: true, tipo: "Créditos gratis", creditos: result.cupon.creditos ?? 0 };
  }
  if (result.cupon.tipo === "Créditos con plan") {
    return { ok: true, tipo: "Créditos con plan", creditos: result.cupon.creditos ?? 0 };
  }
  return {
    ok: true,
    tipo: "Descuento",
    descuentoPorcentaje: result.cupon.descuentoPorcentaje ?? 0,
    fechaInicio: fechaInicioVigente(result.cupon.inicioDiferido),
  };
}

/** Valida un código de referido para mostrarlo en la UI antes de cobrar —
 * no otorga nada todavía, eso solo pasa después del pago (ver
 * procesarReferido en billing.ts). */
export async function checkCodigoReferido(codigo: string): Promise<ValidacionCodigoReferido> {
  const { userId } = await auth();
  if (!userId) return { ok: false, error: "Debes iniciar sesión." };

  const user = await currentUser();
  const email = user?.primaryEmailAddress?.emailAddress;
  if (!email) return { ok: false, error: "Tu cuenta no tiene un correo asociado." };

  return validarCodigoReferido(codigo, email);
}

export async function subscribeToPlan(
  planId: string,
  cardToken: string,
  couponCode?: string,
  codigoReferido?: string,
  /** Preventa de enero: día (YYYY-MM-DD) en que quiere que empiece el plan. */
  inicioElegido?: string
): Promise<SubscribeResult> {
  const { userId } = await auth();
  if (!userId) return { ok: false, error: "Debes iniciar sesión." };

  const item = findCatalogItem("plan", planId);
  if (!item) return { ok: false, error: "Plan desconocido." };

  const user = await currentUser();
  const email = user?.primaryEmailAddress?.emailAddress;
  if (!email) return { ok: false, error: "Tu cuenta no tiene un correo asociado." };

  // Un correo, un plan a la vez — evita cobrar y acreditar créditos otra
  // vez si alguien vuelve a /suscribirse/[planId] teniendo ya un plan
  // activo (ej. un link viejo, o un reintento tras un error). Cambiar de
  // plan se hace desde "Mi suscripción", sin volver a cobrar.
  const existingSubscription = await getSubscriptionByEmail(email);
  if (existingSubscription && existingSubscription.estado === "Activa") {
    return {
      ok: false,
      error: "Ya tienes un plan activo. Para cambiarlo, usa \"Cambiar de plan\" en Mi suscripción.",
    };
  }

  const inicioValidado = validarInicioProgramado(inicioElegido);
  if (!inicioValidado.ok) return { ok: false, error: inicioValidado.error };
  const inicioProgramado = inicioValidado.inicio;

  let descuento: number | undefined;
  let fechaInicio: string | undefined;
  let cuponRecordId: string | undefined;
  let cuponUsosActuales: number | undefined;

  let creditosExtra: number | undefined;

  if (couponCode) {
    const validated = await cuponParaCompraDePlan(couponCode, email);
    if (!validated.ok) return { ok: false, error: validated.error };
    ({ descuento, fechaInicio, creditosExtra } = validated.cupon);
    cuponRecordId = validated.cupon.recordId;
    cuponUsosActuales = validated.cupon.usosActuales;
  }

  // Nunca confiar en que el código ya se validó en el navegador — se revisa
  // de nuevo acá antes de cobrar, para no dejar pasar un código inválido
  // (típico: un error de digitación). No afecta el precio — ni los códigos
  // normales ni los de influencer dan descuento, solo créditos después del
  // pago (ver procesarReferido, llamado desde chargeSubscriptionPlan).
  if (codigoReferido) {
    const validado = await validarCodigoReferido(codigoReferido, email);
    if (!validado.ok) return { ok: false, error: validado.error };
  }

  // Mientras dure el lanzamiento, el ciclo de cobro arranca el día del
  // lanzamiento para cualquiera que pague antes, use o no un cupón — el
  // cupón (si trae su propia fecha) manda sobre este default general.
  fechaInicio = fechaInicio ?? fechaInicioVigente(LANZAMIENTO_INICIO_DIFERIDO);
  // Preventa de enero: el día que eligió la persona manda sobre todo lo
  // anterior — el siguiente cobro es un mes después de ese día.
  if (inicioProgramado) fechaInicio = inicioProgramado;

  const tokens = await fetchFreshAcceptanceTokens();

  let paymentSource;
  try {
    paymentSource = await createPaymentSource({
      cardToken,
      customerEmail: email,
      acceptanceToken: tokens.acceptanceToken,
      personalAuthToken: tokens.personalAuthToken,
    });
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "No pudimos guardar la tarjeta." };
  }

  const { fbp, fbc } = await getMetaRequestContext();
  const result = await chargeSubscriptionPlan({
    correo: email,
    planId,
    paymentSourceId: paymentSource.id,
    ownerRef: userId,
    descuento,
    fechaInicio,
    fbp,
    fbc,
    codigoReferido,
    compraNueva: true,
    creditosExtra,
    inicioProgramado,
  });

  if (!result.ok) return result;

  if (cuponRecordId && cuponUsosActuales !== undefined) {
    await markCouponRedeemed(cuponRecordId, cuponUsosActuales);
  }

  // Si el webhook de Wompi ganó la carrera y ya activó la suscripción, no
  // la toques de nuevo acá — ver el comentario de `credited` en billing.ts.
  if (result.credited) {
    await upsertSubscription({
      correo: email,
      plan: planId,
      paymentSourceId: paymentSource.id,
      fechaInicio,
      ...(inicioProgramado ? { creditosPendientes: result.credits } : {}),
    });
  }
  revalidatePath("/mi-suscripcion");
  return { ok: true, credits: result.credits, inicioProgramado };
}

export type RedeemFreeCouponResult = { ok: true; credits: number } | { ok: false; error: string };

/** Canjea un cupón de "Créditos gratis": suma los créditos directo a la
 * cuenta, sin pasar por Wompi ni pedir tarjeta. No activa ni renueva
 * ninguna suscripción — es un abono único. */
export async function redeemFreeCoupon(code: string): Promise<RedeemFreeCouponResult> {
  const { userId } = await auth();
  if (!userId) return { ok: false, error: "Debes iniciar sesión." };

  const user = await currentUser();
  const email = user?.primaryEmailAddress?.emailAddress;
  if (!email) return { ok: false, error: "Tu cuenta no tiene un correo asociado." };

  const result = await redeemFreeCouponForEmail(email, code);
  if (result.ok) revalidatePath("/mi-suscripcion");
  return result;
}

export async function cancelMySubscription(): Promise<void> {
  const { userId } = await auth();
  if (!userId) return;
  const user = await currentUser();
  const email = user?.primaryEmailAddress?.emailAddress;
  if (!email) return;
  await cancelSubscription(email);
  revalidatePath("/mi-suscripcion");
}

export async function changeMyPlan(newPlanId: string): Promise<void> {
  const { userId } = await auth();
  if (!userId) return;
  const user = await currentUser();
  const email = user?.primaryEmailAddress?.emailAddress;
  if (!email) return;
  await scheduleChangePlan(email, newPlanId);
  revalidatePath("/mi-suscripcion");
}

/** Cancela la renovación automática de la Prueba UNIQUE — en máximo 2 clics
 * desde "Mi suscripción" (este botón + la confirmación del navegador), sin
 * tener que escribir a soporte. Conserva créditos y acceso hasta FechaFin
 * (ver cancelarPrueba en pruebas.ts). */
export async function cancelarMiPrueba(): Promise<void> {
  const { userId } = await auth();
  if (!userId) return;
  const user = await currentUser();
  const email = user?.primaryEmailAddress?.emailAddress;
  if (!email) return;

  const prueba = await getPruebaActivaByEmail(email);
  const cancelada = await cancelarPrueba(email);
  if (cancelada && prueba) {
    await sendTrialCancelledEmail({ correo: email, fechaFin: prueba.fechaFin }).catch(() => {});
  }
  revalidatePath("/mi-suscripcion");
}

/** Reactiva la Prueba UNIQUE mientras siga vigente — vuelve a quedar
 * sujeta a la conversión automática al Starter en su FechaFin original. */
export async function reactivarMiPrueba(): Promise<void> {
  const { userId } = await auth();
  if (!userId) return;
  const user = await currentUser();
  const email = user?.primaryEmailAddress?.emailAddress;
  if (!email) return;
  await reactivarPrueba(email);
  revalidatePath("/mi-suscripcion");
}
