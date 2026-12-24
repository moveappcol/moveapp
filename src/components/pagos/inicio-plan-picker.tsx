"use client";

import { PREVENTA_ENERO } from "@/lib/preventa-enero";

const DIAS_SEMANA = ["L", "M", "M", "J", "V", "S", "D"];

/** Días de enero 2027 como "YYYY-MM-DD", y cuántas casillas vacías van antes
 * del 1 (calendario de lunes a domingo). */
function diasDeEnero(): { dias: string[]; offset: number } {
  const dias: string[] = [];
  for (let d = PREVENTA_ENERO.inicioDesde; d <= PREVENTA_ENERO.inicioHasta; ) {
    dias.push(d);
    const next = new Date(`${d}T00:00:00Z`);
    next.setUTCDate(next.getUTCDate() + 1);
    d = next.toISOString().slice(0, 10);
  }
  const offset = (new Date(`${PREVENTA_ENERO.inicioDesde}T00:00:00Z`).getUTCDay() + 6) % 7;
  return { dias, offset };
}

export function formatInicio(fechaISO: string): string {
  return new Date(`${fechaISO}T00:00:00Z`).toLocaleDateString("es-CO", {
    timeZone: "UTC",
    weekday: "long",
    day: "numeric",
    month: "long",
  });
}

/** Preventa de enero: "Empezar hoy" o elegir el día de enero en que empieza
 * el plan. `inicio` null = hoy. */
export default function InicioPlanPicker({
  inicio,
  setInicio,
}: {
  inicio: string | null;
  setInicio: (fecha: string | null) => void;
}) {
  const { dias, offset } = diasDeEnero();
  const enEnero = inicio !== null;

  return (
    <div className="rounded-2xl border border-move-green/10 bg-white p-6">
      <p className="font-heading text-sm font-semibold text-move-green">¿Cuándo quieres empezar?</p>
      <ul className="mt-3 space-y-2">
        {[
          "Asegura hoy el precio 2026 y empieza cuando quieras en enero.",
          "Se cobra hoy, y tu siguiente cobro es un mes después del día en que empiezas.",
        ].map((linea) => (
          <li key={linea} className="flex items-start gap-2 font-body text-sm text-move-green/80">
            <span className="mt-0.5 flex h-5 w-5 flex-none items-center justify-center rounded-full bg-move-lime font-heading text-[11px] font-bold text-move-green">
              ✓
            </span>
            {linea}
          </li>
        ))}
      </ul>

      <div className="mt-4 grid grid-cols-2 gap-2 rounded-full bg-move-green/5 p-1">
        <button
          type="button"
          onClick={() => setInicio(null)}
          className={`rounded-full px-4 py-2 font-heading text-sm font-semibold transition-colors ${
            !enEnero ? "bg-move-green text-white" : "text-move-green/70"
          }`}
        >
          Empezar hoy
        </button>
        <button
          type="button"
          onClick={() => setInicio(inicio ?? PREVENTA_ENERO.inicioDesde)}
          className={`rounded-full px-4 py-2 font-heading text-sm font-semibold transition-colors ${
            enEnero ? "bg-move-green text-white" : "text-move-green/70"
          }`}
        >
          Empezar en enero
        </button>
      </div>

      {enEnero && (
        <div className="mt-4">
          <p className="text-center font-heading text-sm font-semibold text-move-green">Enero 2027</p>
          <div className="mt-2 grid grid-cols-7 gap-1 text-center">
            {DIAS_SEMANA.map((d, i) => (
              <span key={i} className="py-1 font-heading text-[11px] font-semibold text-move-green/50">
                {d}
              </span>
            ))}
            {Array.from({ length: offset }, (_, i) => (
              <span key={`vacio-${i}`} />
            ))}
            {dias.map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => setInicio(d)}
                className={`aspect-square rounded-full font-heading text-sm font-semibold transition-colors ${
                  d === inicio ? "bg-move-coral text-white" : "text-move-green hover:bg-move-green/10"
                }`}
              >
                {Number(d.slice(8))}
              </button>
            ))}
          </div>
          <p className="mt-3 rounded-xl bg-move-lime/40 px-4 py-3 font-body text-sm text-move-green">
            Tu plan empieza el <strong>{formatInicio(inicio)}</strong>. Ese día te llegan tus créditos.
          </p>
        </div>
      )}
    </div>
  );
}
