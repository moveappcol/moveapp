import type { Gym } from "./gyms";
import type { Clase } from "./classes";
import type { CalificacionGimnasio } from "./calificaciones";
import { esGimnasioDeExperiencias } from "./gyms";
import { claseYaPaso } from "./dias";
import { gymPath } from "./slug";

/** Datos estructurados (schema.org) para que Google entienda qué es cada
 * página: un lugar para entrenar, un evento, preguntas frecuentes. */

export const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL ?? "https://www.uniqueappcol.com").replace(/\/$/, "");

export function JsonLd({ data }: { data: object | object[] }) {
  return (
    <script
      type="application/ld+json"
      // Igual que la guía de Next: se escapa "<" para que nada del contenido
      // pueda cerrar la etiqueta.
      dangerouslySetInnerHTML={{ __html: JSON.stringify(data).replace(/</g, "\\u003c") }}
    />
  );
}

function lugar(gym: Gym) {
  return {
    "@type": "Place",
    name: gym.name.trim(),
    address: {
      "@type": "PostalAddress",
      streetAddress: gym.address,
      addressLocality: gym.city || "Bogotá",
      addressCountry: "CO",
    },
    ...(gym.lat !== null && gym.lng !== null ? { geo: { "@type": "GeoCoordinates", latitude: gym.lat, longitude: gym.lng } } : {}),
  };
}

/** Un gimnasio: SportsActivityLocation. Las Experiencias: un Event por cada
 * una que viene. */
export function gymJsonLd(gym: Gym, classes: Clase[], calificacion: CalificacionGimnasio | null): object[] {
  const url = `${SITE_URL}${gymPath(gym)}`;
  if (esGimnasioDeExperiencias(gym.name)) {
    return classes
      .filter((c) => c.fecha && !claseYaPaso(c.fecha))
      .map((c) => ({
        "@context": "https://schema.org",
        "@type": "Event",
        name: c.name,
        startDate: c.fecha,
        eventStatus: "https://schema.org/EventScheduled",
        eventAttendanceMode: "https://schema.org/OfflineEventAttendanceMode",
        description: c.descripcion ?? undefined,
        image: c.fotos.length > 0 ? c.fotos : undefined,
        location: { "@type": "Place", name: "Bogotá y alrededores", address: { "@type": "PostalAddress", addressLocality: "Bogotá", addressCountry: "CO" } },
        organizer: { "@type": "Organization", name: "UNIQUE", url: SITE_URL },
        url: `${url}?clase=${c.id}`,
      }));
  }
  const imagenes = [gym.photoUrl, ...gym.photoDetailUrls].filter(Boolean);
  return [
    {
      "@context": "https://schema.org",
      ...lugar(gym),
      "@type": "SportsActivityLocation",
      "@id": url,
      url,
      description: gym.description ?? undefined,
      image: imagenes.length > 0 ? imagenes : undefined,
      // Solo con bastantes calificaciones propias: con pocas, Google muestra
      // "4 reseñas" en el resultado y se ve pobre.
      ...(calificacion && calificacion.cantidad >= 10
        ? {
            aggregateRating: {
              "@type": "AggregateRating",
              ratingValue: Number(calificacion.promedio.toFixed(1)),
              ratingCount: calificacion.cantidad,
              bestRating: 5,
            },
          }
        : {}),
    },
  ];
}

export function faqJsonLd(preguntas: { q: string; a: string }[]): object {
  return {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: preguntas.map((p) => ({ "@type": "Question", name: p.q, acceptedAnswer: { "@type": "Answer", text: p.a } })),
  };
}

export const ORGANIZACION_JSON_LD = {
  "@context": "https://schema.org",
  "@type": "Organization",
  name: "UNIQUE",
  url: SITE_URL,
  logo: `${SITE_URL}/brand/unique-wordmark.png`,
  sameAs: ["https://www.instagram.com/uniqueapp.col/"],
  areaServed: "Bogotá, Colombia",
};
