import { Suspense } from "react";
import { auth } from "@clerk/nextjs/server";
import { formatCOP, PRECIO_CREDITO_SUELTO, MINIMO_CREDITOS_SUELTOS } from "@/lib/credits-pricing";
import { fetchAcceptanceTokens, wompiPublicKey } from "@/lib/wompi";
import { requireCompleteProfileIfSignedIn } from "@/lib/perfil";
import BuyCreditosSueltosForm from "@/components/pagos/buy-creditos-sueltos-form";
import ElegirCreditosSueltos from "@/components/pagos/elegir-creditos-sueltos";
import RegistrationTracker from "@/components/analytics/registration-tracker";
import { getLocale, type Locale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";

/** Compra de créditos sueltos, sin plan — para quien solo quiere probar una
 * clase puntual (ver chargeCreditosSueltos en billing.ts). A diferencia de
 * /comprar-creditos/[topupId], no exige ninguna suscripción activa. Sirven
 * para clases regulares y para Experiencias.
 *
 * Es pública: sin sesión, la persona primero elige cuántos créditos quiere
 * y solo al seguir al pago crea su cuenta (ver ElegirCreditosSueltos). La
 * cantidad viaja en ?cantidad= para no perderla en el registro. */
export default async function CreditosSueltosPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const cantidadParam = Number((await searchParams).cantidad);
  const cantidad =
    Number.isInteger(cantidadParam) && cantidadParam > MINIMO_CREDITOS_SUELTOS ? cantidadParam : MINIMO_CREDITOS_SUELTOS;

  const { userId } = await auth();
  if (userId) await requireCompleteProfileIfSignedIn(`/creditos-sueltos?cantidad=${cantidad}`);

  const locale = await getLocale();
  const t = getDictionary(locale).pagos;

  return (
    <section className="mx-auto max-w-lg px-4 py-16 sm:px-6">
      <h1 className="font-heading text-2xl font-bold text-move-green">{t.creditosSueltos.title}</h1>
      <p className="mt-2 font-body text-sm text-move-green/70">
        {t.creditosSueltos.subtitle(formatCOP(PRECIO_CREDITO_SUELTO), MINIMO_CREDITOS_SUELTOS)}
      </p>

      <Suspense fallback={null}>
        <RegistrationTracker />
      </Suspense>

      <div className="mt-8">
        {userId ? (
          <FormularioDePago cantidad={cantidad} locale={locale} />
        ) : (
          <ElegirCreditosSueltos cantidadInicial={cantidad} locale={locale} />
        )}
      </div>
    </section>
  );
}

async function FormularioDePago({ cantidad, locale }: { cantidad: number; locale: Locale }) {
  const tokens = await fetchAcceptanceTokens();
  return (
    <BuyCreditosSueltosForm
      publicKey={wompiPublicKey()}
      permalinkAcceptance={tokens.permalinkAcceptance}
      permalinkPersonalAuth={tokens.permalinkPersonalAuth}
      locale={locale}
      cantidadInicial={cantidad}
    />
  );
}
