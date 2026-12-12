import { notFound } from "next/navigation";
import { auth, currentUser } from "@clerk/nextjs/server";
import {
  getGymById,
  canAccessGymByGenero,
  GYMS_COMING_SOON,
  reservationsAreOpen,
  reservationsOpenLabel,
  esGimnasioDeExperiencias,
} from "@/lib/gyms";
import { getClassesForGym } from "@/lib/classes";
import { getWaitlistStatus } from "@/lib/waitlist";
import { getActiveReservationClaseIds } from "@/lib/reservations";
import { getPaseDisponible, fechaLargaChallenge } from "@/lib/challenge";
import { getUserCreditsByEmail } from "@/lib/users";
import { getParqueaderosForGym } from "@/lib/parqueaderos";
import ClassList, { type WaitlistStatusMap } from "@/components/gym/class-list";
import GymMap from "@/components/gym/gym-map-loader";
import PhotoGallery from "@/components/gym/photo-gallery";
import ViewTracker from "@/components/analytics/view-tracker";
import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { esTemporadaNavidena } from "@/lib/temporada-navidena";

function InfoSection({ title, text }: { title: string; text: string | null }) {
  if (!text) return null;
  return (
    <div className="mt-6">
      <h3 className="font-heading text-sm font-semibold text-move-green">{title}</h3>
      <p className="mt-1 whitespace-pre-line font-body text-sm text-move-green/70">{text}</p>
    </div>
  );
}

