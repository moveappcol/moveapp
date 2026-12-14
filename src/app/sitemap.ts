import type { MetadataRoute } from "next";
import { getGyms } from "@/lib/gyms";
import { gymPath } from "@/lib/slug";
import { ACTIVIDADES_SEO } from "@/lib/actividades-seo";
import { SITE_URL } from "@/lib/seo";

/** Se arma en cada pedido (con caché de los gimnasios), no al compilar:
 * así siempre trae los gimnasios reales de Airtable. */
export const dynamic = "force-dynamic";

/** Las páginas que queremos en Google: inicio, planes, cómo funciona, las
 * páginas por actividad y cada gimnasio con su dirección legible. */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const ahora = new Date();
  const fijas = ["", "/planes", "/como-funciona", "/regalar", "/creditos-sueltos", "/sobre-nosotros"].map((p) => ({
    url: `${SITE_URL}${p}`,
    lastModified: ahora,
    changeFrequency: "weekly" as const,
    priority: p === "" ? 1 : 0.7,
  }));
  const actividades = ACTIVIDADES_SEO.map((a) => ({
    url: `${SITE_URL}/${a.slug}`,
    lastModified: ahora,
    changeFrequency: "daily" as const,
    priority: 0.9,
  }));
  const { gyms } = await getGyms().catch(() => ({ gyms: [] }));
  const gimnasios = gyms.map((g) => ({
    url: `${SITE_URL}${gymPath(g)}`,
    lastModified: ahora,
    changeFrequency: "daily" as const,
    priority: 0.8,
  }));
  return [...fijas, ...actividades, ...gimnasios];
}
