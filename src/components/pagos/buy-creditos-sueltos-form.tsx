"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { buyCreditosSueltos, buyCreditosSueltosNequi, type BuyCreditosSueltosResult } from "@/app/pagos/actions";
import { checkPagoStatus } from "@/app/suscripcion/actions";
import { formatCOP, precioCreditosSueltos, MINIMO_CREDITOS_SUELTOS } from "@/lib/credits-pricing";
import CardFields from "./card-fields";
import CantidadCreditosSueltos from "./cantidad-creditos-sueltos";
import { MetodoPagoToggle, NequiFields, type MetodoPago } from "./metodo-pago";
import ApprovedModal from "./approved-modal";
import { getDictionary } from "@/lib/i18n/dictionaries";
import type { Locale } from "@/lib/i18n/locale";

function wompiApiBase(publicKey: string): string {
  return publicKey.startsWith("pub_prod_")
    ? "https://production.wompi.co/v1"
    : "https://sandbox.wompi.co/v1";
}

export default function BuyCreditosSueltosForm({
  publicKey,
  permalinkAcceptance,
  permalinkPersonalAuth,
  locale,
  cantidadInicial,
}: {
  publicKey: string;
  permalinkAcceptance: string;
  permalinkPersonalAuth: string;
  locale: Locale;
  cantidadInicial: number;
}) {
  const t = getDictionary(locale).pagos;
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<number | null>(null);
  const [pending, setPending] = useState<false | "tarjeta" | "nequi">(false);
  const submittingRef = useRef(false);
  const [submitting, setSubmitting] = useState(false);

  const [cantidad, setCantidad] = useState(Math.max(MINIMO_CREDITOS_SUELTOS, cantidadInicial));
  const precio = precioCreditosSueltos(cantidad);

  const [number, setNumber] = useState("");
  const [expMonth, setExpMonth] = useState("");
  const [expYear, setExpYear] = useState("");
  const [cvc, setCvc] = useState("");
  const [cardHolder, setCardHolder] = useState("");
  const [accepted, setAccepted] = useState(false);
  const [metodo, setMetodo] = useState<MetodoPago>("tarjeta");
  const [telefonoNequi, setTelefonoNequi] = useState("");

  /** Consulta el pago hasta que se apruebe o rechace. Con tarjeta Wompi
   * resuelve en segundos; con Nequi la persona tiene que abrir su app y
   * aprobar, así que se le dan los mismos ~10 minutos que da Nequi antes
   * de caducar la solicitud. */
  async function esperarResultado(result: BuyCreditosSueltosResult, conNequi: boolean) {
    if (result.ok) {
      setSuccess(result.credits);
      return;
    }
    if (!result.pending || !result.reference) {
      setError(result.error);
      return;
    }
    setPending(conNequi ? "nequi" : "tarjeta");
    const reference = result.reference;
    const intentos = conNequi ? 200 : 15;
    const cadaMs = conNequi ? 3000 : 2000;
    for (let intento = 0; intento < intentos; intento++) {
      await new Promise((r) => setTimeout(r, cadaMs));
      const estado = await checkPagoStatus(reference);
      if (estado?.estado === "Aprobado") {
        setPending(false);
        setSuccess(estado.creditos);
        return;
      }
      if (estado?.estado === "Rechazado") {
        setPending(false);
        setError(conNequi ? "El pago en Nequi fue rechazado o no se aprobó. Inténtalo de nuevo." : t.pagoRechazado);
        return;
      }
    }
    setTimeout(() => router.push("/mi-suscripcion"), 2500);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (submittingRef.current) return;
    submittingRef.current = true;
    setSubmitting(true);
    setError(null);

    try {
      if (!accepted) {
        setError(t.debeAceptarTerminos);
        return;
      }

      if (metodo === "nequi") {
        // Pago único: no se vincula la cuenta Nequi (eso es solo para los
        // planes, que cobran cada mes) — ver crearTransaccionNequi.
        startTransition(async () => {
          await esperarResultado(await buyCreditosSueltosNequi(cantidad, telefonoNequi), true);
        });
        return;
      }

      const res = await fetch(`${wompiApiBase(publicKey)}/tokens/cards`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${publicKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          number: number.replace(/\s+/g, ""),
          cvc,
          exp_month: expMonth,
          exp_year: expYear,
          card_holder: cardHolder,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json?.data?.id) {
        setError(json?.error?.messages ? JSON.stringify(json.error.messages) : t.revisaTarjeta);
        return;
      }
      const tokenId: string = json.data.id;

      startTransition(async () => {
        await esperarResultado(await buyCreditosSueltos(cantidad, tokenId), false);
      });
    } catch {
      setError(t.noConectoWompi);
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  }

  if (success !== null) {
    return (
      <ApprovedModal
        title={t.creditosSueltos.compraAprobadaTitle}
        message={t.creditosSueltos.compraAprobadaMessage(success)}
        buttonLabel={t.verMiPerfil}
        onClose={() => router.push("/mi-suscripcion")}
      />
    );
  }

  if (pending === "nequi") {
    return (
      <p className="rounded-2xl bg-move-lime/40 p-6 font-heading text-sm font-semibold text-move-green">
        📲 Te enviamos el pago a tu app de Nequi. Ábrela, toca la campanita de Notificaciones y aprueba el pago de UNIQUE. Tienes 10 minutos — te esperamos aquí…
      </p>
    );
  }

  if (pending) {
    return (
      <p className="rounded-2xl border border-move-green/10 bg-white p-6 font-body text-sm font-medium text-move-green">
        {t.pagoEnProceso}
      </p>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4 rounded-2xl border border-move-green/10 bg-white p-6">
      <CantidadCreditosSueltos cantidad={cantidad} setCantidad={setCantidad} t={t.creditosSueltos} />

      <MetodoPagoToggle metodo={metodo} setMetodo={setMetodo} />

      {metodo === "nequi" ? (
        <NequiFields
          telefono={telefonoNequi}
          setTelefono={setTelefonoNequi}
          esperando={false}
          ayuda="Te llegará una notificación a tu app de Nequi para aprobar este pago. Es un pago único: no se vincula tu cuenta."
          accepted={accepted}
          setAccepted={setAccepted}
          permalinkAcceptance={permalinkAcceptance}
          permalinkPersonalAuth={permalinkPersonalAuth}
          t={t.cardFields}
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
        permalinkAcceptance={permalinkAcceptance}
        permalinkPersonalAuth={permalinkPersonalAuth}
        t={t.cardFields}
      />
      )}

      {error && <p className="font-body text-sm text-move-coral">{error}</p>}

      <button
        type="submit"
        disabled={isPending || submitting}
        className="w-full rounded-full bg-move-coral px-6 py-3 font-heading text-sm font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-50"
      >
        {isPending || submitting ? t.procesando : t.creditosSueltos.comprarPorPrecio(formatCOP(precio))}
      </button>
    </form>
  );
}
