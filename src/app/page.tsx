import { Suspense } from "react";
import { JsonLd, ORGANIZACION_JSON_LD } from "@/lib/seo";
import HomeNueva from "@/components/home/home-nueva";
import RegistrationTracker from "@/components/analytics/registration-tracker";
import { requireCompleteProfileIfSignedIn } from "@/lib/perfil";
import { getLocale } from "@/lib/i18n/locale";

export default async function Home() {
  await requireCompleteProfileIfSignedIn();
  const locale = await getLocale();

  return (
    <>
      <JsonLd data={ORGANIZACION_JSON_LD} />
      <Suspense fallback={null}>
        <RegistrationTracker />
      </Suspense>
      <HomeNueva locale={locale} />
    </>
  );
}
