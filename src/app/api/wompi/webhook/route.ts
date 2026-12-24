import { NextRequest, NextResponse } from "next/server";
import { verifyEventChecksum } from "@/lib/wompi";
import { findCatalogItem, parseReference } from "@/lib/orders";
import {
  findPagoByReferencia,
  updatePagoEstado,
  claimPagoAprobado,
  claimPagoRevertido,
  type PagoEstado,
} from "@/lib/pagos";
import { addCreditsByEmail, deductCreditsByEmail, getUserCreditsByEmail } from "@/lib/users";
import { sendMetaPurchaseEvent } from "@/lib/meta-conversions-api";
import {
  getSubscriptionByEmail,
  upsertSubscription,
  markSubscriptionRenewed,
  cancelSubscription,
  trackPruebaSubscription,
} from "@/lib/subscriptions";
import { facturarCompra, anularFacturaPorReversion, completarRegaloAprobado } from "@/lib/billing";
import { sendOpsAlertEmail } from "@/lib/email";
import { procesarPagoExperiencia } from "@/lib/experiencias-premium";
import { procesarReferido } from "@/lib/referidos";
import { acreditarRenovacion } from "@/lib/renovacion-creditos";
import { creditosQuedanDePrueba } from "@/lib/creditos-prueba";
import {
  getPruebaById,
  getPruebaByPagoId,
  marcarConvertida,
  crearPrueba,
  TEXTO_ACEPTACION_PRUEBA,
} from "@/lib/pruebas";

const OWNER_EMAIL = "gerencia@uniqueappcol.com";

function statusToEstado(status: string): PagoEstado {
  if (status === "APPROVED") return "Aprobado";
  if (status === "DECLINED" || status === "VOIDED" || status === "ERROR") return "Rechazado";
  return "Pendiente";
}

