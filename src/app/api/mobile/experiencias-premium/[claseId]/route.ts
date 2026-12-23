import { NextRequest, NextResponse } from "next/server";
import { getClaseById } from "@/lib/classes";
import { cotizarPremium, iniciarCheckoutPremium } from "@/lib/experiencias-premium";
import { requireMobileUser, MobileAuthError, mobileAuthErrorResponse } from "@/lib/mobile-auth";

/** GET: precios y créditos que puede usar (sin sesión: precio público).
 * POST { creditos }: link al Web Checkout de Wompi para pagar la
 * experiencia Premium — la app lo abre en el navegador. */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ claseId: string }> }) {
  const { claseId } = await params;
  const clase = await getClaseById(claseId);
  if (!clase) return NextResponse.json({ error: "Esta experiencia ya no está disponible." }, { status: 404 });
  let email: string | null = null;
  try {
    email = (await requireMobileUser()).email;
  } catch {
    // sin sesión: se cotiza al precio público
  }
  const cotizacion = await cotizarPremium(clase, email);
  if (!cotizacion) return NextResponse.json({ error: "Esta experiencia no está disponible." }, { status: 404 });
  return NextResponse.json({ cotizacion });
}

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
  const site = process.env.NEXT_PUBLIC_SITE_URL ?? "https://www.uniqueappcol.com";
  const r = await iniciarCheckoutPremium({
    correo: user.email,
    nombre: user.userName,
    ownerRef: user.userId,
    claseId,
    creditos: Number(body?.creditos ?? 0),
    redirectUrl: `${site}/experiencias/resultado`,
  });
  if (!r.ok) return NextResponse.json(r, { status: 400 });
  return NextResponse.json({ ok: true, url: r.url });
}
