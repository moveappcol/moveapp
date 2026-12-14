import Link from "next/link";
import type { Clase } from "@/lib/classes";
import type { Gym } from "@/lib/gyms";
import type { Dictionary } from "@/lib/i18n/dictionaries";
import type { Locale } from "@/lib/i18n/locale";
import { formatFechaLarga, formatHora, claseYaPaso } from "@/lib/dias";

type T = Dictionary["gimnasio"];

/** Primera frase de un texto largo de Airtable (Ropa, Nivel, Puntualidad):
 * en "Tu primera clase" va lo esencial, el resto sigue abajo completo. */
function primeraFrase(texto: string | null, max = 110): string | null {
  if (!texto) return null;
  const frase = texto.trim().split(/(?<=[.!])\s+|\n+/)[0].trim().replace(/[.]$/, "");
  return frase.length > max ? `${frase.slice(0, max - 1).trimEnd()}…` : frase;
}

function duracionTipica(classes: Clase[]): number | null {
  const conteo = new Map<number, number>();
  for (const c of classes) conteo.set(c.duracionMinutos, (conteo.get(c.duracionMinutos) ?? 0) + 1);
  return [...conteo].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}

/** Lo que más frena a alguien nuevo es no saber qué esperar: qué llevar,
 * si es para su nivel, cuánto dura. Va arriba, antes de los horarios. */
export function PrimeraClase({ gym, classes, t }: { gym: Gym; classes: Clase[]; t: T }) {
  const items = [
    { label: t.primeraClaseLlevar, valor: primeraFrase(gym.ropaCalzado) },
    { label: t.primeraClaseNivel, valor: primeraFrase(gym.nivelRecomendado) },
    { label: t.primeraClaseDuracion, valor: duracionTipica(classes) ? t.minutos(duracionTipica(classes)!) : null },
    { label: t.primeraClaseLlegar, valor: primeraFrase(gym.puntualidad) },
  ].filter((i): i is { label: string; valor: string } => Boolean(i.valor));
  if (items.length === 0) return null;
  return (
    <div className="mt-6 rounded-3xl bg-move-green px-5 py-5 text-white">
      <p className="font-heading text-xs font-bold uppercase tracking-widest text-move-lime">{t.primeraClaseTitulo}</p>
      <dl className="mt-3 grid gap-3 sm:grid-cols-2">
        {items.map((i) => (
          <div key={i.label} className="min-w-0">
            <dt className="font-heading text-xs font-semibold text-white/60">{i.label}</dt>
            <dd className="mt-0.5 font-body text-sm text-white">{i.valor}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

/** Solo el promedio (sin cuántas son) y un comentario real. `deLaRed`:
 * el gimnasio todavía no tiene suficientes calificaciones propias, así que
 * se muestra el promedio de todas las clases UNIQUE, diciéndolo. */
export function Calificacion({
  promedio,
  comentario,
  deLaRed = false,
  t,
  locale,
}: {
  promedio: number;
  comentario?: string;
  deLaRed?: boolean;
  t: T;
  locale: Locale;
}) {
  const valor = promedio.toLocaleString(locale === "en" ? "en-US" : "es-CO", {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  });
  return (
    <div className="mt-3">
      <p className="font-heading text-sm font-semibold text-move-green">
        <span className="text-move-coral">★</span> {valor}
        {deLaRed && <span className="font-body font-normal text-move-green/60"> · {t.calificacionRed}</span>}
      </p>
      {comentario && (
        <p className="mt-1 font-body text-sm italic text-move-green/70">
          “{comentario}” <span className="not-italic text-move-green/50">· {t.loQueDicen}</span>
        </p>
      )}
    </div>
  );
}

/** La primera clase que todavía se puede reservar (con cupo, antes del
 * corte, que no sea "Próximamente" ni de reserva externa). */
export function proximaClaseConCupo(classes: Clase[], cutoffMinutes: number): Clase | null {
  const limite = Date.now() + cutoffMinutes * 60 * 1000;
  return (
    classes
      .filter(
        (c) =>
          c.fecha &&
          !claseYaPaso(c.fecha) &&
          new Date(c.fecha).getTime() > limite &&
          c.cuposDisponibles > 0 &&
          !c.proximamente &&
          !c.linkExterno
      )
      .sort((a, b) => (a.fecha as string).localeCompare(b.fecha as string))[0] ?? null
  );
}

export function ProximaClase({ clase, gimnasioId, t, locale }: { clase: Clase; gimnasioId: string; t: T; locale: Locale }) {
  const fecha = clase.fecha as string;
  return (
    <Link
      href={`/gimnasios/${gimnasioId}?clase=${clase.id}`}
      scroll={false}
      className="mt-4 flex items-center justify-between gap-3 rounded-2xl border border-move-coral/30 bg-move-coral/5 px-4 py-3 transition-colors hover:bg-move-coral/10"
    >
      <span className="min-w-0">
        <span className="block font-heading text-xs font-bold uppercase tracking-wide text-move-coral">{t.proximaClaseConCupo}</span>
        <span className="block truncate font-heading text-sm font-semibold text-move-green first-letter:uppercase">
          {clase.name} · {formatFechaLarga(fecha, locale)} · {formatHora(fecha, locale)}
        </span>
      </span>
      <span className="shrink-0 font-heading text-sm font-semibold text-move-coral">{t.verClase} →</span>
    </Link>
  );
}

/** Barra fija abajo en el celular para quien no tiene cuenta: el mismo
 * "Comprar" de cada clase, siempre a la vista mientras baja. */
export function BarraComprar({ volver, t }: { volver: string; t: T }) {
  return (
    <div
      className="barra-comprar fixed inset-x-0 bottom-0 z-40 border-t border-move-green/10 bg-white/95 backdrop-blur md:hidden"
      style={{
        paddingBottom: "max(12px, env(safe-area-inset-bottom, 0px))",
        paddingLeft: "max(16px, env(safe-area-inset-left, 0px))",
        paddingRight: "max(16px, env(safe-area-inset-right, 0px))",
        paddingTop: 12,
      }}
    >
      <Link
        href={`/planes?volver=${encodeURIComponent(volver)}`}
        className="flex w-full flex-col items-center rounded-2xl bg-move-coral px-5 py-2.5 text-center text-white"
      >
        <span className="font-heading text-sm font-bold">{t.comprarParaReservar}</span>
        <span className="font-body text-xs text-white/85">{t.comprarParaReservarDetalle}</span>
      </Link>
    </div>
  );
}
