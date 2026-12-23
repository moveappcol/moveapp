"use server";

import { auth, currentUser } from "@clerk/nextjs/server";
import { revalidatePath } from "next/cache";
import { getClaseById, precioEfectivo } from "@/lib/classes";
import {
  createReservation,
  getActiveReservationClaseIds,
  validarEntradaListaEspera,
  type BookingResult,
} from "@/lib/reservations";
import { joinWaitlist, leaveWaitlist, type JoinWaitlistResult } from "@/lib/waitlist";

export async function bookClass(
  gimnasioId: string,
  claseId: string,
  _prevState: BookingResult | null,
  formData: FormData
): Promise<BookingResult> {
  const { userId } = await auth();
  if (!userId) {
    return { ok: false, error: "Debes iniciar sesión para reservar." };
  }

  const user = await currentUser();
  const email = user?.primaryEmailAddress?.emailAddress;
  if (!email) {
    return { ok: false, error: "Tu cuenta no tiene un correo asociado." };
  }

  const clase = await getClaseById(claseId);
  if (!clase) {
    return { ok: false, error: "Esta clase ya no está disponible." };
  }
  if (!clase.fecha) {
    return { ok: false, error: "Esta clase todavía no tiene fecha confirmada." };
  }
  if (clase.cuposDisponibles <= 0) {
    return { ok: false, error: "Esta clase ya no tiene cupos disponibles." };
  }
  if (clase.proximamente) {
    return { ok: false, error: "Esta clase todavía no se puede reservar." };
  }
  if (clase.linkExterno) {
    return { ok: false, error: `Esta experiencia se reserva en la página del aliado: ${clase.linkExterno}` };
  }

  const userName =
    [user?.firstName, user?.lastName].filter(Boolean).join(" ") || email;

  const molestias = String(formData.get("molestias") ?? "").trim();
  const usarPaseGratis = formData.get("usarPaseGratis") === "on";

  const result = await createReservation({
    userEmail: email,
    userName,
    claseId,
    gimnasioId,
    claseCredits: precioEfectivo(clase),
    fechaISO: clase.fecha,
    molestias: molestias || undefined,
    usarPaseGratis,
  });

  if (result.ok) {
    revalidatePath(`/gimnasios/${gimnasioId}`);
  }

  return result;
}

export async function joinWaitlistAction(
  gimnasioId: string,
  claseId: string,
  _prevState: JoinWaitlistResult | null,
  _formData: FormData
): Promise<JoinWaitlistResult> {
  const { userId } = await auth();
  if (!userId) {
    return { ok: false, error: "Debes iniciar sesión para unirte a la lista de espera." };
  }

  const user = await currentUser();
  const email = user?.primaryEmailAddress?.emailAddress;
  if (!email) {
    return { ok: false, error: "Tu cuenta no tiene un correo asociado." };
  }

  const clase = await getClaseById(claseId);
  if (!clase) {
    return { ok: false, error: "Esta clase ya no está disponible." };
  }

  // Mismos requisitos que reservar directo (créditos, cédula, género, plan
  // para Experiencias) — si no, nunca se podría concretar la reserva al
  // tocarle el turno.
  const elegible = await validarEntradaListaEspera({
    userEmail: email,
    gimnasioId,
    claseCredits: precioEfectivo(clase),
    premium: clase.premium && !clase.proximamente,
  });
  if (!elegible.ok) return elegible;

  const yaReservada = (await getActiveReservationClaseIds(email)).has(claseId);
  if (yaReservada) {
    return {
      ok: false,
      error: "Ya tienes una reserva activa para esta clase — no necesitas la lista de espera.",
      code: "ya_reservada",
    };
  }

  const userName = [user?.firstName, user?.lastName].filter(Boolean).join(" ") || email;
  const { posicion } = await joinWaitlist({ claseId, correo: email, nombre: userName });
  revalidatePath(`/gimnasios/${gimnasioId}`);
  return { ok: true, posicion };
}

export async function leaveWaitlistAction(
  gimnasioId: string,
  claseId: string,
  _prevState: { ok: true } | null,
  _formData: FormData
): Promise<{ ok: true }> {
  const { userId } = await auth();
  if (userId) {
    const user = await currentUser();
    const email = user?.primaryEmailAddress?.emailAddress;
    if (email) {
      await leaveWaitlist(claseId, email);
      revalidatePath(`/gimnasios/${gimnasioId}`);
    }
  }
  return { ok: true };
}

