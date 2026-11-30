"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { MINIMO_CREDITOS_SUELTOS } from "@/lib/credits-pricing";
import CantidadCreditosSueltos from "./cantidad-creditos-sueltos";
import { getDictionary } from "@/lib/i18n/dictionaries";
import type { Locale } from "@/lib/i18n/locale";

/** Primer paso de la compra de créditos sueltos para quien no ha iniciado
 * sesión: elige cuántos y, al seguir al pago, crea su cuenta (o inicia
 * sesión). Clerk lo devuelve a /creditos-sueltos con la misma cantidad
 * (redirect_url), y si le falta completar el perfil, /completar-perfil
 * también vuelve ahí (ver requireCompleteProfileIfSignedIn). */
export default function ElegirCreditosSueltos({
  cantidadInicial,
  locale,
}: {
  cantidadInicial: number;
  locale: Locale;
}) {
  const t = getDictionary(locale).pagos.creditosSueltos;
  const router = useRouter();
  const [cantidad, setCantidad] = useState(Math.max(MINIMO_CREDITOS_SUELTOS, cantidadInicial));

  function seguir(ruta: "/crear-cuenta" | "/iniciar-sesion") {
    const volver = `${window.location.origin}/creditos-sueltos?cantidad=${cantidad}`;
    router.push(`${ruta}?redirect_url=${encodeURIComponent(volver)}`);
  }

  return (
    <div className="space-y-4 rounded-2xl border border-move-green/10 bg-white p-6">
      <CantidadCreditosSueltos cantidad={cantidad} setCantidad={setCantidad} t={t} />
      <p className="font-body text-sm text-move-green/70">{t.cuentaAlPagar}</p>
      <button
        type="button"
        onClick={() => seguir("/crear-cuenta")}
        className="w-full rounded-full bg-move-coral px-6 py-3 font-heading text-sm font-semibold text-white transition-opacity hover:opacity-90"
      >
        {t.continuarAlPago}
      </button>
      <button
        type="button"
        onClick={() => seguir("/iniciar-sesion")}
        className="w-full font-heading text-sm font-semibold text-move-green hover:underline"
      >
        {t.yaTengoCuenta}
      </button>
    </div>
  );
}
