import { NextResponse } from "next/server";
import { fetchFreshAcceptanceTokens, createPaymentSource } from "@/lib/wompi";
import { chargeCreditosSueltos, cobrarCreditosSueltosConNequi } from "@/lib/billing";
import { findPagoByReferencia } from "@/lib/pagos";
import { MINIMO_CREDITOS_SUELTOS } from "@/lib/credits-pricing";
import { requireMobileUser, MobileAuthError, mobileAuthErrorResponse } from "@/lib/mobile-auth";

/** Equivalente móvil de buyCreditosSueltos (pagos/actions.ts de la web) —
 * a diferencia de /creditos/comprar (topups), no exige plan activo. */
export async function POST(req: Request) {
  let user;
  try {
    user = await requireMobileUser();
  } catch (err) {
    if (err instanceof MobileAuthError) return mobileAuthErrorResponse();
    throw err;
  }

  const body = await req.json().catch(() => ({}));
  const cantidad = Number(body?.cantidad);
  const cardToken = body?.cardToken as string | undefined;
  const telefonoNequi = body?.metodo === "nequi" ? String(body?.telefono ?? "") : null;
  if (!Number.isInteger(cantidad) || cantidad < MINIMO_CREDITOS_SUELTOS) {
    return NextResponse.json(
      { ok: false, error: `El mínimo es ${MINIMO_CREDITOS_SUELTOS} créditos sueltos.` },
      { status: 400 }
    );
  }

  // Nequi como pago único (sin vincular la cuenta): casi siempre vuelve
  // pending + reference, y la app consulta el estado con GET ?referencia=.
  if (telefonoNequi !== null) {
    const result = await cobrarCreditosSueltosConNequi({
      correo: user.email,
      cantidad,
      telefono: telefonoNequi,
      ownerRef: user.userId,
    });
    return NextResponse.json(result, { status: result.ok || result.pending ? 200 : 400 });
  }

  if (!cardToken) {
    return NextResponse.json({ ok: false, error: "Falta el token de la tarjeta." }, { status: 400 });
  }

  const tokens = await fetchFreshAcceptanceTokens();

  let paymentSource;
  try {
    paymentSource = await createPaymentSource({
      cardToken,
      customerEmail: user.email,
      acceptanceToken: tokens.acceptanceToken,
      personalAuthToken: tokens.personalAuthToken,
    });
  } catch (err) {
    const error = err instanceof Error ? err.message : "No pudimos guardar la tarjeta.";
    return NextResponse.json({ ok: false, error }, { status: 400 });
  }

  const result = await chargeCreditosSueltos({
    correo: user.email,
    cantidad,
    paymentSourceId: paymentSource.id,
    ownerRef: user.userId,
  });

  return NextResponse.json(result, { status: result.ok ? 200 : 400 });
}

/** Estado de una compra pendiente (Nequi: la persona la aprueba en su app
 * y el webhook de Wompi la marca Aprobado o Rechazado). Solo el dueño del
 * pago puede consultarlo. */
export async function GET(req: Request) {
  let user;
  try {
    user = await requireMobileUser();
  } catch (err) {
    if (err instanceof MobileAuthError) return mobileAuthErrorResponse();
    throw err;
  }

  const referencia = new URL(req.url).searchParams.get("referencia") ?? "";
  const pago = referencia ? await findPagoByReferencia(referencia) : null;
  if (!pago || pago.correo.toLowerCase() !== user.email.toLowerCase()) {
    return NextResponse.json({ estado: null }, { status: 404 });
  }
  return NextResponse.json({ estado: pago.estado, creditos: pago.creditos });
}