export default async function GymPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ clase?: string }>;
}) {
  // La sección de gimnasios todavía no es pública — mientras se termina de
  // construir, el link directo tampoco debe abrir en producción. En local
  // (npm run dev) sí se puede seguir viendo para probar mientras se arma.
  if (GYMS_COMING_SOON && process.env.NODE_ENV !== "development") notFound();

  const locale = await getLocale();
  const dict = getDictionary(locale);
  const t = dict.gimnasio;
  const reservasAbiertas = reservationsAreOpen();
  const reservasAbrenLabel = reservationsOpenLabel(locale);

  const { id } = await params;
  const { clase: targetClaseId } = await searchParams;
  const gym = await getGymById(id);
  if (!gym) notFound();

  const classes = await getClassesForGym(id);
  const parqueaderos = await getParqueaderosForGym(id);

  const waitlistStatus: WaitlistStatusMap = {};
  let reservedClaseIds: Set<string> = new Set();
  let paseGratisVence: string | null = null;
  const { userId } = await auth();
  if (userId) {
    const user = await currentUser();
    const email = user?.primaryEmailAddress?.emailAddress;
    if (email) {
      const account = await getUserCreditsByEmail(email);
      if (!canAccessGymByGenero(gym.genero, account?.genero ?? null)) notFound();
      reservedClaseIds = await getActiveReservationClaseIds(email);
      if (!esGimnasioDeExperiencias(gym.name)) {
        const pase = await getPaseDisponible(email);
        paseGratisVence = pase ? fechaLargaChallenge(pase.fechaVence) : null;
      }
      // El estado de lista de espera se precalcula tanto para clases llenas
      // como para las marcadas "Próximamente" (ahí los cupos no importan —
      // siempre muestran el botón de "Avísame", ver proximamente en Clase).
      const necesitanEstado = classes.filter(
        (c) => (c.cuposDisponibles <= 0 || c.proximamente) && !reservedClaseIds.has(c.id)
      );
      const statuses = await Promise.all(
        necesitanEstado.map((c) => getWaitlistStatus(c.id, email))
      );
      necesitanEstado.forEach((c, i) => {
        waitlistStatus[c.id] = statuses[i];
      });
    }
  }

  const generoLabel =
    gym.genero === "solo_mujeres"
      ? t.exclusivoMujeres
      : gym.genero === "solo_hombres"
        ? t.exclusivoHombres
        : null;

  return (
    <section className="mx-auto max-w-3xl px-4 py-16 sm:px-6">
      <ViewTracker
        event="ViewContent"
        params={{
          content_ids: [gym.id],
          content_name: gym.name,
          content_category: gym.activities.join(", "),
        }}
      />
      <p className="font-heading text-sm font-medium text-move-green/60">
        {gym.activities.join(", ")}
      </p>
      <h1 className="mt-1 font-heading text-3xl font-bold text-move-green">
        {gym.name}
      </h1>
      <p className="mt-2 font-body text-move-green/70">
        {[gym.address, gym.city].filter(Boolean).join(", ")}
      </p>

      {generoLabel && (
        <span className="mt-3 inline-block rounded-full bg-move-coral/10 px-3 py-1 font-heading text-xs font-semibold uppercase tracking-wide text-move-coral">
          {generoLabel}
        </span>
      )}

      {gym.photoDetailUrls.length > 0 && (
        <div className="mt-6">
          <PhotoGallery photos={gym.photoDetailUrls} alt={gym.name} />
        </div>
      )}

      {esTemporadaNavidena() && (
        <div className="mt-8 rounded-2xl border border-move-coral/30 bg-move-coral/5 p-4">
          <p className="font-heading text-sm font-bold text-move-green">{t.avisoNavidadTitulo}</p>
          <p className="mt-1 font-body text-sm text-move-green/80">{t.avisoNavidadTexto}</p>
        </div>
      )}

      <h2 className="mt-8 font-heading text-xl font-semibold text-move-green">
        {t.clasesDisponibles}
      </h2>
      <p className="mt-1 font-body text-xs text-move-green/50">{t.limiteMensual}</p>
      <p className="mt-1 font-body text-xs text-move-green/50">{t.cancelacionPorAforo}</p>
      <div className="mt-4">
        <ClassList
          gimnasioId={id}
          classes={classes}
          waitlistStatus={waitlistStatus}
          reservedClaseIds={[...reservedClaseIds]}
          bookingCutoffMinutes={gym.bookingCutoffMinutes}
          locale={locale}
          reservasAbiertas={reservasAbiertas}
          reservasAbrenLabel={reservasAbrenLabel}
          targetClaseId={targetClaseId}
          modoPlano={esGimnasioDeExperiencias(gym.name)}
          paseGratisVence={paseGratisVence}
          cierres={gym.cierres}
        />
      </div>

      <InfoSection title={t.descripcion} text={gym.description} />
      <InfoSection title={t.puntualidad} text={gym.puntualidad} />
      <InfoSection title={t.politicaCancelacion} text={gym.politicaCancelacion} />
      <InfoSection title={t.ropaCalzado} text={gym.ropaCalzado} />
      <InfoSection title={t.materiales} text={gym.materiales} />
      <InfoSection title={t.parqueaderosCercanos} text={gym.parqueaderosCercanos} />

      {gym.servicios.length > 0 && (
        <div className="mt-6">
          <h3 className="font-heading text-sm font-semibold text-move-green">
            {t.serviciosAmenidades}
          </h3>
          <div className="mt-2 flex flex-wrap gap-2">
            {gym.servicios.map((servicio) => (
              <span
                key={servicio}
                className="rounded-full border border-move-green/15 px-3 py-1 font-body text-xs text-move-green/70"
              >
                {servicio}
              </span>
            ))}
          </div>
        </div>
      )}

      <InfoSection title={t.politicaMenores} text={gym.politicaMenores} />
      <InfoSection title={t.nivelRecomendado} text={gym.nivelRecomendado} />
      <InfoSection title={t.recomendaciones} text={gym.recomendaciones} />

      {gym.lat !== null && gym.lng !== null && (
        <div className="relative mt-8 h-64 overflow-hidden rounded-2xl border border-move-green/10">
          <GymMap lat={gym.lat} lng={gym.lng} name={gym.name} parqueaderos={parqueaderos} />
          <a
            href={`https://www.google.com/maps/dir/?api=1&destination=${gym.lat},${gym.lng}`}
            target="_blank"
            rel="noopener noreferrer"
            className="absolute bottom-3 right-3 z-[1000] rounded-full bg-move-coral px-5 py-2 font-heading text-sm font-semibold text-white shadow-md transition-opacity hover:opacity-90"
          >
            {t.ir}
          </a>
        </div>
      )}
      {parqueaderos.length > 0 && (
        <p className="mt-2 font-body text-xs text-move-green/50">{t.leyendaMapa}</p>
      )}
    </section>
  );
}
