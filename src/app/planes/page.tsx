import type { Metadata } from "next";
import TrialTeaser from "@/components/landing/trial-teaser";
import PlansSection from "@/components/landing/plans-section";
import PlanesExplicados from "@/components/planes/planes-explicados";
import { rutaInternaSegura } from "@/lib/perfil";

export const metadata: Metadata = {
  title: "Planes y precios | UNIQUE",
  description:
    "Cómo funcionan los créditos de UNIQUE, cuánto cuesta cada clase y qué te alcanza con cada plan. Prueba 1 semana, planes mensuales y créditos sueltos.",
  alternates: { canonical: "/planes" },
};

/** Página de planes: explica cómo funcionan los créditos y reúne todo lo
 * que se puede comprar (prueba, planes y créditos sueltos). Es a donde
 * lleva "Planes" en el menú y el botón "Comprar" de cada clase; `volver` es
 * esa clase, para regresar a reservarla si compra la prueba. */
export default async function PlanesPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const volver = rutaInternaSegura((await searchParams).volver);
  return (
    <>
      <PlanesExplicados parte="arriba" />
      <TrialTeaser volver={volver} />
      <div className="mt-10">
        <PlansSection />
      </div>
      <PlanesExplicados parte="abajo" />
    </>
  );
}
