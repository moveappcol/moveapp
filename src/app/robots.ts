import type { MetadataRoute } from "next";
import { SITE_URL } from "@/lib/seo";

/** Qué puede rastrear Google: todo lo público; nada de pagos, cuentas,
 * paneles ni APIs. */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: [
        "/api/",
        "/admin",
        "/gimnasio/",
        "/mi-suscripcion",
        "/pagos/",
        "/suscribirse/",
        "/completar-perfil",
        "/iniciar-sesion",
        "/crear-cuenta",
        "/canjear",
        "/prueba",
        "/eliminar-cuenta",
      ],
    },
    sitemap: `${SITE_URL}/sitemap.xml`,
  };
}
