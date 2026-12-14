"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";

/** Grilla de fotos del gimnasio + lightbox al tocar una — antes eran <img>
 * sueltas sin ninguna acción al tocarlas, lo que generaba "dead clicks" en
 * Clarity (confirmado viendo grabaciones reales: la gente las toca
 * esperando verlas más grandes). */
export default function PhotoGallery({
  photos,
  alt,
  fullPhotos,
  variant = "grid",
  soloLightbox = false,
  abiertaEn,
  onClose,
}: {
  /** Solo el visor a pantalla completa, abierto en `abiertaEn`, sin la
   * grilla (para la foto grande de una experiencia, que ya se ve en su
   * tarjeta). `onClose` avisa al cerrarlo. */
  soloLightbox?: boolean;
  abiertaEn?: number;
  onClose?: () => void;
  photos: string[];
  alt: string;
  /** "carrusel": fotos grandes que se deslizan de lado, para arriba de la
   * página del gimnasio. */
  variant?: "grid" | "carrusel";
  /** Versión en resolución completa de las mismas fotos, para el lightbox —
   * si no viene, el lightbox usa `photos`. */
  fullPhotos?: string[];
}) {
  const [openIndex, setOpenIndex] = useState<number | null>(soloLightbox ? abiertaEn ?? 0 : null);
  // En modo soloLightbox, cerrar el visor le avisa a quien lo abrió.
  useEffect(() => {
    if (soloLightbox && openIndex === null) onClose?.();
  }, [soloLightbox, openIndex, onClose]);

  useEffect(() => {
    if (openIndex === null) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setOpenIndex(null);
      if (e.key === "ArrowRight") setOpenIndex((i) => (i === null ? i : (i + 1) % photos.length));
      if (e.key === "ArrowLeft")
        setOpenIndex((i) => (i === null ? i : (i - 1 + photos.length) % photos.length));
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [openIndex, photos.length]);

  return (
    <>
      {!soloLightbox && <div
        className={
          variant === "carrusel"
            ? "-mx-4 flex snap-x snap-mandatory gap-3 overflow-x-auto px-4 pb-1 sm:mx-0 sm:px-0"
            : "grid grid-cols-3 gap-3"
        }
      >
        {photos.map((url, i) => (
          <button
            key={url}
            type="button"
            onClick={() => setOpenIndex(i)}
            className={
              variant === "carrusel"
                ? `aspect-[4/3] shrink-0 snap-center overflow-hidden rounded-3xl ${photos.length > 1 ? "w-[85%] sm:w-[70%]" : "w-full"}`
                : "aspect-square w-full overflow-hidden rounded-2xl"
            }
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={url} alt={alt} className="h-full w-full object-cover" />
          </button>
        ))}
      </div>}

      {openIndex !== null &&
        createPortal(
          <div
            className="fixed inset-0 z-[100] flex items-center justify-center bg-move-green/90 px-4"
            onClick={() => setOpenIndex(null)}
          >
            <button
              type="button"
              onClick={() => setOpenIndex(null)}
              aria-label="Cerrar"
              className="absolute right-5 top-5 flex h-10 w-10 items-center justify-center rounded-full bg-white/10 text-white transition-opacity hover:opacity-80"
            >
              <svg viewBox="0 0 24 24" className="h-5 w-5 fill-none stroke-current stroke-[2.5]">
                <path d="M6 6l12 12M18 6L6 18" strokeLinecap="round" />
              </svg>
            </button>

            {photos.length > 1 && (
              <>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setOpenIndex((i) => (i === null ? i : (i - 1 + photos.length) % photos.length));
                  }}
                  aria-label="Anterior"
                  className="absolute left-3 flex h-10 w-10 items-center justify-center rounded-full bg-white/10 text-white transition-opacity hover:opacity-80 sm:left-6"
                >
                  <svg viewBox="0 0 24 24" className="h-5 w-5 fill-none stroke-current stroke-[2.5]">
                    <path d="M15 5l-7 7 7 7" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setOpenIndex((i) => (i === null ? i : (i + 1) % photos.length));
                  }}
                  aria-label="Siguiente"
                  className="absolute right-3 flex h-10 w-10 items-center justify-center rounded-full bg-white/10 text-white transition-opacity hover:opacity-80 sm:right-6"
                >
                  <svg viewBox="0 0 24 24" className="h-5 w-5 fill-none stroke-current stroke-[2.5]">
                    <path d="M9 5l7 7-7 7" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </button>
              </>
            )}

            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={fullPhotos?.[openIndex] ?? photos[openIndex]}
              alt={alt}
              onClick={(e) => e.stopPropagation()}
              className="max-h-[85vh] max-w-full rounded-xl object-contain"
            />
          </div>,
          document.body
        )}
    </>
  );
}
