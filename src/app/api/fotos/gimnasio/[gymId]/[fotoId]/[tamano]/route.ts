import { NextResponse } from "next/server";
import { urlVigenteDeFoto, imagenEnCache, guardarImagen, type TamanoFoto } from "@/lib/fotos-estables";

// Un adjunto de Airtable no cambia de contenido nunca, así que el celular
// (y cualquier caché en el camino) puede guardar la imagen por un año.
const CACHE_LARGA = "public, max-age=31536000, immutable";

/** Foto de un gimnasio por dirección fija — ver fotos-estables.ts. */
export async function GET(
  _req: Request,
  { params }: { params: Promise<{ gymId: string; fotoId: string; tamano: string }> }
) {
  const { gymId, fotoId, tamano } = await params;
  if (tamano !== "large" && tamano !== "full") {
    return NextResponse.json({ error: "Tamaño inválido." }, { status: 404 });
  }

  const clave = `${gymId}/${fotoId}/${tamano}`;
  const enCache = imagenEnCache(clave);
  if (enCache) {
    return new Response(enCache.bytes, { headers: { "Content-Type": enCache.tipo, "Cache-Control": CACHE_LARGA } });
  }

  const url = await urlVigenteDeFoto(gymId, fotoId, tamano as TamanoFoto);
  if (!url) return NextResponse.json({ error: "Foto no encontrada." }, { status: 404 });

  const res = await fetch(url);
  if (!res.ok) return NextResponse.json({ error: "No se pudo traer la foto." }, { status: 502 });
  const bytes = await res.arrayBuffer();
  const tipo = res.headers.get("content-type") ?? "image/jpeg";
  guardarImagen(clave, bytes, tipo);

  return new Response(bytes, { headers: { "Content-Type": tipo, "Cache-Control": CACHE_LARGA } });
}
