import { redirect } from "next/navigation";
import { auth, currentUser } from "@clerk/nextjs/server";
import { getReservationsForUser, horasParaCancelar, type Reservation } from "@/lib/reservations";
import { getClaseByIdBasic, type Clase } from "@/lib/classes";
import { getGymById } from "@/lib/gyms";
import { requireCompleteProfileIfSignedIn } from "@/lib/perfil";
import CancelReservationButton from "@/components/gym/cancel-reservation-button";
import RateClassForm from "@/components/gym/rate-class-form";
import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";

const RATING_WINDOW_HOURS = 24;

function ratingWindowState(
  r: Reservation & { clase: Clase | null }
): "puede-calificar" | "ya-califico" | "no-aplica" {
  if (!r.clase?.fecha || r.estado?.startsWith("Cancelado")) return "no-aplica";
  if (r.calificacion !== null) return "ya-califico";

  const finClase = new Date(r.clase.fecha).getTime() + r.clase.duracionMinutos * 60_000;
  const now = Date.now();
  if (now < finClase || now > finClase + RATING_WINDOW_HOURS * 60 * 60 * 1000) return "no-aplica";
  return "puede-calificar";
}

/** Una vez pasó la hora de la clase ya no tiene sentido ofrecer cancelar —
 * para entonces el backend tampoco devuelve créditos (ver
 * CANCELLATION_WINDOW_HOURS en lib/reservations.ts), así que el botón solo
 * confundiría. */
function puedeCancelar(r: Reservation & { clase: Clase | null }): boolean {
  if (r.estado !== "Reservado") return false;
  if (!r.clase?.fecha) return true;
  return new Date(r.clase.fecha).getTime() > Date.now();
}

export default async function MisReservasPage() {
  const { userId } = await auth();
  if (!userId) redirect("/iniciar-sesion");
  await requireCompleteProfileIfSignedIn();

  const locale = await getLocale();
  const t = getDictionary(locale).misReservas;

  const user = await currentUser();
  const userEmail = user?.primaryEmailAddress?.emailAddress ?? "";

  const reservations = await getReservationsForUser(userEmail);

  const enriched = await Promise.all(
    reservations.map(async (r) => {
      const [clase, gym] = await Promise.all([
        r.claseId ? getClaseByIdBasic(r.claseId) : Promise.resolve(null),
        r.gimnasioId ? getGymById(r.gimnasioId) : Promise.resolve(null),
      ]);
      return { ...r, clase, gym };
    })
  );

  return (
    <section className="mx-auto max-w-3xl px-4 py-16 sm:px-6">
      <h1 className="font-heading text-3xl font-bold text-move-green">{t.title}</h1>

      {enriched.length === 0 ? (
        <p className="mt-6 font-body text-sm text-move-green/60">{t.sinReservas}</p>
      ) : (
        <ul className="mt-8 space-y-4">
          {enriched.map((r) => (
            <li
              key={r.id}
              className="rounded-2xl border border-move-green/10 bg-white p-5"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="font-heading text-base font-semibold text-move-green">
                    {r.clase?.name ?? t.clase} — {r.gym?.name ?? t.gimnasio}
                  </p>
                  <p className="mt-1 font-body text-sm text-move-green/60">
                    {r.fecha
                      ? new Date(r.fecha).toLocaleString(locale === "en" ? "en-US" : "es-CO", {
                          timeZone: "America/Bogota",
                        })
                      : t.sinFecha}
                  </p>
                  <p className="mt-1 font-body text-xs font-medium uppercase tracking-wide text-move-green/50">
                    {t.estados[r.estado ?? "Reservado"] ?? r.estado}
                  </p>
                </div>
                {puedeCancelar(r) && (
                  // fechaISO es la Fecha de la RESERVA (no de la Clase) a
                  // propósito — es exactamente lo que lee cancelReservation
                  // del lado del servidor para decidir si hay devolución,
                  // así nunca puede desincronizarse de la clase (que es
                  // solo un puntero a su próxima ocurrencia).
                  <CancelReservationButton
                    reservationId={r.id}
                    fechaISO={r.fecha}
                    horasLimite={horasParaCancelar(r.gym?.name)}
                    locale={locale}
                  />
                )}
              </div>

              {ratingWindowState(r) === "puede-calificar" && (
                <RateClassForm reservationId={r.id} locale={locale} />
              )}
              {ratingWindowState(r) === "ya-califico" && (
                <p className="mt-2 font-body text-sm text-move-green/70">
                  {t.calificasteClase(
                    `${"★".repeat(r.calificacion ?? 0)}${"☆".repeat(5 - (r.calificacion ?? 0))}${
                      r.comentario ? ` — "${r.comentario}"` : ""
                    }`
                  )}
                </p>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
