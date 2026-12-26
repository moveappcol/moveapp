"use client";

import { useActionState, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { Show } from "@clerk/nextjs";
import { bookClass } from "@/app/gimnasios/[id]/actions";
import { precioEfectivo, type Clase } from "@/lib/classes";
import { DAY_KEY_FORMATTER, semanaActual, formatHora, formatFechaLarga, claseYaPaso } from "@/lib/dias";
import type { BookingResult } from "@/lib/reservations";
import { cierreEnFecha, diaDeRegreso, type CierreGimnasio } from "@/lib/cierres";
import type { Dictionary } from "@/lib/i18n/dictionaries";
import { getDictionary } from "@/lib/i18n/dictionaries";
import type { Locale } from "@/lib/i18n/locale";
import WaitlistForm from "./waitlist-form";
import PhotoGallery from "./photo-gallery";
import PremiumCheckout from "./premium-checkout";

type T = Dictionary["gimnasio"];

function ConfirmModal({
  remainingCredits,
  onClose,
  t,
}: {
  remainingCredits: number;
  onClose: () => void;
  t: T;
}) {
  return createPortal(
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-move-green/45 px-6">
      <div className="w-full max-w-sm rounded-2xl bg-white p-7 text-center shadow-xl">
        <span className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-move-green">
          <svg viewBox="0 0 24 24" className="h-5 w-5 fill-none stroke-white stroke-[3]">
            <path d="M5 13l4 4L19 7" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </span>
        <p className="mt-3 font-heading text-lg font-bold text-move-green">{t.reservaConfirmada}</p>
        <p className="mt-1 font-body text-sm text-move-green/70">
          {t.creditosRestantes(remainingCredits)}
        </p>
        <button
          type="button"
          onClick={onClose}
          className="mt-5 w-full rounded-full bg-move-coral px-5 py-2.5 font-heading text-sm font-semibold text-white transition-opacity hover:opacity-90"
        >
          {t.listo}
        </button>
      </div>
    </div>,
    document.body
  );
}

function ConfirmBeforeBookModal({
  claseName,
  credits,
  conPaseGratis = false,
  onCancel,
  onConfirm,
  t,
}: {
  claseName: string;
  credits: number;
  conPaseGratis?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
  t: T;
}) {
  return createPortal(
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-move-green/45 px-6">
      <div className="w-full max-w-sm rounded-2xl bg-white p-7 text-center shadow-xl">
        <p className="font-heading text-lg font-bold text-move-green">{t.confirmarReservaTitulo}</p>
        <p className="mt-1 font-body text-sm text-move-green/70">
          {conPaseGratis ? `Vas a reservar ${claseName} con tu clase gratis del challenge 🎁 — no se descuentan créditos.` : t.confirmarReservaTexto(claseName, credits)}
        </p>
        <div className="mt-5 flex gap-3">
          <button
            type="button"
            onClick={onCancel}
            className="flex-1 rounded-full border border-move-green/20 px-5 py-2.5 font-heading text-sm font-semibold text-move-green transition-opacity hover:opacity-80"
          >
            {t.cancelar}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className="flex-1 rounded-full bg-move-coral px-5 py-2.5 font-heading text-sm font-semibold text-white transition-opacity hover:opacity-90"
          >
            {t.confirmar}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}

export type WaitlistStatusMap = Record<string, { enEspera: boolean; posicion: number | null }>;

function isBookingClosed(fecha: string, cutoffMinutes: number): boolean {
  const minutesUntilClass = (new Date(fecha).getTime() - Date.now()) / (1000 * 60);
  return minutesUntilClass < cutoffMinutes;
}

/** No mostramos el conteo de cupos en ningún otro caso — solo cuando quedan
 * 2 o menos se avisa, sin decir el total. Si ya no queda ninguno, el
 * mensaje de "clase llena" de abajo ya lo cubre. */
function CuposAviso({ cuposDisponibles, t }: { cuposDisponibles: number; t: T }) {
  if (cuposDisponibles <= 0 || cuposDisponibles > 2) return null;

  return (
    <p className="mt-1 font-heading text-sm font-bold uppercase tracking-wide text-red-600">
      {cuposDisponibles === 1 ? t.ultimoCupo : t.ultimos2Cupos}
    </p>
  );
}

function ClaseCard({
  clase,
  gimnasioId,
  waitlistStatus,
  yaReservada,
  bookingCutoffMinutes,
  locale,
  t,
  reservasAbiertas,
  reservasAbrenLabel,
  highlighted,
  fechaCompleta,
  paseGratisVence,
  mostrarFotos,
  creditosUsuario,
}: {
  clase: Clase;
  gimnasioId: string;
  waitlistStatus?: { enEspera: boolean; posicion: number | null };
  yaReservada: boolean;
  bookingCutoffMinutes: number;
  locale: Locale;
  t: T;
  reservasAbiertas: boolean;
  reservasAbrenLabel: string;
  /** true cuando se llegó acá con un link directo a esta clase (ej. desde
   * el explorador "por día" del home) — le pone un aro de color para que
   * sea obvio cuál es, sin tener que volver a buscarla en la lista. */
  highlighted?: boolean;
  /** true en modoPlano (ver ClassList) — ahí no hay un día de referencia
   * implícito (no vive dentro de la ventana de 7 días), así que hay que
   * mostrar el día completo en vez de asumir que ya se sabe cuál es. */
  fechaCompleta?: boolean;
  /** Si tiene un pase de clase gratis del Challenge vigente (y este no es
   * el gimnasio de Experiencias): su fecha de vencimiento, para ofrecerle
   * reservar con él. */
  paseGratisVence?: string | null;
  /** true solo en el gimnasio de Experiencias: ahí cada evento muestra sus
   * propias fotos (campo "Fotos" de la clase en Airtable). */
  mostrarFotos?: boolean;
  /** Créditos de quien tiene la sesión abierta (null si no se sabe). Si no
   * le alcanzan, ve "Comprar" de una vez en vez de reservar y recibir el
   * error. */
  creditosUsuario?: number | null;
}) {
  /* useActionState vive aquí (no en un hijo) a propósito: bookClass() hace
   * revalidatePath, y ese revalidate llega en la MISMA transición en la que
   * se resuelve el estado de la acción — si el formulario estuviera en un
   * componente separado, ese componente se desmontaría (yaReservada pasa a
   * true) antes de que su propio useEffect llegara a avisar del éxito.
   * ClaseCard nunca se desmonta (misma key en la lista), así que su estado
   * sobrevive al cambio. */
  const bookAction = bookClass.bind(null, gimnasioId, clase.id);
  const [bookState, bookFormAction, isBooking] = useActionState<BookingResult | null, FormData>(
    bookAction,
    null
  );
  const [dismissed, setDismissed] = useState(false);
  const [fotoAbierta, setFotoAbierta] = useState(false);
  const justBooked = bookState?.ok && !dismissed;
  const [showConfirmBeforeBook, setShowConfirmBeforeBook] = useState(false);
  const [usandoPase, setUsandoPase] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);

  return (
    <li
      id={`clase-${clase.id}`}
      className={`rounded-2xl border bg-white p-5 transition-shadow ${
        highlighted ? "border-move-coral ring-2 ring-move-coral/40" : "border-move-green/10"
      }`}
    >
      {/* Experiencias: cada una como un evento, con su foto grande y la fecha encima. */}
      {mostrarFotos && clase.fotos.length > 0 && (
        <button
          type="button"
          onClick={() => setFotoAbierta(true)}
          className="relative -mx-5 -mt-5 mb-4 block aspect-[16/10] w-[calc(100%+2.5rem)] overflow-hidden rounded-t-2xl"
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={clase.fotos[0]} alt={clase.name} className="h-full w-full object-cover" />
          {clase.fecha && (
            <span className="absolute left-3 top-3 rounded-full bg-white px-3 py-1 font-heading text-xs font-bold text-move-green first-letter:uppercase">
              {formatFechaLarga(clase.fecha, locale)}
            </span>
          )}
          {clase.premium ? (
            <span className="absolute right-3 top-3 rounded-full bg-move-coral px-3 py-1 font-heading text-xs font-extrabold uppercase tracking-wider text-white">
              Premium
            </span>
          ) : mostrarFotos ? (
            // Experiencias que se pagan solo con créditos: "de comunidad",
            // para distinguirlas de las Premium (créditos + plata).
            <span className="absolute right-3 top-3 rounded-full bg-move-lime px-3 py-1 font-heading text-xs font-extrabold uppercase tracking-wider text-move-green">
              Comunidad
            </span>
          ) : null}
        </button>
      )}
      {fotoAbierta && (
        <PhotoGallery photos={clase.fotos} fullPhotos={clase.fotosFull} alt={clase.name} abiertaEn={0} onClose={() => setFotoAbierta(false)} soloLightbox />
      )}
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="font-heading text-base font-semibold text-move-green">{clase.name}</p>
          <p className="mt-1 font-body text-sm text-move-green/60 capitalize">
            {clase.fecha
              ? fechaCompleta
                ? `${formatFechaLarga(clase.fecha, locale)} · ${formatHora(clase.fecha, locale)}`
                : formatHora(clase.fecha, locale)
              : t.horaPorConfirmar}
          </p>
          {clase.descripcion && (
            <p className="mt-1 font-body text-sm text-move-green/70">{clase.descripcion}</p>
          )}
          {!clase.proximamente && <CuposAviso cuposDisponibles={clase.cuposDisponibles} t={t} />}
          {mostrarFotos && (
            <div className="mt-2 flex flex-wrap gap-2">
              {clase.premium ? (
                <span className="rounded-full bg-move-coral px-3 py-1 font-heading text-xs font-bold text-white">
                  Premium · créditos + plata
                </span>
              ) : (
                <span className="rounded-full bg-move-lime px-3 py-1 font-heading text-xs font-bold text-move-green">
                  Experiencia de comunidad · con tus créditos
                </span>
              )}
              {!clase.proximamente && !clase.linkExterno && clase.cuposDisponibles > 2 && (
                <span className="rounded-full bg-move-green/5 px-3 py-1 font-heading text-xs font-semibold text-move-green">
                  {t.quedanCupos(clase.cuposDisponibles)}
                </span>
              )}
            </div>
          )}
        </div>
        {/* "Próximamente": se anuncia sin precio todavía (ver proximamente en classes.ts). */}
        {!clase.linkExterno && !clase.proximamente && !clase.premium && (
          <span className="whitespace-nowrap rounded-full bg-move-coral/10 px-3 py-1 font-heading text-xs font-semibold text-move-coral">
            {precioEfectivo(clase) < clase.credits && (
              <span className="mr-1 text-move-green/40 line-through">{clase.credits}</span>
            )}
            {t.credits(precioEfectivo(clase))}
          </span>
        )}
      </div>

      {mostrarFotos && clase.fotos.length > 1 && (
        <div className="mt-4">
          <PhotoGallery photos={clase.fotos.slice(1)} fullPhotos={clase.fotosFull.slice(1)} alt={clase.name} />
        </div>
      )}

      <div className="mt-4">
        {justBooked ? (
          <ConfirmModal
            remainingCredits={bookState.ok ? bookState.remainingCredits : 0}
            onClose={() => setDismissed(true)}
            t={t}
          />
        ) : yaReservada ? (
          <p className="font-body text-sm font-medium text-move-green">{t.yaReservada}</p>
        ) : clase.linkExterno ? (
          <>
            <p className="mb-2 font-body text-sm text-move-green/50">{t.reservarExternoAviso}</p>
            <a
              href={clase.linkExterno}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 rounded-full bg-move-coral px-5 py-2 font-heading text-sm font-semibold text-white transition-opacity hover:opacity-90"
            >
              {t.reservarExterno} ↗
            </a>
          </>
        ) : clase.proximamente ? (
          <>
            <p className="mb-2 font-body text-sm text-move-green/50">{t.proximamenteAviso}</p>
            <Show when="signed-in">
              <WaitlistForm
                gimnasioId={gimnasioId}
                claseId={clase.id}
                initialEnEspera={waitlistStatus?.enEspera ?? false}
                initialPosicion={waitlistStatus?.posicion ?? null}
                t={t.avisame}
              />
            </Show>
            <Show when="signed-out">
              <AvisameSinCuenta gimnasioId={gimnasioId} claseId={clase.id} t={t} />
            </Show>
          </>
        ) : clase.premium && clase.cuposDisponibles <= 0 ? (
          <p className="font-body text-sm text-move-green/50">{t.claseLlena}</p>
        ) : clase.premium && clase.fecha && !isBookingClosed(clase.fecha, bookingCutoffMinutes) ? (
          <PremiumCheckout clase={clase} />
        ) : !reservasAbiertas ? (
          <p className="font-body text-sm text-move-green/50">{t.reservasAbrenEl(reservasAbrenLabel)}</p>
        ) : !clase.fecha ? (
          <p className="font-body text-sm text-move-green/50">{t.sinFechaConfirmada}</p>
        ) : clase.cuposDisponibles <= 0 ? (
          <>
            <p className="mb-2 font-body text-sm text-move-green/50">{t.claseLlena}</p>
            <Show when="signed-in">
              <WaitlistForm
                gimnasioId={gimnasioId}
                claseId={clase.id}
                initialEnEspera={waitlistStatus?.enEspera ?? false}
                initialPosicion={waitlistStatus?.posicion ?? null}
                t={t.waitlist}
              />
            </Show>
            <Show when="signed-out">
              <AvisameSinCuenta gimnasioId={gimnasioId} claseId={clase.id} t={t} />
            </Show>
          </>
        ) : isBookingClosed(clase.fecha, bookingCutoffMinutes) ? (
          <p className="font-body text-sm text-move-green/50">{t.reservasCerraron}</p>
        ) : (
          <>
            <Show when="signed-in">
              {creditosUsuario != null && !paseGratisVence && creditosUsuario < precioEfectivo(clase) ? (
                <ComprarSinCreditos
                  gimnasioId={gimnasioId}
                  claseId={clase.id}
                  tienes={creditosUsuario}
                  cuesta={precioEfectivo(clase)}
                  t={t}
                />
              ) : (
              <form ref={formRef} action={bookFormAction} className="flex flex-wrap items-center gap-3">
                <label className="block w-full">
                  <span className="font-body text-xs text-move-green/60">{t.molestiasLabel}</span>
                  <textarea
                    name="molestias"
                    rows={2}
                    maxLength={300}
                    placeholder={t.molestiasPlaceholder}
                    className="mt-1 w-full rounded-xl border border-move-green/20 px-3 py-2 font-body text-sm text-move-green outline-none focus:border-move-coral"
                  />
                </label>
                {paseGratisVence && (
                  <label className="flex w-full cursor-pointer items-center gap-2 rounded-xl border border-move-coral/40 bg-move-coral/5 px-3 py-2 font-heading text-sm font-semibold text-move-green">
                    <input type="checkbox" name="usarPaseGratis" defaultChecked className="h-4 w-4 accent-move-coral" />
                    🎁 Usar mi clase gratis del challenge
                    <span className="font-body text-xs font-normal text-move-green/60">(vence el {paseGratisVence})</span>
                  </label>
                )}
                <button
                  type="button"
                  disabled={isBooking}
                  onClick={() => {
                    const casilla = formRef.current?.querySelector<HTMLInputElement>('input[name="usarPaseGratis"]');
                    setUsandoPase(Boolean(casilla?.checked));
                    setShowConfirmBeforeBook(true);
                  }}
                  className="rounded-full bg-move-coral px-5 py-2 font-heading text-sm font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-50"
                >
                  {isBooking ? t.reservando : t.reservar}
                </button>
                {bookState && !bookState.ok && (
                  <p className="w-full font-body text-sm text-move-coral">{bookState.error}</p>
                )}
                {bookState && !bookState.ok && bookState.code === "perfil_incompleto" && (
                  <Link
                    href="/completar-perfil"
                    className="w-full font-heading text-sm font-semibold text-move-coral hover:underline"
                  >
                    {t.completarPerfil}
                  </Link>
                )}
                {bookState && !bookState.ok && bookState.code === "sin_creditos" && (
                  <Link
                    href={`/planes?volver=${encodeURIComponent(`/gimnasios/${gimnasioId}?clase=${clase.id}`)}`}
                    className="w-full rounded-full bg-move-coral px-5 py-2.5 text-center font-heading text-sm font-semibold text-white transition-opacity hover:opacity-90"
                  >
                    {t.comprarParaReservar}
                  </Link>
                )}
                {bookState && !bookState.ok && bookState.code === "experiencia_requiere_plan" && (
                  <Link
                    href="/mi-suscripcion"
                    className="w-full font-heading text-sm font-semibold text-move-coral hover:underline"
                  >
                    {t.verPlanes}
                  </Link>
                )}
              </form>
              )}
              {showConfirmBeforeBook && (
                <ConfirmBeforeBookModal
                  claseName={clase.name}
                  credits={precioEfectivo(clase)}
                  conPaseGratis={usandoPase}
                  onCancel={() => setShowConfirmBeforeBook(false)}
                  onConfirm={() => {
                    setShowConfirmBeforeBook(false);
                    formRef.current?.requestSubmit();
                  }}
                  t={t}
                />
              )}
            </Show>
            <Show when="signed-out">
              <ComprarParaReservar gimnasioId={gimnasioId} claseId={clase.id} t={t} />
            </Show>
          </>
        )}
      </div>
    </li>
  );
}

/** "Avísame" para quien no tiene cuenta (experiencias que todavía no abren
 * o clases llenas): crea la cuenta y vuelve a esta misma clase, donde ya
 * puede tocar "Avísame". */
function AvisameSinCuenta({ gimnasioId, claseId, t }: { gimnasioId: string; claseId: string; t: Dictionary["gimnasio"] }) {
  const aqui = `/gimnasios/${gimnasioId}?clase=${claseId}`;
  return (
    <div className="space-y-2">
      <Link
        href={`/crear-cuenta?redirect_url=${encodeURIComponent(aqui)}`}
        className="flex w-full flex-col items-center rounded-2xl bg-move-green px-5 py-3 text-center text-white transition-opacity hover:opacity-90 sm:w-auto sm:items-start sm:text-left"
      >
        <span className="font-heading text-sm font-bold">{t.avisameCta}</span>
        <span className="font-body text-xs text-white/80">{t.avisameCtaDetalle}</span>
      </Link>
      <p className="font-body text-xs text-move-green/60">
        {t.yaTienesCuenta}{" "}
        <Link href={`/iniciar-sesion?redirect_url=${encodeURIComponent(aqui)}`} className="font-semibold text-move-coral hover:underline">
          {t.iniciaSesion}
        </Link>
      </p>
    </div>
  );
}

/** Para quien entra sin cuenta: en vez de un "Inicia sesión" que no le dice
 * qué hacer, "Comprar" lleva a /planes (prueba, planes y créditos sueltos).
 * Si escoge la prueba, al terminar vuelve a esta misma clase — ver `volver`
 * en /prueba. Quien ya tiene cuenta entra por el enlace de abajo y también
 * vuelve aquí. */
function ComprarParaReservar({
  gimnasioId,
  claseId,
  t,
}: {
  gimnasioId: string;
  claseId: string;
  t: Dictionary["gimnasio"];
}) {
  const aqui = `/gimnasios/${gimnasioId}?clase=${claseId}`;
  return (
    <div className="space-y-2">
      <Link
        href={`/planes?volver=${encodeURIComponent(aqui)}`}
        className="flex w-full flex-col items-center rounded-2xl bg-move-coral px-5 py-3 text-center text-white transition-opacity hover:opacity-90 sm:w-auto sm:items-start sm:text-left"
      >
        <span className="font-heading text-sm font-bold">{t.comprarParaReservar}</span>
        <span className="font-body text-xs text-white/85">{t.comprarParaReservarDetalle}</span>
      </Link>
      <p className="font-body text-xs text-move-green/60">
        {t.yaTienesCuenta}{" "}
        <Link
          href={`/iniciar-sesion?redirect_url=${encodeURIComponent(aqui)}`}
          className="font-semibold text-move-coral hover:underline"
        >
          {t.iniciaSesion}
        </Link>
      </p>
    </div>
  );
}

/** Para quien tiene cuenta pero no le alcanzan los créditos (sin plan o
 * con el saldo bajo): le decimos cuánto cuesta y cuánto tiene, y "Comprar"
 * lo lleva a /planes y de vuelta a esta clase. */
function ComprarSinCreditos({
  gimnasioId,
  claseId,
  tienes,
  cuesta,
  t,
}: {
  gimnasioId: string;
  claseId: string;
  tienes: number;
  cuesta: number;
  t: Dictionary["gimnasio"];
}) {
  const aqui = `/gimnasios/${gimnasioId}?clase=${claseId}`;
  return (
    <div className="space-y-2">
      <p className="font-body text-sm text-move-green/70">{t.teFaltanCreditos(tienes, cuesta)}</p>
      <Link
        href={`/planes?volver=${encodeURIComponent(aqui)}`}
        className="flex w-full flex-col items-center rounded-2xl bg-move-coral px-5 py-3 text-center text-white transition-opacity hover:opacity-90 sm:w-auto sm:items-start sm:text-left"
      >
        <span className="font-heading text-sm font-bold">{t.comprarParaReservar}</span>
        <span className="font-body text-xs text-white/85">{t.comprarParaReservarDetalle}</span>
      </Link>
    </div>
  );
}

/** Letrero de "estamos de vacaciones" para los días en que el gimnasio
 * cierra (ver cierres.ts). */
function LetreroVacaciones({
  cierre,
  locale,
  t,
}: {
  cierre: CierreGimnasio;
  locale: Locale;
  t: Dictionary["gimnasio"];
}) {
  const regreso = formatFechaLarga(`${diaDeRegreso(cierre)}T12:00:00-05:00`, locale).replace(",", "");
  return (
    <div className="relative overflow-hidden rounded-3xl bg-move-green px-6 py-8 text-center">
      <span aria-hidden className="absolute left-4 top-3 -rotate-12 text-2xl">🎄</span>
      <span aria-hidden className="absolute right-5 top-4 rotate-12 text-2xl">🌴</span>
      <span aria-hidden className="absolute bottom-3 left-6 text-xl">✨</span>
      <span aria-hidden className="absolute bottom-4 right-6 -rotate-6 text-2xl">🎁</span>
      <p className="font-heading text-xs font-bold uppercase tracking-[0.25em] text-move-coral">
        {t.vacacionesKicker}
      </p>
      <p className="mt-2 font-heading text-2xl font-extrabold text-white">{t.vacacionesTitulo}</p>
      <p className="mx-auto mt-2 max-w-sm font-body text-sm text-white/75">{t.vacacionesTexto}</p>
      <p className="mt-4 inline-block rounded-full bg-move-lime px-4 py-2 font-heading text-sm font-bold text-move-green">
        {t.vacacionesRegreso(regreso)}
      </p>
    </div>
  );
}

export default function ClassList({
  gimnasioId,
  classes,
  waitlistStatus,
  reservedClaseIds,
  bookingCutoffMinutes,
  locale,
  reservasAbiertas,
  reservasAbrenLabel,
  targetClaseId,
  modoPlano,
  paseGratisVence,
  creditosUsuario = null,
  cierres = [],
}: {
  gimnasioId: string;
  /** Vacaciones del gimnasio (ver cierres.ts): esos días sale el letrero
   * de vacaciones en vez de "no hay clases". */
  cierres?: CierreGimnasio[];
  classes: Clase[];
  waitlistStatus?: WaitlistStatusMap;
  reservedClaseIds?: string[];
  bookingCutoffMinutes: number;
  locale: Locale;
  reservasAbiertas: boolean;
  reservasAbrenLabel: string;
  /** Id de la clase a la que se llegó con un link directo (ej. desde el
   * explorador "por día" del home) — si viene, se abre de una en el día
   * correcto y se resalta, en vez de que la persona tenga que volver a
   * buscarla entre todos los días. */
  targetClaseId?: string;
  /** Para gimnasios con sesiones puntuales y espaciadas (ej. el gimnasio de
   * Experiencias: talleres cada tantos sábados, no clases diarias) — en vez
   * del selector de "esta semana" (7 días, ver DIAS_VISIBLES en dias.ts),
   * que dejaría fuera cualquier sesión más lejana, muestra TODAS las
   * próximas sesiones como cajitas en una grilla, para que se puedan
   * reservar con semanas de anticipación. */
  modoPlano?: boolean;
  /** Fecha (texto) de vencimiento del pase de clase gratis vigente, si
   * tiene — ver ClaseCard. */
  paseGratisVence?: string | null;
  /** Créditos de quien tiene la sesión abierta — ver ClaseCard. */
  creditosUsuario?: number | null;
}) {
  // No se recibe `t` como prop porque este componente es la primera
  // frontera cliente — algunas claves de dict.gimnasio son funciones
  // (credits, creditosRestantes, waitlist.enEspera), y React no puede
  // serializar funciones al cruzar de un Server Component a un Client
  // Component. Se calcula acá mismo (getDictionary es una función pura,
  // no usa cookies()), y de ahí para abajo ya es todo cliente-a-cliente,
  // donde pasar funciones sí es válido.
  const t = getDictionary(locale).gimnasio;
  const semana = useMemo(() => semanaActual(locale), [locale]);
  const targetClase = useMemo(
    () => (targetClaseId ? classes.find((c) => c.id === targetClaseId) : undefined),
    [classes, targetClaseId]
  );
  const targetDiaKey =
    targetClase?.fecha && DAY_KEY_FORMATTER.format(new Date(targetClase.fecha));
  const [diaSeleccionado, setDiaSeleccionado] = useState(
    () => semana.find((d) => d.key === targetDiaKey)?.key ?? semana[0].key
  );
  const reservedSet = useMemo(() => new Set(reservedClaseIds ?? []), [reservedClaseIds]);
  const scrolledRef = useRef(false);

  useEffect(() => {
    if (!targetClaseId || scrolledRef.current) return;
    const el = document.getElementById(`clase-${targetClaseId}`);
    if (!el) return;
    scrolledRef.current = true;
    el.scrollIntoView({ behavior: "smooth", block: "center" });
  });

  const cierreHoy = cierreEnFecha(cierres, semana[0].key);
  if (classes.length === 0) {
    if (cierreHoy) return <LetreroVacaciones cierre={cierreHoy} locale={locale} t={t} />;
    return <p className="font-body text-sm text-move-green/60">{t.sinClasesProgramadas}</p>;
  }

  if (modoPlano) {
    const proximas = classes
      .filter((c) => c.fecha && !claseYaPaso(c.fecha))
      .sort((a, b) => (a.fecha as string).localeCompare(b.fecha as string));

    if (proximas.length === 0) {
      return <p className="font-body text-sm text-move-green/60">{t.sinClasesProgramadas}</p>;
    }

    return (
      <>
      {/* Experiencias: plazo de cancelación distinto al de las clases (ver
          horasParaCancelar en lib/reservations.ts; las Premium, 5 días). */}
      <p className="mb-4 rounded-xl bg-move-lime/30 px-4 py-3 font-body text-sm text-move-green">
        Puedes cancelar hasta <strong>3 días antes</strong> y te devolvemos tus créditos. Los detalles de cada
        experiencia te llegan al correo una semana antes.
      </p>
      <ul className="grid gap-4 sm:grid-cols-2">
        {proximas.map((clase) => (
          <ClaseCard
            key={clase.id}
            clase={clase}
            gimnasioId={gimnasioId}
            waitlistStatus={waitlistStatus?.[clase.id]}
            yaReservada={reservedSet.has(clase.id)}
            bookingCutoffMinutes={bookingCutoffMinutes}
            locale={locale}
            t={t}
            reservasAbiertas={reservasAbiertas}
            reservasAbrenLabel={reservasAbrenLabel}
            highlighted={clase.id === targetClaseId}
            fechaCompleta
            paseGratisVence={paseGratisVence}
            mostrarFotos
            creditosUsuario={creditosUsuario}
          />
        ))}
      </ul>
      </>
    );
  }

  const diaActivo = semana.find((d) => d.key === diaSeleccionado) ?? semana[0];
  const clasesDelDia = classes.filter(
    (c) =>
      c.fecha &&
      DAY_KEY_FORMATTER.format(new Date(c.fecha)) === diaActivo.key &&
      !claseYaPaso(c.fecha)
  );

  return (
    <div className="space-y-6">
      <div className="flex gap-2 overflow-x-auto pb-1">
        {semana.map((dia) => (
          <button
            key={dia.key}
            type="button"
            onClick={() => setDiaSeleccionado(dia.key)}
            className={`flex shrink-0 flex-col items-center rounded-2xl px-3 py-2 font-heading transition ${
              diaSeleccionado === dia.key
                ? "bg-move-green text-white"
                : "bg-move-green/5 text-move-green/70 hover:bg-move-green/10"
            }`}
          >
            <span className="text-xs font-semibold uppercase tracking-wide">
              {dia.label.slice(0, 3)}
            </span>
            <span className="mt-0.5 text-[11px] opacity-80">{dia.fechaLabel}</span>
          </button>
        ))}
      </div>

      <div className="space-y-4">
        <p className="font-heading text-lg font-bold text-move-green">
          {diaActivo.label}
          <span className="ml-2 font-body text-sm font-normal text-move-green/50">
            {diaActivo.fechaLabel}
          </span>
        </p>

        {clasesDelDia.length === 0 && cierreEnFecha(cierres, diaActivo.key) ? (
          <LetreroVacaciones cierre={cierreEnFecha(cierres, diaActivo.key)!} locale={locale} t={t} />
        ) : clasesDelDia.length === 0 ? (
          <p className="font-body text-sm text-move-green/60">{t.noHayClasesEsteDia}</p>
        ) : (
          <ul className="space-y-4">
            {clasesDelDia.map((clase) => (
              <ClaseCard
                key={clase.id}
                clase={clase}
                gimnasioId={gimnasioId}
                waitlistStatus={waitlistStatus?.[clase.id]}
                yaReservada={reservedSet.has(clase.id)}
                bookingCutoffMinutes={bookingCutoffMinutes}
                locale={locale}
                t={t}
                reservasAbiertas={reservasAbiertas}
                reservasAbrenLabel={reservasAbrenLabel}
                highlighted={clase.id === targetClaseId}
                paseGratisVence={paseGratisVence}
                creditosUsuario={creditosUsuario}
              />
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
