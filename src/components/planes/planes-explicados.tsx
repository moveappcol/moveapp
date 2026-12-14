import Link from "next/link";
import { getGyms, esGimnasioDeExperiencias, type Gym } from "@/lib/gyms";
import { getAllClasesDeTodosLosGimnasios, type Clase } from "@/lib/classes";
import { CREDIT_PLANS, TRIAL_PLAN, PRECIO_CREDITO_SUELTO, MINIMO_CREDITOS_SUELTOS, formatCOP } from "@/lib/credits-pricing";
import { gymPath } from "@/lib/slug";
import { faqJsonLd, JsonLd } from "@/lib/seo";

/** Lo que más le cuesta entender a la gente es cómo funcionan los
 * créditos. Esta parte de /planes lo explica con los números reales de los
 * gimnasios: cuánto cuesta cada clase y cuántas te alcanzan con cada plan. */


type RangoGimnasio = { gym: Gym; min: number; max: number };

/** Cada clase distinta una sola vez (Taller Forza, por ejemplo, tiene una
 * clase cada 10 minutos y no debe pesar más que los demás). */
function clasesDistintas(clases: Clase[]): Clase[] {
  const vistas = new Map<string, Clase>();
  for (const c of clases) {
    if (!c.gimnasioId || c.credits <= 0 || c.linkExterno) continue;
    vistas.set(`${c.gimnasioId}|${c.name.trim().toLowerCase()}|${c.credits}`, c);
  }
  return [...vistas.values()];
}

function rango(min: number, max: number): string {
  return min === max ? `${min} créditos` : `${min} a ${max} créditos`;
}

