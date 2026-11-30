"use client";

import { formatCOP, precioCreditosSueltos, MINIMO_CREDITOS_SUELTOS } from "@/lib/credits-pricing";
import type { Dictionary } from "@/lib/i18n/dictionaries";

/** Selector de cuántos créditos sueltos comprar, con el total al lado — lo
 * usan el formulario de pago y el paso previo para quien todavía no ha
 * iniciado sesión (ver /creditos-sueltos). */
export default function CantidadCreditosSueltos({
  cantidad,
  setCantidad,
  t,
}: {
  cantidad: number;
  setCantidad: (cantidad: number) => void;
  t: Dictionary["pagos"]["creditosSueltos"];
}) {
  return (
    <label className="block">
      <span className="font-heading text-sm font-medium text-move-green">{t.cantidadLabel}</span>
      <div className="mt-2 flex items-center gap-3">
        <button
          type="button"
          onClick={() => setCantidad(Math.max(MINIMO_CREDITOS_SUELTOS, cantidad - 1))}
          disabled={cantidad <= MINIMO_CREDITOS_SUELTOS}
          className="flex h-10 w-10 items-center justify-center rounded-full border border-move-green/20 font-heading text-lg font-semibold text-move-green transition-colors hover:border-move-green disabled:opacity-40"
        >
          −
        </button>
        <span className="w-10 text-center font-heading text-lg font-bold text-move-green">{cantidad}</span>
        <button
          type="button"
          onClick={() => setCantidad(cantidad + 1)}
          className="flex h-10 w-10 items-center justify-center rounded-full border border-move-green/20 font-heading text-lg font-semibold text-move-green transition-colors hover:border-move-green"
        >
          +
        </button>
        <span className="font-heading text-lg font-bold text-move-coral">
          {t.total(formatCOP(precioCreditosSueltos(cantidad)))}
        </span>
      </div>
    </label>
  );
}
