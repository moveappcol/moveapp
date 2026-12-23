import { NextRequest, NextResponse } from "next/server";
import { cobrarExperienciaPremium, estadoPagoExperiencia } from "@/lib/experiencias-premium";
import { requireMobileUser, MobileAuthError, mobileAuthErrorResponse } from "@/lib/mobile-auth";

/** POST { creditos, cardToken } o { creditos, metodo: "nequi", telefono }:
 * paga la experiencia Premium dentro de la app (mismo formulario que los
 * créditos sueltos). GET ?referencia=: estado de un pago pendiente (Nequi). */
export async function POST(req: NextRequest, { params }: { params: Promise<{ claseId: string }> }) {
  let user;
  try {
    user = await requireMobileUser();
  } catch (err) {
    if (err instanceof MobileAuthError) return mobileAuthErrorResponse();
    throw err;
  }
  const { claseId } = await params;
  const body = await req.json().catch(() => ({}));
  const nequi = body?.metodo === "nequi";
  const result = await cobrarExperienciaPremium({
    correo: user.email,
    nombre: user.userName,
    ownerRef: user.userId,
    claseId,
    creditos: Number(body?.creditos ?? 0),
    cardToken: nequi ? undefined : (body?.cardToken as string | undefined),
    telefonoNequi: nequi ? String(body?.telefono ?? "") : undefined,
  });
  return NextResponse.json(result, { status: result.ok || result.pending ? 200 : 400 });
}

export async function GET(req: NextRequest) {
  let user;
  try {
    user = await requireMobileUser();
  } catch (err) {
    if (err instanceof MobileAuthError) return mobileAuthErrorResponse();
    throw err;
  }
  const referencia = req.nextUrl.searchParams.get("referencia") ?? "";
  const estado = referencia ? await estadoPagoExperiencia(referencia, user.email) : null;
  return NextResponse.json({ estado }, { status: estado ? 200 : 404 });
}