export default async function PlanesExplicados({ parte }: { parte: "arriba" | "abajo" }) {
  const [{ gyms }, todas] = await Promise.all([getGyms(), getAllClasesDeTodosLosGimnasios()]);
  const clases = clasesDistintas(todas);
  const creditos = clases.map((c) => c.credits);
  const minRed = creditos.length ? Math.min(...creditos) : 4;
  const maxRed = creditos.length ? Math.max(...creditos) : 9;

  if (parte === "arriba") {
    const pasos = [
      {
        n: "1",
        titulo: "Eliges tu plan",
        texto: `Cada mes recibes un paquete de créditos: ${CREDIT_PLANS.map((p) => p.credits).join(", ").replace(/, (\d+)$/, " o $1")}, según el plan.`,
      },
      {
        n: "2",
        titulo: "Cada clase cuesta créditos",
        texto: `Depende del gimnasio y de la clase: entre ${minRed} y ${maxRed} créditos. Siempre ves cuánto cuesta antes de reservar.`,
      },
      {
        n: "3",
        titulo: "Vas a lo que quieras",
        texto: "Un día pilates, otro boxeo, otro una caminata a una cascada. Reservas desde la app o la web, en el gimnasio que quieras.",
      },
    ];
    return (
      <section className="mx-auto max-w-6xl px-4 pt-14 sm:px-6">
        <p className="font-heading text-xs font-bold uppercase tracking-widest text-move-coral">Planes UNIQUE</p>
        <h1 className="mt-2 max-w-3xl font-heading text-3xl font-bold text-move-green sm:text-4xl">
          Un plan, muchas experiencias. Así funcionan los créditos.
        </h1>
        <p className="mt-3 max-w-2xl font-body text-move-green/75">
          En vez de pagar una mensualidad en cada gimnasio, con UNIQUE tienes créditos para gastar donde quieras.
        </p>
        <ol className="mt-8 grid gap-4 md:grid-cols-3">
          {pasos.map((p) => (
            <li key={p.n} className="rounded-3xl border border-move-green/10 bg-white p-6">
              <span className="flex h-9 w-9 items-center justify-center rounded-full bg-move-lime font-heading text-base font-bold text-move-green">
                {p.n}
              </span>
              <p className="mt-4 font-heading text-lg font-semibold text-move-green">{p.titulo}</p>
              <p className="mt-1 font-body text-sm text-move-green/70">{p.texto}</p>
            </li>
          ))}
        </ol>
      </section>
    );
  }

  // Cuántas clases te alcanzan con cada plan, según lo que cueste la clase:
  // los 5 costos más bajos que existen hoy, cada uno con gimnasios reales
  // de ejemplo (sin contar Experiencias).
  const nombrePorId = new Map(gyms.map((g) => [g.id, g.name.trim()]));
  const deGimnasios = clases.filter((c) => !esGimnasioDeExperiencias(nombrePorId.get(c.gimnasioId as string) ?? ""));
  const tipico = [...new Set(deGimnasios.map((c) => c.credits))]
    .sort((a, b) => a - b)
    .slice(0, 5)
    .map((creditos) => ({
      creditos,
      ejemplos: [...new Set(deGimnasios.filter((c) => c.credits === creditos).map((c) => nombrePorId.get(c.gimnasioId as string) ?? ""))]
        .filter(Boolean)
        .slice(0, 2),
    }));

  const porGimnasio: RangoGimnasio[] = gyms
    .map((gym) => {
      const cs = clases.filter((c) => c.gimnasioId === gym.id).map((c) => c.credits);
      return cs.length ? { gym, min: Math.min(...cs), max: Math.max(...cs) } : null;
    })
    .filter((x): x is RangoGimnasio => x !== null)
    .sort((a, b) => (esGimnasioDeExperiencias(a.gym.name) ? 1 : 0) - (esGimnasioDeExperiencias(b.gym.name) ? 1 : 0) || a.min - b.min);

  const starter = CREDIT_PLANS[0];
  const faqs = [
    {
      q: "¿Qué es un crédito?",
      a: `Es la moneda de UNIQUE. Tu plan te da créditos cada mes y cada clase descuenta los suyos: entre ${minRed} y ${maxRed}, según el gimnasio y la clase.`,
    },
    {
      q: "¿Qué pasa si no uso todos mis créditos?",
      a: "Los créditos de tu plan duran 1 mes. Al renovarse el plan recibes los nuevos.",
    },
    {
      q: "¿Y si se me acaban antes de que termine el mes?",
      a: `Compras créditos sueltos, los que necesites (mínimo ${MINIMO_CREDITOS_SUELTOS}), a ${formatCOP(PRECIO_CREDITO_SUELTO)} cada uno.`,
    },
    {
      q: "¿Puedo cancelar?",
      a: "El plan se cobra automáticamente cada mes y lo cancelas cuando quieras. Una clase la puedes cancelar sin costo hasta 24 horas antes.",
    },
    {
      q: "¿Puedo ir siempre al mismo gimnasio?",
      a: "Puedes ir hasta 3 veces al mes a cada gimnasio, para que conozcas más lugares. Con el resto de créditos vas a otros.",
    },
    {
      q: "¿No sé qué plan escoger?",
      a: `Empieza con la prueba de 1 semana (${formatCOP(TRIAL_PLAN.price)}, ${TRIAL_PLAN.credits} créditos). Si no la cancelas, sigue el plan ${starter.name}. También puedes comprar créditos sueltos sin plan (mínimo ${MINIMO_CREDITOS_SUELTOS}).`,
    },
  ];

  return (
    <section className="mx-auto max-w-6xl px-4 py-16 sm:px-6">
      <JsonLd data={faqJsonLd(faqs)} />

      <h2 className="font-heading text-2xl font-bold text-move-green sm:text-3xl">¿Qué te alcanza con cada plan?</h2>
      <p className="mt-2 max-w-2xl font-body text-move-green/70">
        Depende de cuántos créditos cueste cada clase. Puedes mezclar como quieras.
      </p>
      <div className="mt-6 grid gap-4 md:grid-cols-3">
        {CREDIT_PLANS.map((p) => (
          <div key={p.id} className="rounded-3xl border border-move-green/10 bg-white p-6">
            <p className="font-heading text-xs font-bold uppercase tracking-widest text-move-coral">{p.name}</p>
            <p className="mt-1 font-heading text-2xl font-bold text-move-green">{p.credits} créditos</p>
            <p className="font-body text-sm text-move-green/60">{formatCOP(p.price)} al mes</p>
            <ul className="mt-4 space-y-2">
              {tipico.map((t) => (
                <li key={t.creditos} className="flex items-baseline justify-between gap-3 border-b border-move-green/5 pb-2 font-body text-sm text-move-green">
                  <span className="min-w-0">
                    Clases de <b>{t.creditos} créditos</b>
                    {t.ejemplos.length > 0 && <span className="block truncate text-xs text-move-green/50">ej. {t.ejemplos.join(", ")}</span>}
                  </span>
                  <span className="whitespace-nowrap font-heading font-bold">{Math.floor(p.credits / t.creditos)} clases</span>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>

      <h2 className="mt-16 font-heading text-2xl font-bold text-move-green sm:text-3xl">¿Cuánto cuesta una clase en cada gimnasio?</h2>
      <p className="mt-2 max-w-2xl font-body text-move-green/70">
        El costo depende del gimnasio y del tipo de clase. Así está hoy:
      </p>
      <ul className="mt-6 divide-y divide-move-green/10 rounded-3xl border border-move-green/10 bg-white">
        {porGimnasio.map(({ gym, min, max }) => (
          <li key={gym.id}>
            <Link href={gymPath(gym)} className="flex items-center gap-3 px-4 py-3 hover:bg-move-green/[0.03]">
              {gym.photoUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={gym.photoUrl} alt="" loading="lazy" className="h-12 w-12 shrink-0 rounded-xl object-cover" />
              ) : (
                <span className="h-12 w-12 shrink-0 rounded-xl bg-move-green/5" />
              )}
              <span className="min-w-0 flex-1">
                <span className="block truncate font-heading text-sm font-semibold text-move-green">{gym.name.trim()}</span>
                <span className="block truncate font-body text-xs text-move-green/60">
                  {gym.activities.map((x) => x.trim()).join(" · ")}
                </span>
              </span>
              <span className="shrink-0 rounded-full bg-move-coral/10 px-3 py-1 font-heading text-xs font-semibold text-move-coral">
                {rango(min, max)}
              </span>
            </Link>
          </li>
        ))}
      </ul>

      <h2 className="mt-16 font-heading text-2xl font-bold text-move-green sm:text-3xl">Preguntas frecuentes</h2>
      <div className="mt-4 divide-y divide-move-green/10">
        {faqs.map((f) => (
          <details key={f.q} className="py-4">
            <summary className="cursor-pointer list-none font-heading text-base font-semibold text-move-green">{f.q}</summary>
            <p className="mt-2 max-w-2xl font-body text-sm text-move-green/75">{f.a}</p>
          </details>
        ))}
      </div>
    </section>
  );
}
