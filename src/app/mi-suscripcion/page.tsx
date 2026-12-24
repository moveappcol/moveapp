import Link from "next/link";
import { redirect } from "next/navigation";
import { auth, currentUser } from "@clerk/nextjs/server";
import { getSubscriptionByEmail } from "@/lib/subscriptions";
import { CREDIT_PLANS, formatCOP } from "@/lib/credits-pricing";
import { cancelMySubscription, changeMyPlan, cancelarMiPrueba, reactivarMiPrueba } from "@/app/suscripcion/actions";
import { requireCompleteProfileIfSignedIn } from "@/lib/perfil";
import CancelSubscriptionButton from "@/components/pagos/cancel-subscription-button";
import TrialStatusCard from "@/components/pagos/trial-status-card";
import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { getOrCreateCodigoReferido, CREDITOS_POR_REFERIDO } from "@/lib/referidos";
import { evaluarChallenge } from "@/lib/challenge";
import ChallengeCard from "@/components/perfil/challenge-card";
import { getPruebaByEmail } from "@/lib/pruebas";
import { getUserCreditsByEmail } from "@/lib/users";

/** ProximoCobro e InicioPlan son fechas sin hora ("2027-01-15"): se
 * formatean en UTC para que no se corran un día al pasarlas a Bogotá. */