export async function POST(req: NextRequest) {
  const payload = await req.json();

  if (!verifyEventChecksum(payload)) {
    return NextResponse.json({ error: "checksum inválido" }, { status: 400 });
  }

  if (payload.event !== "transaction.updated") {
    return NextResponse.json({ ok: true });
  }

  const tx = payload.data?.transaction;
  if (!tx?.reference || !tx.id || !tx.status) {
    return NextResponse.json({ ok: true });
  }

  const parsed = parseReference(tx.reference);
  if (!parsed) return NextResponse.json({ ok: true });

  // Experiencias Premium: su precio no está en el catálogo (sale de la
  // clase en Airtable) y al aprobarse crean una reserva en vez de dar
  // créditos — van por su propio camino (ver experiencias-premium.ts).
  if (parsed.kind === "experiencia") {
    await procesarPagoExperiencia(tx);
    return NextResponse.json({ ok: true });
  }

  const item = findCatalogItem(parsed.kind, parsed.itemId);
  if (!item) return NextResponse.json({ ok: true });

  const pago = await findPagoByReferencia(tx.reference);
  if (!pago) return NextResponse.json({ ok: true });

  // El monto esperado es el que se guardó al crear el pago (pago.valor), NO
  // el precio de catálogo — una compra con cupón cuesta menos que el
  // catálogo, y comparar contra item.price rechazaría (sin acreditar) todo
  // pago con descuento que se apruebe tarde por este webhook. pago.valor
  // puede ser null en pagos de antes de agregar ese campo, ahí sí toca
  // comparar contra catálogo.
  const montoEsperado = pago.valor ?? item.price;
  if (montoEsperado * 100 !== tx.amount_in_cents) {
    // El monto no coincide con lo que se esperaba — no acreditamos por
    // seguridad.
    return NextResponse.json({ ok: true });
  }

  const nextEstado = statusToEstado(tx.status);

  if (nextEstado !== "Aprobado") {
    // Un rechazo/pendiente no acredita nada — pero no pises un pago que ya
    // haya quedado "Aprobado" (ej. reintento del webhook fuera de orden).
    if (pago.estado !== "Aprobado") {
      await updatePagoEstado(pago.id, nextEstado, tx.id);
      return NextResponse.json({ ok: true });
    }
    // El pago ya estaba "Aprobado" (créditos ya dados) y ahora llega
    // anulado — solo VOIDED es una señal explícita de reversión real (ej.
    // reembolso manual desde el dashboard de Wompi); un DECLINED/ERROR
    // tardío sobre un pago ya aprobado casi siempre es un webhook fuera de
    // orden, no debe revertir nada.
    if (tx.status === "VOIDED") {
      const revertido = await claimPagoRevertido(pago.referencia, tx.id);
      if (revertido) {
        await deductCreditsByEmail(revertido.correo, revertido.creditos);
        if (revertido.tipo === "plan") await cancelSubscription(revertido.correo);
        await sendOpsAlertEmail({
          ownerEmail: OWNER_EMAIL,
          asunto: "Pago anulado — créditos revertidos",
          detalle: `Correo: ${revertido.correo}\nItem: ${revertido.item}\nCréditos revertidos: ${revertido.creditos}\nReferencia: ${revertido.referencia}${revertido.tipo === "plan" ? "\n\nEra un plan — se canceló la suscripción." : ""}`,
        });
        // Si el pago ya tenía factura electrónica generada, anularla no es
        // opcional — un pago anulado no se puede quedar con una factura
        // vigente ante la DIAN. anularFacturaPorReversion no hace nada si
        // nunca hubo factura (y avisa por correo si falla).
        await anularFacturaPorReversion(revertido);
      }
    }
    return NextResponse.json({ ok: true });
  }

  // La respuesta síncrona del cobro puede aprobar este mismo pago un
  // instante antes que este webhook — claimPagoAprobado decide quién de
  // los dos queda a cargo de acreditar y activar la suscripción. Si
  // perdemos la carrera, el otro camino ya se encargó de todo esto.
  const credited = await claimPagoAprobado(pago.referencia, tx.id);
  if (!credited) return NextResponse.json({ ok: true });

  if (pago.tipo === "regalo") {
    // Un regalo NO se acredita a quien compró — se genera un código
    // canjeable (crearRegalo) y solo cuando alguien lo active (ver
    // regalos.ts) se le dan los créditos a esa persona. Tampoco se activa
    // ninguna suscripción acá: es un crédito único, a propósito (ver
    // canjearRegalo, que llama a addCreditsByEmail sin tocar Suscripciones).
    await completarRegaloAprobado({
      itemId: item.id,
      correo: pago.correo,
      nombre: pago.nombre ?? pago.correo,
      pagoId: pago.id,
      totalConIva: montoEsperado,
    });
    const compradorPersona = await getUserCreditsByEmail(pago.correo);
    await sendMetaPurchaseEvent({
      eventId: tx.id,
      value: montoEsperado,
      email: compradorPersona?.trackingConsent === false ? undefined : pago.correo,
      fbp: pago.fbp,
      fbc: pago.fbc,
    });
    return NextResponse.json({ ok: true });
  }

  // Si este pago "plan" en realidad es la conversión de una prueba
  // (convertirPruebaAStarter construye la referencia con `prueba.id` como
  // ownerRef) resuelta tarde por este webhook en vez de la respuesta
  // síncrona: vence lo que sobre de los 16 créditos de la prueba ANTES de
  // acreditar los del Starter — nunca deben pasar de una a la otra — y
  // marca la prueba como convertida para que el cron no la vuelva a cobrar.
  const pruebaConvertida = pago.tipo === "plan" ? await getPruebaById(parsed.clerkUserId) : null;
  if (pruebaConvertida) {
    await deductCreditsByEmail(pruebaConvertida.correo, await creditosQuedanDePrueba(pruebaConvertida));
  }

  // Si este pago "prueba" se aprobó tarde (quedó "Pendiente" del lado
  // síncrono, chargeTrial nunca llegó a crear la fila en "Pruebas"): se
  // reconstruye acá con lo disponible. El teléfono se recupera del perfil
  // (ya completo a esta altura); la evidencia de aceptación usa el texto
  // legal exacto pero sin IP/user-agent (no viajan en el webhook) — mismo
  // patrón de "mejor esfuerzo" que ya se decidió para TarjetaHash.
  if (pago.tipo === "prueba" && !(await getPruebaByPagoId(pago.id))) {
    const persona = await getUserCreditsByEmail(pago.correo);
    const prueba = await crearPrueba({
      correo: pago.correo,
      telefono: persona?.telefono ?? null,
      tarjetaHash: null,
      codigoReferido: pago.codigoReferido,
      pagoId: pago.id,
      paymentSourceId: pago.paymentSourceId ?? 0,
      creditos: pago.creditos,
      aceptacionTexto: TEXTO_ACEPTACION_PRUEBA,
      aceptacionIp: null,
      aceptacionUserAgent: null,
    });
    await trackPruebaSubscription({
      correo: pago.correo,
      paymentSourceId: pago.paymentSourceId ?? 0,
      fechaFin: prueba.fechaFin,
    });
  }

  // Renovación mensual resuelta tarde por este webhook: el cron la cobra con
  // el id de la suscripción como ownerRef (ver api/cron/billing). Los
  // créditos del plan no se acumulan — el saldo se reinicia (ver
  // acreditarRenovacion); cualquier otra compra suma.
  const suscripcion = pago.tipo === "plan" ? await getSubscriptionByEmail(pago.correo) : null;
  const esRenovacion =
    !pruebaConvertida && suscripcion?.estado === "Activa" && suscripcion.id === parsed.clerkUserId;
  if (esRenovacion) {
    await acreditarRenovacion({
      correo: pago.correo,
      creditosPlan: pago.creditos,
      proximoCobro: suscripcion.proximoCobro,
    });
  } else if (!(pago.tipo === "plan" && pago.inicioPlan)) {
    // Un plan de la preventa de enero no recibe créditos hoy: quedan
    // pendientes en la suscripción (abajo) hasta su día de inicio.
    await addCreditsByEmail(pago.correo, pago.creditos, pago.tipo === "plan" || pago.tipo === "suelto");
  }
  await facturarCompra({
    correo: pago.correo,
    sku: item.id,
    concepto:
      pago.tipo === "plan"
        ? `Suscripción UNIQUE — Plan ${item.name ?? item.label}`
        : pago.tipo === "suelto"
          ? `Créditos sueltos UNIQUE — ${item.label}`
          : pago.tipo === "prueba"
            ? `Prueba UNIQUE 1 semana — ${item.label}`
            : `Créditos adicionales UNIQUE — ${item.label}`,
    totalConIva: montoEsperado,
    pagoId: pago.id,
  });
  if (pago.tipo === "plan") {
    // El pago quedó "Pendiente" del lado de Wompi y se aprobó tarde (por
    // eso llegamos por webhook y no por la respuesta síncrona del cobro):
    // hay que activar o renovar la suscripción acá porque el llamador
    // original ya recibió `pending: true` y nunca llamó upsertSubscription.
    const existing = suscripcion;
    if (existing && existing.estado === "Activa") {
      await markSubscriptionRenewed(existing);
    } else {
      await upsertSubscription({
        correo: pago.correo,
        plan: pago.item,
        paymentSourceId: pago.paymentSourceId ?? existing?.paymentSourceId ?? 0,
        ...(pago.inicioPlan
          ? { fechaInicio: pago.inicioPlan.slice(0, 10), creditosPendientes: pago.creditos }
          : {}),
      });
    }
    if (pruebaConvertida) {
      await marcarConvertida(pruebaConvertida.id);
      if (pruebaConvertida.codigoReferido) {
        await procesarReferido({
          correoReferido: pago.correo,
          codigo: pruebaConvertida.codigoReferido,
          pagoId: pago.id,
        });
      }
    } else if (pago.codigoReferido) {
      await procesarReferido({ correoReferido: pago.correo, codigo: pago.codigoReferido, pagoId: pago.id });
    }
  }
  // App Tracking Transparency (iOS): si la persona denegó el permiso en la
  // app, no le mandamos su correo a Meta — igual mandamos el valor de la
  // compra sin identificar a quién pertenece.
  const persona = await getUserCreditsByEmail(pago.correo);
  await sendMetaPurchaseEvent({
    eventId: tx.id,
    // pago.valor es el monto real cobrado (con descuento aplicado, si
    // hubo) — item.price es solo el precio de catálogo (ver mismo fix en
    // montoEsperado, arriba).
    value: montoEsperado,
    email: persona?.trackingConsent === false ? undefined : pago.correo,
    fbp: pago.fbp,
    fbc: pago.fbc,
  });

  return NextResponse.json({ ok: true });
}