// ---------- Experiencias Premium (créditos + plata) ----------

export type CotizacionPremiumResult =
  | { ok: true; cotizacion: import("@/lib/experiencias-premium").CotizacionPremium }
  | { ok: false; error: string };

/** Precios y créditos que puede usar quien está viendo la experiencia. */
export async function cotizarPremiumAction(claseId: string): Promise<CotizacionPremiumResult> {
  const { cotizarPremium } = await import("@/lib/experiencias-premium");
  const clase = await getClaseById(claseId);
  if (!clase) return { ok: false, error: "Esta experiencia ya no está disponible." };
  const { userId } = await auth();
  const email = userId ? (await currentUser())?.primaryEmailAddress?.emailAddress ?? null : null;
  const cotizacion = await cotizarPremium(clase, email);
  return cotizacion ? { ok: true, cotizacion } : { ok: false, error: "Esta experiencia no está disponible." };
}

/** Arma el link de pago de Wompi. El cliente redirige a ese link. */
export async function iniciarPagoPremiumAction(
  claseId: string,
  creditos: number
): Promise<{ ok: true; url: string } | { ok: false; error: string; code?: string }> {
  const { iniciarCheckoutPremium } = await import("@/lib/experiencias-premium");
  const { userId } = await auth();
  if (!userId) return { ok: false, error: "Crea tu cuenta o inicia sesión para reservar." };
  const user = await currentUser();
  const email = user?.primaryEmailAddress?.emailAddress;
  if (!email) return { ok: false, error: "Tu cuenta no tiene un correo asociado." };
  const nombre = [user?.firstName, user?.lastName].filter(Boolean).join(" ") || email;
  const site = process.env.NEXT_PUBLIC_SITE_URL ?? "https://www.uniqueappcol.com";
  const r = await iniciarCheckoutPremium({
    correo: email,
    nombre,
    ownerRef: userId,
    claseId,
    creditos,
    redirectUrl: `${site}/experiencias/resultado`,
  });
  return r.ok ? { ok: true, url: r.url } : r;
}

/** Llave pública y links de términos de Wompi para el formulario de pago. */
export async function configPagoPremiumAction(): Promise<{ publicKey: string; permalinkAcceptance: string; permalinkPersonalAuth: string }> {
  const { wompiPublicKey, fetchAcceptanceTokens } = await import("@/lib/wompi");
  const t = await fetchAcceptanceTokens();
  return { publicKey: wompiPublicKey(), permalinkAcceptance: t.permalinkAcceptance, permalinkPersonalAuth: t.permalinkPersonalAuth };
}

/** Paga la experiencia Premium dentro de la web (tarjeta tokenizada o Nequi). */
export async function pagarPremiumAction(
  claseId: string,
  creditos: number,
  medio: { cardToken: string } | { telefono: string }
): Promise<import("@/lib/experiencias-premium").CobroPremium> {
  const { cobrarExperienciaPremium } = await import("@/lib/experiencias-premium");
  const { userId } = await auth();
  if (!userId) return { ok: false, error: "Crea tu cuenta o inicia sesión para reservar." };
  const user = await currentUser();
  const email = user?.primaryEmailAddress?.emailAddress;
  if (!email) return { ok: false, error: "Tu cuenta no tiene un correo asociado." };
  const nombre = [user?.firstName, user?.lastName].filter(Boolean).join(" ") || email;
  const r = await cobrarExperienciaPremium({
    correo: email,
    nombre,
    ownerRef: userId,
    claseId,
    creditos,
    cardToken: "cardToken" in medio ? medio.cardToken : undefined,
    telefonoNequi: "telefono" in medio ? medio.telefono : undefined,
  });
  if (r.ok) revalidatePath(`/gimnasios`, "layout");
  return r;
}

export async function estadoPagoPremiumAction(referencia: string): Promise<string | null> {
  const { estadoPagoExperiencia } = await import("@/lib/experiencias-premium");
  const user = await currentUser();
  const email = user?.primaryEmailAddress?.emailAddress;
  return email ? estadoPagoExperiencia(referencia, email) : null;
}
