import type { Metadata } from "next";
import LandingActividad from "@/components/seo/landing-actividad";
import { ACTIVIDADES_SEO } from "@/lib/actividades-seo";

const a = ACTIVIDADES_SEO.find((x) => x.slug === "pilates-bogota")!;

export const metadata: Metadata = {
  title: a.title,
  description: a.description,
  alternates: { canonical: "/pilates-bogota" },
  openGraph: { title: a.title, description: a.description, url: "/pilates-bogota" },
};

/** Página para la búsqueda en Google (ver actividades-seo.ts). */
export default function Page() {
  return <LandingActividad slug="pilates-bogota" />;
}
