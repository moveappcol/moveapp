"use client";

import { useEffect, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Show } from "@clerk/nextjs";
import {
  cotizarPremiumAction,
  configPagoPremiumAction,
  pagarPremiumAction,
  estadoPagoPremiumAction,
} from "@/app/gimnasios/[id]/actions";
import CardFields from "@/components/pagos/card-fields";
import { MetodoPagoToggle, NequiFields, type MetodoPago } from "@/components/pagos/metodo-pago";
import ApprovedModal from "@/components/pagos/approved-modal";
import { getDictionary } from "@/lib/i18n/dictionaries";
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
  const router = useRouter();
  const tp = getDictionary("es").pagos;
  // Formulario de pago (mismo de planes y créditos sueltos)
  const [pagoAbierto, setPagoAbierto] = useState(false);
  const [config, setConfig] = useState<{ publicKey: string; permalinkAcceptance: string; permalinkPersonalAuth: string } | null>(null);
  const [metodo, setMetodo] = useState<MetodoPago>("tarjeta");
  const [number, setNumber] = useState("");
  const [cardHolder, setCardHolder] = useState("");
  const [expMonth, setExpMonth] = useState("");
  const [expYear, setExpYear] = useState("");
  const [cvc, setCvc] = useState("");
  const [accepted, setAccepted] = useState(false);
  const [telefono, setTelefono] = useState("");
  const [esperandoNequi, setEsperandoNequi] = useState(false);
  const [confirmado, setConfirmado] = useState(false);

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

  function abrirPago() {
    setError(null);
    setPagoAbierto(true);
    if (!config) configPagoPremiumAction().then(setConfig).catch(() => setError(tp.noConectoWompi));
  }

  async function esperar(referencia: string) {
    setEsperandoNequi(true);
    for (let i = 0; i < 200; i++) {
      await new Promise((r) => setTimeout(r, 3000));
      const estado = await estadoPagoPremiumAction(referencia).catch(() => null);
      if (estado === "Aprobado") {
        setEsperandoNequi(false);
        setConfirmado(true);
        return;
      }
      if (estado === "Rechazado") {
        setEsperandoNequi(false);
        setError("El pago no se aprobó. No se cobró nada ni se usaron tus créditos.");
        return;
      }
    }
    setEsperandoNequi(false);
    setError("Todavía no vemos la aprobación. Si ya pagaste, tu cupo aparecerá en unos minutos en Mis reservas.");
  }

  function pagar(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!accepted) return setError(tp.debeAceptarTerminos);
    if (!config) return setError(tp.noConectoWompi);
    start(async () => {
      let medio: { cardToken: string } | { telefono: string };
      if (metodo === "nequi") medio = { telefono };
      else {
        const base = config.publicKey.startsWith("pub_prod_") ? "https://production.wompi.co/v1" : "https://sandbox.wompi.co/v1";
        const res = await fetch(`${base}/tokens/cards`, {
          method: "POST",
          headers: { Authorization: `Bearer ${config.publicKey}`, "Content-Type": "application/json" },
          body: JSON.stringify({ number: number.replace(/\s+/g, ""), cvc, exp_month: expMonth, exp_year: expYear, card_holder: cardHolder }),
        }).catch(() => null);
        const json = res ? await res.json().catch(() => null) : null;
        if (!res?.ok || !json?.data?.id) return setError(tp.revisaTarjeta);
        medio = { cardToken: json.data.id };
      }
      const r = await pagarPremiumAction(clase.id, creditos, medio);
      if (r.ok) setConfirmado(true);
      else if (r.pending && r.referencia) await esperar(r.referencia);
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

        {cot && !pagoAbierto && (
          <button
            type="button"
            onClick={abrirPago}
            className="mt-3 w-full rounded-full bg-move-coral px-5 py-3 font-heading text-sm font-bold text-white transition-opacity hover:opacity-90"
          >
            {creditos > 0 ? `Pagar ${creditos} ${creditos === 1 ? "crédito" : "créditos"} + ${cop(plata)}` : `Pagar ${cop(plata)}`}
          </button>
        )}
        {cot && pagoAbierto && (
          <form onSubmit={pagar} className="mt-4 space-y-4">
            <MetodoPagoToggle metodo={metodo} setMetodo={setMetodo} />
            {metodo === "nequi" ? (
              <NequiFields
                telefono={telefono}
                setTelefono={setTelefono}
                esperando={esperandoNequi}
                ayuda="Te llegará una notificación a tu app de Nequi para aprobar este pago. Es un pago único: no se vincula tu cuenta."
                accepted={accepted}
                setAccepted={setAccepted}
                permalinkAcceptance={config?.permalinkAcceptance ?? ""}
                permalinkPersonalAuth={config?.permalinkPersonalAuth ?? ""}
                t={tp.cardFields}
              />
            ) : (
              <CardFields
                number={number}
                setNumber={setNumber}
                cardHolder={cardHolder}
                setCardHolder={setCardHolder}
                expMonth={expMonth}
                setExpMonth={setExpMonth}
                expYear={expYear}
                setExpYear={setExpYear}
                cvc={cvc}
                setCvc={setCvc}
                accepted={accepted}
                setAccepted={setAccepted}
                permalinkAcceptance={config?.permalinkAcceptance ?? ""}
                permalinkPersonalAuth={config?.permalinkPersonalAuth ?? ""}
                t={tp.cardFields}
              />
            )}
            {esperandoNequi && (
              <p className="rounded-2xl bg-move-lime/40 p-4 font-heading text-sm font-semibold text-move-green">
                📲 Te enviamos el pago a tu app de Nequi. Ábrela y aprueba el pago de UNIQUE. Tienes 10 minutos — te esperamos aquí…
              </p>
            )}
            <button
              type="submit"
              disabled={pending || !config}
              className="w-full rounded-full bg-move-coral px-5 py-3 font-heading text-sm font-bold text-white transition-opacity hover:opacity-90 disabled:opacity-60"
            >
              {pending ? tp.procesando : creditos > 0 ? `Pagar ${creditos} ${creditos === 1 ? "crédito" : "créditos"} + ${cop(plata)}` : `Pagar ${cop(plata)}`}
            </button>
          </form>
        )}
        {confirmado && (
          <ApprovedModal
            title="¡Tu cupo está confirmado! 🎉"
            message="Te mandamos la confirmación a tu correo. Unos días antes te escribimos con el punto de encuentro, la hora exacta y qué llevar."
            buttonLabel="Ver mis reservas"
            onClose={() => router.push("/mis-reservas")}
          />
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
