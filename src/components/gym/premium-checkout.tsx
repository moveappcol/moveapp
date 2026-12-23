"use client";

import { useEffect, useState, useTransition } from "react";
import Link from "next/link";
import { Show } from "@clerk/nextjs";
import { cotizarPremiumAction, iniciarPagoPremiumAction } from "@/app/gimnasios/[id]/actions";
import type { CotizacionPremium } from "@/lib/experiencias-premium";
import type { Clase } from "@/lib/classes";

const cop = (n: number) => `$${Math.round(n).toLocaleString("es-CO")}`;

/** Reserva de una experiencia Premium: siempre muestra los dos precios
 * (público y Comunidad UNIQUE) para que se vea el beneficio del plan; con
 * plan, deja elegir cuántos créditos usar y paga el resto en Wompi. */
export default function PremiumCheckout({ clase }: { clase: Clase }) {
  const [cot, setCot] = useState<CotizacionPremium | null>(null);
  const [creditos, setCreditos] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  useEffect(() => {
    cotizarPremiumAction(clase.id).then((r) => {
      if (r.ok) {
        setCot(r.cotizacion);
        setCreditos(r.cotizacion.maxCreditos);
      } else setError(r.error);
    });
  }, [clase.id]);

  const publico = cot?.precioPublico ?? clase.precioPublico ?? 0;
  const comunidad = cot?.precioComunidad ?? clase.precioComunidad ?? 0;
  const valorCredito = cot?.valorCredito ?? 8000;
  const precio = cot?.esComunidad ? comunidad : publico;
  const plata = precio - creditos * valorCredito;

  function pagar() {
    setError(null);
    start(async () => {
      const r = await iniciarPagoPremiumAction(clase.id, creditos);
      if (r.ok) window.location.href = r.url;
      else setError(r.error);
    });
  }

  return (
    <div className="rounded-2xl border border-move-green/10 p-4">
      <div className="divide-y divide-move-green/10 text-sm">
        <div className="flex items-baseline justify-between py-1.5 text-move-green/60">
          <span>Precio público general</span>
          <b className="font-heading text-base text-move-green tabular-nums">{cop(publico)}</b>
        </div>
        <div className="flex items-baseline justify-between py-1.5 font-semibold text-move-green">
          <span>Precio Comunidad UNIQUE</span>
          <b className="font-heading text-xl tabular-nums">{cop(comunidad)}</b>
        </div>
      </div>

      <Show when="signed-out">
        <p className="mt-3 font-body text-sm text-move-green/70">
          Crea tu cuenta para reservar. Con un plan UNIQUE pagas {cop(comunidad)} y puedes usar tus créditos.
        </p>
        <Link
          href="/crear-cuenta"
          className="mt-3 inline-block rounded-full bg-move-coral px-5 py-2.5 font-heading text-sm font-semibold text-white"
        >
          Crear cuenta y reservar
        </Link>
      </Show>

      <Show when="signed-in">
        {!cot && !error && <p className="mt-3 font-body text-sm text-move-green/50">Calculando tu precio…</p>}

        {cot && cot.esComunidad && cot.maxCreditos > 0 && (
          <div className="mt-3 rounded-2xl bg-move-lime/30 p-3">
            <p className="font-heading text-sm font-bold text-move-green">¿Cuántos créditos quieres usar?</p>
            <p className="text-xs text-move-green/70">
              Máximo puedes usar {cot.maxCreditos} {cot.maxCreditos === 1 ? "crédito" : "créditos"} en esta experiencia.
            </p>
            <input
              type="range"
              min={0}
              max={cot.maxCreditos}
              value={creditos}
              onChange={(e) => setCreditos(Number(e.target.value))}
              className="mt-2 w-full accent-move-coral"
              aria-label="Créditos a usar"
            />
            <div className="flex justify-between text-[11px] text-move-green/50">
              <span>0</span>
              <span>Máximo {cot.maxCreditos}</span>
            </div>
            <div className="mt-2 grid grid-cols-[1fr_auto_1fr] items-center text-center text-move-green">
              <div>
                <p className="font-heading text-xl font-extrabold tabular-nums">{creditos}</p>
                <p className="text-[11px] text-move-green/50">{creditos === 1 ? "crédito" : "créditos"}</p>
              </div>
              <span className="font-heading font-bold text-move-green/40">+</span>
              <div>
                <p className="font-heading text-xl font-extrabold tabular-nums">{cop(plata)}</p>
                <p className="text-[11px] text-move-green/50">en plata</p>
              </div>
            </div>
          </div>
        )}

        {cot && cot.esComunidad && (
          <div className="mt-3 rounded-2xl bg-move-green p-4 text-sm text-white">
            <div className="flex justify-between">
              <span className="text-white/70">Precio público general</span>
              <span className="tabular-nums">{cop(publico)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-white/70">Descuento Comunidad UNIQUE</span>
              <span className="font-bold text-move-lime tabular-nums">−{cop(publico - comunidad)}</span>
            </div>
            {creditos > 0 && (
              <div className="flex justify-between">
                <span className="text-white/70">Pagas con {creditos} {creditos === 1 ? "crédito" : "créditos"}</span>
                <span className="tabular-nums">−{cop(creditos * valorCredito)}</span>
              </div>
            )}
            <div className="mt-1.5 flex justify-between border-t border-white/15 pt-1.5 font-bold">
              <span>Pagas en plata</span>
              <span className="tabular-nums">{cop(plata)}</span>
            </div>
          </div>
        )}

        {cot && !cot.esComunidad && (
          <p className="mt-3 font-body text-sm text-move-green/70">
            Con un plan UNIQUE pagarías {cop(comunidad)} y podrías usar tus créditos.{" "}
            <Link href="/planes" className="font-semibold text-move-coral underline">
              Ver planes
            </Link>
          </p>
        )}

        {cot && (
          <button
            type="button"
            onClick={pagar}
            disabled={pending}
            className="mt-3 w-full rounded-full bg-move-coral px-5 py-3 font-heading text-sm font-bold text-white transition-opacity hover:opacity-90 disabled:opacity-60"
          >
            {pending ? "Abriendo el pago…" : creditos > 0 ? `Pagar ${creditos} ${creditos === 1 ? "crédito" : "créditos"} + ${cop(plata)}` : `Pagar ${cop(plata)}`}
          </button>
        )}
        {cot && (
          <p className="mt-2 text-center text-[11px] text-move-green/50">
            Puedes cancelar hasta 5 días antes y te devolvemos todo.
          </p>
        )}
      </Show>

      {error && <p className="mt-3 font-body text-sm text-move-coral">{error}</p>}
    </div>
  );
}
