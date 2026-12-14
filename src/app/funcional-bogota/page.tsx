import type { Metadata } from "next";
import LandingActividad from "@/components/seo/landing-actividad";
import { ACTIVIDADES_SEO } from "@/lib/actividades-seo";

const a = ACTIVIDADES_SEO.find((x) => x.slug === "funcional-bogota")!;

export const metadata: Metadata = {
  title: a.title,
  description: a.description,
  alternates: { canonical: "/funcional-bogota" },
  openGraph: { title: a.title, description: a.description, url: "/funcional-bogota" },
};

/** Página para la búsqueda en Google (ver actividades-seo.ts). */
export default function Page() {
  return <LandingActividad slug="funcional-bogota" />;
}