function fechaDia(fechaISO: string, locale: string): string {
  return new Date(`${fechaISO.slice(0, 10)}T00:00:00Z`).toLocaleDateString(locale === "en" ? "en-US" : "es-CO", {
    timeZone: "UTC",
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}

export default async function MiSuscripcionPage({
  searchParams,
}: {
  searchParams: Promise<{ requiere_plan?: string }>;
}) {
  const { userId } = await auth();
  if (!userId) redirect("/iniciar-sesion");
  await requireCompleteProfileIfSignedIn();

  const locale = await getLocale();
  const t = getDictionary(locale).miSuscripcion;

  const { requiere_plan } = await searchParams;
  const user = await currentUser();
  const email = user?.primaryEmailAddress?.emailAddress;
  const subscription = email ? await getSubscriptionByEmail(email) : null;
  const plan = subscription ? CREDIT_PLANS.find((p) => p.id === subscription.plan) : null;
  const planSiguiente =
    subscription?.planSiguiente && CREDIT_PLANS.find((p) => p.id === subscription.planSiguiente);
  const codigoReferidoInfo = email ? await getOrCreateCodigoReferido(email) : null;
  const challenge = email ? await evaluarChallenge(email) : null;

  const ahora = new Date().toISOString();
  const pruebaRaw = email ? await getPruebaByEmail(email) : null;
  const prueba =
    pruebaRaw && (pruebaRaw.estado === "Activa" || pruebaRaw.estado === "Cancelada") && pruebaRaw.fechaFin > ahora
      ? pruebaRaw
      : null;
  const account = prueba && email ? await getUserCreditsByEmail(email) : null;
  const fechaFinPruebaLabel = prueba
    ? new Date(prueba.fechaFin).toLocaleDateString(locale === "en" ? "en-US" : "es-CO", {
        timeZone: "America/Bogota",
        day: "numeric",
        month: "long",
        year: "numeric",
      })
    : "";

  return (
    <section className="mx-auto max-w-2xl px-4 py-16 sm:px-6">
      <h1 className="font-heading text-3xl font-bold text-move-green">{t.title}</h1>

      {challenge?.disponible && (
        <div className="mt-8">
          <ChallengeCard estado={challenge} />
        </div>
      )}

      {requiere_plan && (!subscription || subscription.estado !== "Activa") && (
        <p className="mt-4 rounded-2xl border border-move-coral/30 bg-move-coral/5 p-4 font-body text-sm text-move-coral">
          {t.requierePlan}
        </p>
      )}

      {!subscription || subscription.estado !== "Activa" ? (
        <div className="mt-8 space-y-6">
          {prueba && (
            <TrialStatusCard
              credits={account?.credits ?? 0}
              fechaFinLabel={fechaFinPruebaLabel}
              cancelada={prueba.estado === "Cancelada"}
              cancelarAction={cancelarMiPrueba}
              reactivarAction={reactivarMiPrueba}
            />
          )}
          <div className="rounded-2xl border border-move-green/10 bg-white p-6">
            <p className="font-body text-sm text-move-green/70">
              {subscription?.estado === "Cancelada"
                ? t.estadoCancelada
                : subscription?.estado === "Pago fallido"
                  ? t.estadoPagoFallido
                  : t.sinSuscripcion}
            </p>
            <div className="mt-6 flex flex-wrap gap-3">
              {CREDIT_PLANS.map((p) => (
                <Link
                  key={p.id}
                  href={`/suscribirse/${p.id}`}
                  className="rounded-full bg-move-coral px-5 py-2 font-heading text-sm font-semibold text-white transition-opacity hover:opacity-90"
                >
                  {t.suscribirmeA(p.name ?? "", p.label)}
                </Link>
              ))}
            </div>
          </div>
        </div>
      ) : (
        <div className="mt-8 space-y-6">
          <div className="rounded-2xl border border-move-green/10 bg-white p-6">
            <p className="font-heading text-lg font-semibold text-move-green">
              {plan ? `${plan.name} — ${plan.label}` : subscription.plan}
            </p>
            <p className="mt-1 font-body text-sm text-move-green/70">
              {plan ? t.alMes(formatCOP(plan.price)) : ""}
            </p>
            {subscription.creditosPendientes > 0 && subscription.inicioPlan && (
              <p className="mt-3 rounded-xl bg-move-lime/40 px-4 py-3 font-heading text-sm font-semibold text-move-green">
                Tu plan empieza el {fechaDia(subscription.inicioPlan, locale)}. Ese día te llegan tus{" "}
                {subscription.creditosPendientes} créditos.
              </p>
            )}
            {subscription.proximoCobro && (
              <p className="mt-1 font-body text-sm text-move-green/60">
                {t.proximoCobro} {fechaDia(subscription.proximoCobro, locale)}
              </p>
            )}
            {planSiguiente && (
              <p className="mt-1 font-body text-xs font-medium uppercase tracking-wide text-move-coral">
                {t.cambiaA(planSiguiente.name ?? "", planSiguiente.label)}
              </p>
            )}
          </div>

          <div className="rounded-2xl border border-move-green/10 bg-white p-6">
            <p className="font-heading text-sm font-semibold text-move-green">{t.cambiarPlanTitle}</p>
            <p className="mt-1 font-body text-xs text-move-green/60">{t.cambiarPlanBody}</p>
            <div className="mt-4 flex flex-wrap gap-3">
              {CREDIT_PLANS.filter((p) => p.id !== subscription.plan).map((p) => (
                <form key={p.id} action={changeMyPlan.bind(null, p.id)}>
                  <button
                    type="submit"
                    className="rounded-full bg-move-green px-4 py-2 font-heading text-xs font-semibold text-white transition-opacity hover:opacity-90"
                  >
                    {t.cambiarA(p.name ?? "")}
                  </button>
                </form>
              ))}
            </div>
          </div>

          <CancelSubscriptionButton action={cancelMySubscription} t={t.cancel} />
        </div>
      )}

      {codigoReferidoInfo && (
        <div className="mt-6 rounded-2xl border border-move-coral/30 bg-move-coral/5 p-6">
          <p className="font-heading text-sm font-semibold text-move-green">Refiere y gana créditos 🎁</p>
          <p className="mt-1 font-body text-xs text-move-green/60">
            {codigoReferidoInfo.esInfluencer
              ? `Comparte tu código — cuando alguien pague su primer plan con él, ambos ganan ${CREDITOS_POR_REFERIDO} créditos.`
              : `Comparte tu código — cuando un amigo pague su primer plan, te llegan ${CREDITOS_POR_REFERIDO} créditos (necesitas tener un plan activo en ese momento).`}
          </p>
          <p className="mt-3 font-heading text-2xl font-extrabold tracking-widest text-move-coral">
            {codigoReferidoInfo.codigo}
          </p>
        </div>
      )}
    </section>
  );
}
