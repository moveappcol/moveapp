"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  subscribeToPlan,
  applyCoupon,
  redeemFreeCoupon,
  checkCodigoReferido,
  checkPagoStatus,
  type CouponPreview,
} from "@/app/suscripcion/actions";
import { formatCOP } from "@/lib/credits-pricing";
import CardFields from "./card-fields";
import ApprovedModal from "./approved-modal";
import InicioPlanPicker, { formatInicio } from "./inicio-plan-picker";
import { preventaAbierta } from "@/lib/preventa-enero";
import SubscribeTracker from "@/components/analytics/subscribe-tracker";
import { getDictionary } from "@/lib/i18n/dictionaries";
import type { Locale } from "@/lib/i18n/locale";

function wompiApiBase(publicKey: string): string {
  return publicKey.startsWith("pub_prod_")
    ? "https://production.wompi.co/v1"
    : "https://sandbox.wompi.co/v1";
}

type CouponState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "invalid"; error: string }
  | { status: "valid-descuento"; descuentoPorcentaje: number; fechaInicio?: string }
  | { status: "valid-gratis"; creditos: number }
  | { status: "valid-extra"; creditos: number };

type ReferidoState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "invalid"; error: string }
  | { status: "valid"; esInfluencer: boolean };

function formatFechaLarga(fechaISO: string, locale: Locale): string {
  return new Date(`${fechaISO}T00:00:00`).toLocaleDateString(locale === "en" ? "en-US" : "es-CO", {
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}

export default function SubscribeForm({
  planId,
  planPrice,
  publicKey,
  permalinkAcceptance,
  permalinkPersonalAuth,
  initialCouponCode,
  locale,
}: {
  planId: string;
  planPrice: number;
  publicKey: string;
  permalinkAcceptance: string;
  permalinkPersonalAuth: string;
  /** Cupón que se intenta aplicar solo al cargar, sin que la persona escriba
   * nada (ej. la promo UNIQUE1 por defecto). Si ya no está activo en
   * Airtable, se falla en silencio y el campo queda vacío — no tiene
   * sentido mostrar un error por un cupón que nadie escribió a mano. */
  initialCouponCode?: string;
  locale: Locale;
}) {
  // t se calcula acá (no llega como prop) porque dict.pagos tiene valores
  // función (cuponAplicadoDescuento, suscribirmePorPrecio, etc.) que React
  // no puede serializar al cruzar de un Server Component a este Client
  // Component — ver la misma nota en class-list.tsx.
  const t = getDictionary(locale).pagos;
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<number | null>(null);
  const [pending, setPending] = useState(false);
  // Guarda de reentrada contra doble clic/doble tap: `isPending` (de
  // useTransition) solo se activa una vez llamamos a subscribeToPlan, pero
  // antes de eso hay un round-trip real a Wompi (tokenizar la tarjeta) sin
  // ninguna protección — un segundo tap en esa ventana disparaba un cobro y
  // un abono de créditos duplicados. El ref frena eso de una, sin esperar
  // al siguiente render.
  const submittingRef = useRef(false);
  const [submitting, setSubmitting] = useState(false);

  const [number, setNumber] = useState("");
  const [expMonth, setExpMonth] = useState("");
  const [expYear, setExpYear] = useState("");
  const [cvc, setCvc] = useState("");
  const [cardHolder, setCardHolder] = useState("");
  const [accepted, setAccepted] = useState(false);
  // Medio de pago para el cobro mensual: tarjeta o Nequi (los dos únicos
  // que Wompi deja guardar como fuente de pago recurrente).
  const [metodo, setMetodo] = useState<"tarjeta" | "nequi">("tarjeta");
  const [telefonoNequi, setTelefonoNequi] = useState("");
  const [esperandoNequi, setEsperandoNequi] = useState(false);

  const [couponInput, setCouponInput] = useState(initialCouponCode ?? "");
  const [couponCode, setCouponCode] = useState<string | null>(null);
  const [coupon, setCoupon] = useState<CouponState>({ status: "idle" });
  const [codigoReferidoInput, setCodigoReferidoInput] = useState("");
  const [referido, setReferido] = useState<ReferidoState>({ status: "idle" });
  // Preventa de enero: null = empieza hoy.
  const [preventa] = useState(() => preventaAbierta());
  const [inicio, setInicio] = useState<string | null>(null);

  async function tryApplyCoupon(code: string): Promise<CouponPreview> {
    setCoupon({ status: "loading" });
    const result: CouponPreview = await applyCoupon(code);
    if (!result.ok) {
      setCoupon({ status: "invalid", error: result.error });
      setCouponCode(null);
      return result;
    }
    setCouponCode(code);
    if (result.tipo === "Créditos gratis") {
      setCoupon({ status: "valid-gratis", creditos: result.creditos });
    } else if (result.tipo === "Créditos con plan") {
      setCoupon({ status: "valid-extra", creditos: result.creditos });
    } else {
      setCoupon({
        status: "valid-descuento",
        descuentoPorcentaje: result.descuentoPorcentaje,
        fechaInicio: result.fechaInicio,
      });
    }
    return result;
  }

  async function handleApplyCoupon() {
    if (!couponInput.trim()) return;
    await tryApplyCoupon(couponInput.trim());
  }

  // Aplica el cupón por defecto (ej. UNIQUE1) apenas carga el formulario,
  // sin que la persona tenga que escribirlo. No usa tryApplyCoupon (que
  // marca "loading" de una) para no disparar un setState sincrónico dentro
  // del efecto — si ya no está activo, se deshace en silencio, sin mostrar
  // error por un cupón que nadie escribió a mano.
  useEffect(() => {
    if (!initialCouponCode) return;
    applyCoupon(initialCouponCode).then((result) => {
      if (!result.ok) {
        setCouponInput("");
        return;
      }
      setCouponCode(initialCouponCode);
      if (result.tipo === "Créditos gratis") {
        setCoupon({ status: "valid-gratis", creditos: result.creditos });
      } else if (result.tipo === "Créditos con plan") {
        setCoupon({ status: "valid-extra", creditos: result.creditos });
      } else {
        setCoupon({
          status: "valid-descuento",
          descuentoPorcentaje: result.descuentoPorcentaje,
          fechaInicio: result.fechaInicio,
        });
      }
    });
    // Solo debe correr una vez, al montar.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleValidarReferido() {
    if (!codigoReferidoInput.trim()) return;
    setReferido({ status: "loading" });
    const result = await checkCodigoReferido(codigoReferidoInput.trim());
    if (!result.ok) {
      setReferido({ status: "invalid", error: result.error });
      return;
    }
    setReferido({ status: "valid", esInfluencer: result.esInfluencer });
  }

  function handleRedeemFreeCoupon() {
    if (!couponCode) return;
    setError(null);
    startTransition(async () => {
      const result = await redeemFreeCoupon(couponCode);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setSuccess(result.credits);
    });
  }

  async function tokenizarTarjeta(): Promise<string | null> {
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
      return null;
    }
    return json.data.id as string;
  }

  /** Nequi: se le manda a la persona una solicitud de suscripción a su app
   * de Nequi; cuando la acepta, el token pasa de PENDING a APPROVED y ya se
   * puede guardar como fuente de pago (y cobrarle cada mes sin que tenga
   * que hacer nada). Se espera hasta ~3 minutos a que la acepte. */
  async function tokenizarNequi(): Promise<string | null> {
    const telefono = telefonoNequi.replace(/\D/g, "");
    if (telefono.length !== 10) {
      setError("Escribe el número de celular de tu cuenta Nequi (10 dígitos).");
      return null;
    }
    const res = await fetch(`${wompiApiBase(publicKey)}/tokens/nequi`, {
      method: "POST",
      headers: { Authorization: `Bearer ${publicKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ phone_number: telefono }),
    });
    const json = await res.json();
    const token = json?.data?.id as string | undefined;
    if (!res.ok || !token) {
      setError(json?.error?.messages ? JSON.stringify(json.error.messages) : "No pudimos conectar con Nequi. Revisa el número.");
      return null;
    }
    setEsperandoNequi(true);
    try {
      for (let intento = 0; intento < 60; intento++) {
        await new Promise((r) => setTimeout(r, 3000));
        const estadoRes = await fetch(`${wompiApiBase(publicKey)}/tokens/nequi/${token}`, {
          headers: { Authorization: `Bearer ${publicKey}` },
        });
        const estado = (await estadoRes.json().catch(() => null))?.data?.status as string | undefined;
        if (estado === "APPROVED") return token;
        if (estado && estado !== "PENDING") {
          setError("La solicitud en Nequi fue rechazada o expiró. Inténtalo de nuevo.");
          return null;
        }
      }
      setError("No vimos la aprobación en Nequi a tiempo. Vuelve a intentarlo y acepta la solicitud en tu app.");
      return null;
    } finally {
      setEsperandoNequi(false);
    }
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

      // Si escribió un código pero nunca lo validó (o quedó marcado
      // inválido), se frena acá — antes de tokenizar la tarjeta — para que
      // no pague y descubra después, en silencio, que el código tenía un
      // error de digitación (ver validarCodigoReferido).
      if (codigoReferidoInput.trim() && referido.status !== "valid") {
        setError("Valida el código de referido antes de pagar, o bórralo si no tienes uno.");
        return;
      }

      const tokenId = metodo === "nequi" ? await tokenizarNequi() : await tokenizarTarjeta();
      if (!tokenId) return;

      startTransition(async () => {
        const result = await subscribeToPlan(
          planId,
          tokenId,
          (coupon.status === "valid-descuento" || coupon.status === "valid-extra") && couponCode ? couponCode : undefined,
          codigoReferidoInput.trim() || undefined,
          (preventa && inicio) || undefined
        );
        if (!result.ok) {
          if (result.pending && result.reference) {
            setPending(true);
            // Ver el mismo comentario en buy-topup-form.tsx: Wompi resuelve
            // casi siempre en segundos — se consulta antes de mandar a
            // esperar un correo, para no dejar a alguien pensando que su
            // pago "sigue procesando" cuando en realidad ya lo rechazaron.
            const reference = result.reference;
            for (let intento = 0; intento < 15; intento++) {
              await new Promise((r) => setTimeout(r, 2000));
              const estado = await checkPagoStatus(reference);
              if (estado?.estado === "Aprobado") {
                setPending(false);
                setSuccess(estado.creditos);
                return;
              }
              if (estado?.estado === "Rechazado") {
                setPending(false);
                setError(t.pagoRechazado);
                return;
              }
            }
            setTimeout(() => router.push("/mi-suscripcion"), 2500);
            return;
          }
          setError(result.error);
          return;
        }
        setSuccess(result.credits);
      });
    } catch {
      setError(t.noConectoWompi);
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  }

  const discountedPrice =
    coupon.status === "valid-descuento" ? Math.round(planPrice * (1 - coupon.descuentoPorcentaje / 100)) : null;

  if (success !== null) {
    return (
      <>
        {/* Solo cuenta como "Subscribe" si de verdad se cobró una tarjeta —
            reclamar créditos gratis (coupon.status "valid-gratis") no crea
            ninguna suscripción, ver el comentario en redeemFreeCoupon. */}
        {coupon.status !== "valid-gratis" && (
          <SubscribeTracker value={discountedPrice ?? planPrice} planId={planId} />
        )}
        <ApprovedModal
          title={t.subscribe.suscripcionAprobadaTitle}
          message={
            preventa && inicio
              ? `Tu plan empieza el ${formatInicio(inicio)}. Ese día te llegan tus créditos y tu siguiente cobro es un mes después.`
              : t.subscribe.suscripcionAprobadaMessage
          }
          buttonLabel={t.verMiPerfil}
          onClose={() => router.push("/mi-suscripcion")}
        />
      </>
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
    <div className="space-y-4">
      <div className="rounded-2xl border border-move-green/10 bg-white p-6">
        <label className="block">
          <span className="font-heading text-sm font-medium text-move-green">{t.subscribe.tienesCupon}</span>
          <div className="mt-2 flex gap-2">
            <input
              type="text"
              value={couponInput}
              onChange={(e) => {
                setCouponInput(e.target.value);
                setCoupon({ status: "idle" });
                setCouponCode(null);
              }}
              placeholder={t.subscribe.codigoCupon}
              className="w-full rounded-xl border border-move-green/20 px-4 py-3 font-body text-move-green outline-none focus:border-move-coral"
            />
            <button
              type="button"
              onClick={handleApplyCoupon}
              disabled={coupon.status === "loading" || !couponInput.trim()}
              className="whitespace-nowrap rounded-xl border border-move-green/20 px-4 py-3 font-heading text-sm font-semibold text-move-green transition-colors hover:border-move-green disabled:opacity-50"
            >
              {coupon.status === "loading" ? t.subscribe.validando : t.subscribe.aplicar}
            </button>
          </div>
        </label>

        {coupon.status === "invalid" && (
          <p className="mt-2 font-body text-sm text-move-coral">{coupon.error}</p>
        )}
        {coupon.status === "valid-descuento" && (
          <p className="mt-2 font-body text-sm font-medium text-move-green">
            {t.subscribe.cuponAplicadoDescuento(
              coupon.descuentoPorcentaje,
              formatCOP(discountedPrice ?? planPrice),
              formatCOP(planPrice)
            )}
            {coupon.fechaInicio && (
              <>
                {" "}
                {t.subscribe.seCobraHoyBefore}{" "}
                <strong>{formatFechaLarga(coupon.fechaInicio, locale)}</strong>{" "}
                {t.subscribe.seCobraHoyAfter}
              </>
            )}
          </p>
        )}
        {coupon.status === "valid-extra" && (
          <p className="mt-2 font-body text-sm font-medium text-move-green">
            {t.subscribe.cuponAplicadoExtra(coupon.creditos)}
          </p>
        )}
        {coupon.status === "valid-gratis" && (
          <p className="mt-2 font-body text-sm font-medium text-move-green">
            {t.subscribe.cuponAplicadoGratis(coupon.creditos)}
          </p>
        )}
      </div>

      {preventa && coupon.status !== "valid-gratis" && <InicioPlanPicker inicio={inicio} setInicio={setInicio} />}

      {coupon.status === "valid-gratis" ? (
        <div className="space-y-4 rounded-2xl border border-move-green/10 bg-white p-6">
          {error && <p className="font-body text-sm text-move-coral">{error}</p>}
          <button
            type="button"
            onClick={handleRedeemFreeCoupon}
            disabled={isPending}
            className="w-full rounded-full bg-move-coral px-6 py-3 font-heading text-sm font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            {isPending ? t.procesando : t.subscribe.reclamarCreditosGratis(coupon.creditos)}
          </button>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-4 rounded-2xl border border-move-green/10 bg-white p-6">
          <div className="grid grid-cols-2 gap-2 rounded-full bg-move-green/5 p-1">
            {(["tarjeta", "nequi"] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setMetodo(m)}
                className={`rounded-full px-4 py-2 font-heading text-sm font-semibold transition-colors ${
                  metodo === m ? "bg-move-green text-white" : "text-move-green/70"
                }`}
              >
                {m === "tarjeta" ? "Tarjeta" : "Nequi"}
              </button>
            ))}
          </div>

          {metodo === "nequi" ? (
            <div className="space-y-4">
              <label className="block">
                <span className="font-heading text-sm font-medium text-move-green">Celular de tu cuenta Nequi</span>
                <input
                  type="tel"
                  inputMode="numeric"
                  required
                  maxLength={13}
                  value={telefonoNequi}
                  onChange={(e) => setTelefonoNequi(e.target.value)}
                  placeholder="300 123 4567"
                  className="mt-2 w-full rounded-xl border border-move-green/20 px-4 py-3 font-body text-move-green outline-none focus:border-move-coral"
                />
                <span className="mt-1 block font-body text-xs text-move-green/60">
                  Te llegará una solicitud a tu app de Nequi para autorizar el pago mensual de tu plan. Acéptala para terminar.
                </span>
              </label>
              {esperandoNequi && (
                <p className="rounded-xl bg-move-lime/40 px-4 py-3 font-heading text-sm font-semibold text-move-green">
                  📲 Abre tu app de Nequi y acepta la solicitud de UNIQUE. Te esperamos aquí…
                </p>
              )}
              <label className="flex items-start gap-2 font-body text-xs text-move-green/70">
                <input type="checkbox" checked={accepted} onChange={(e) => setAccepted(e.target.checked)} className="mt-0.5" />
                <span>
                  {t.cardFields.aceptoBefore}{" "}
                  <a href={permalinkAcceptance} target="_blank" rel="noopener noreferrer" className="underline">
                    {t.cardFields.terminos}
                  </a>{" "}
                  {t.cardFields.aceptoMiddle}{" "}
                  <a href={permalinkPersonalAuth} target="_blank" rel="noopener noreferrer" className="underline">
                    {t.cardFields.autorizacion}
                  </a>{" "}
                  {t.cardFields.aceptoAfter}
                </span>
              </label>
            </div>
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

          <label className="block">
            <span className="font-heading text-sm font-medium text-move-green">
              ¿Alguien te refirió? (opcional)
            </span>
            <div className="mt-1 flex gap-2">
              <input
                type="text"
                value={codigoReferidoInput}
                onChange={(e) => {
                  setCodigoReferidoInput(e.target.value);
                  setReferido({ status: "idle" });
                }}
                placeholder="Código de referido"
                className="w-full rounded-xl border border-move-green/20 px-4 py-3 font-body text-move-green outline-none focus:border-move-coral"
              />
              <button
                type="button"
                onClick={handleValidarReferido}
                disabled={referido.status === "loading" || !codigoReferidoInput.trim()}
                className="whitespace-nowrap rounded-xl border border-move-green/20 px-4 py-3 font-heading text-sm font-semibold text-move-green transition-colors hover:border-move-green disabled:opacity-50"
              >
                {referido.status === "loading" ? "Validando..." : "Validar"}
              </button>
            </div>
            {referido.status === "invalid" && (
              <p className="mt-2 font-body text-sm text-move-coral">{referido.error}</p>
            )}
            {referido.status === "valid" && (
              <p className="mt-2 font-body text-sm font-medium text-move-green">
                {referido.esInfluencer
                  ? "Código válido — tú y quien te refirió ganan 5 créditos cada uno ✓"
                  : "Código válido ✓"}
              </p>
            )}
          </label>

          {error && <p className="font-body text-sm text-move-coral">{error}</p>}

          <button
            type="submit"
            disabled={isPending || submitting}
            className="w-full rounded-full bg-move-coral px-6 py-3 font-heading text-sm font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            {isPending || submitting
              ? t.procesando
              : discountedPrice !== null
                ? t.subscribe.suscribirmePorPrecio(formatCOP(discountedPrice))
                : t.subscribe.suscribirme}
          </button>
        </form>
      )}
    </div>
  );
}
