import type { Metadata } from "next";
import GymsSection from "@/components/landing/gyms-section";

export const metadata: Metadata = {
  title: "Gimnasios y clases en Bogotá | UNIQUE",
  description: "Explora los gimnasios y estudios de UNIQUE en Bogotá: busca por zona o actividad y mira las clases de cada día.",
  alternates: { canonical: "/gimnasios" },
};

/** Explorar gimnasios y clases, en su propia página: antes vivía dentro
 * del inicio y lo hacía larguísimo y pesado. */
export default function GimnasiosPage() {
  return <GymsSection />;
}
