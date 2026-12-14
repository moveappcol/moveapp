"use client";

import { useEffect, useState } from "react";
import type { Gym } from "@/lib/gyms";
import type { Clase } from "@/lib/classes";
import type { Dictionary } from "@/lib/i18n/dictionaries";
import type { Locale } from "@/lib/i18n/locale";
import GymsExplorer from "./gyms-explorer";
import ClassesByDayExplorer, { type GymInfo } from "./classes-by-day-explorer";

type Modo = "gimnasio" | "dia";

export default function GymsExplorerToggle({
  gyms,
  locale,
  t,
}: {
  gyms: Gym[];
  locale: Locale;
  t: Dictionary["home"]["gyms"];
}) {
  const [modo, setModo] = useState<Modo>("gimnasio");
  // Las clases de "Por día" se piden solo la primera vez que se abre esa
  // pestaña (ver /api/clases-semana): así el inicio carga mucho más liviano.
  const [semana, setSemana] = useState<{ classes: Clase[]; reservedClaseIds: string[] } | null>(null);
  const [errorSemana, setErrorSemana] = useState(false);
  useEffect(() => {
    if (modo !== "dia" || semana) return;
    let vivo = true;
    fetch("/api/clases-semana")
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((d) => vivo && setSemana(d))
      .catch(() => vivo && setErrorSemana(true));
    return () => {
      vivo = false;
    };
  }, [modo, semana]);

  const gymsById: Record<string, GymInfo> = Object.fromEntries(
    gyms.map((g) => [g.id, { name: g.name, activities: g.activities, photoUrl: g.photoUrl }])
  );

  return (
    <div>
      <div className="mt-8 inline-flex rounded-full border border-move-green/15 p-1">
        <button
          type="button"
          onClick={() => setModo("gimnasio")}
          className={`rounded-full px-4 py-2 font-heading text-sm font-semibold transition-colors ${
            modo === "gimnasio"
              ? "bg-move-green text-white"
              : "text-move-green/60 hover:text-move-green"
          }`}
        >
          {t.tabPorGimnasio}
        </button>
        <button
          type="button"
          onClick={() => setModo("dia")}
          className={`rounded-full px-4 py-2 font-heading text-sm font-semibold transition-colors ${
            modo === "dia" ? "bg-move-green text-white" : "text-move-green/60 hover:text-move-green"
          }`}
        >
          {t.tabPorDia}
        </button>
      </div>

      {modo === "gimnasio" ? (
        <GymsExplorer gyms={gyms} t={t} />
      ) : (
        semana ? (
        <ClassesByDayExplorer
          classes={semana.classes}
          gymsById={gymsById}
          reservedClaseIds={semana.reservedClaseIds}
          locale={locale}
          t={t}
        />
        ) : (
          <p className="mt-8 font-body text-sm text-move-green/60">
            {errorSemana ? "No pudimos cargar las clases. Intenta de nuevo." : "Cargando clases…"}
          </p>
        )
      )}
    </div>
  );
}
