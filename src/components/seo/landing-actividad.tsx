import Link from "next/link";
import { getGyms, esGimnasioDeExperiencias, type Gym } from "@/lib/gyms";
import { getAllClasesDeTodosLosGimnasios, precioEfectivo, type Clase } from "@/lib/classes";
import { getCalificacionGimnasio } from "@/lib/calificaciones";
import { CREDIT_PLANS, TRIAL_PLAN, PRECIO_CREDITO_SUELTO, formatCOP } from "@/lib/credits-pricing";
import { formatFechaLarga, formatHora, claseYaPaso } from "@/lib/dias";
import { gymPath } from "@/lib/slug";
import { ACTIVIDADES_SEO, normalizarActividad, type ActividadSeo } from "@/lib/actividades-seo";
import { JsonLd, faqJsonLd, SITE_URL } from "@/lib/seo";

function gymTieneActividad(gym: Gym, clases: Clase[], a: ActividadSeo): boolean {
  if (esGimnasioDeExperiencias(gym.name)) return false;
  if (!a.actividades) return true;
  const buscadas = a.actividades.map(normalizarActividad);
  if (gym.activities.some((x) => buscadas.includes(normalizarActividad(x)))) return true;
  if (clases.some((c) => c.gimnasioId === gym.id && c.actividad && buscadas.includes(normalizarActividad(c.actividad)))) return true;
  return a.enDescripcion ? a.enDescripcion.test(gym.description ?? "") : false;
}

function claseDeLaActividad(c: Clase, a: ActividadSeo): boolean {
  if (!a.actividades || !c.actividad) return true;
  return a.actividades.map(normalizarActividad).includes(normalizarActividad(c.actividad)) || Boolean(a.enDescripcion?.test(c.descripcion ?? ""));
}

/** Las próximas 8 clases que todavía se pueden reservar (al menos 1 hora
 * antes, con cupo). */
function proximasConCupo(clases: Clase[], ids: Set<string>, a: ActividadSeo): Clase[] {
  const desde = Date.now() + 60 * 60 * 1000;
  return clases
    .filter(
      (c) =>
        c.gimnasioId && ids.has(c.gimnasioId) && c.fecha && !claseYaPaso(c.fecha) &&
        new Date(c.fecha).getTime() > desde &&
        c.cuposDisponibles > 0 && !c.proximamente && !c.linkExterno && claseDeLaActividad(c, a)
    )
    .sort((x, y) => (x.fecha as string).localeCompare(y.fecha as string))
    .slice(0, 8);
}

/** Zona corta a partir de la dirección ("Cra 19 #93a-17" → "Cra 19 #93a-17"). */
function zona(gym: Gym): string {
  return (gym.address ?? "").replace(/\s+/g, " ").trim();
}

export default async function LandingActividad({ slug }: { slug: string }) {
  const a = ACTIVIDADES_SEO.find((x) => x.slug === slug)!;
  const [{ gyms: todos }, clasesTodas] = await Promise.all([getGyms(), getAllClasesDeTodosLosGimnasios()]);
  const gyms = todos.filter((g) => gymTieneActividad(g, clasesTodas, a));
  const ids = new Set(gyms.map((g) => g.id));
  const calificaciones = new Map(await Promise.all(gyms.map(async (g) => [g.id, await getCalificacionGimnasio(g.id)] as const)));

  const proximas = proximasConCupo(clasesTodas, ids, a);
  const gymPorId = new Map(gyms.map((g) => [g.id, g]));

  const creditos = clasesTodas
    .filter((c) => c.gimnasioId && ids.has(c.gimnasioId) && claseDeLaActividad(c, a) && c.credits > 0)
    .map((c) => precioEfectivo(c));
  const minCred = creditos.length ? Math.min(...creditos) : null;
  const maxCred = creditos.length ? Math.max(...creditos) : null;
  const rangoCreditos = minCred === null ? null : minCred === maxCred ? `${minCred} créditos` : `entre ${minCred} y ${maxCred} créditos`;
  const starter = CREDIT_PLANS[0];

  const zonas = [...new Set(gyms.map(zona).filter(Boolean))].slice(0, 6);
  const faqs = [
    {
      q: `¿Cuánto cuesta una clase de ${a.nombre} en Bogotá con UNIQUE?`,
      a: `${rangoCreditos ? `Cada clase cuesta ${rangoCreditos}, según el estudio. ` : ""}Los planes mensuales van desde ${formatCOP(starter.price)} (${starter.credits} créditos), puedes probar 1 semana por ${formatCOP(TRIAL_PLAN.price)} con ${TRIAL_PLAN.credits} créditos, o comprar créditos sueltos a ${formatCOP(PRECIO_CREDITO_SUELTO)} cada uno, sin plan.`,
    },
    {
      q: "¿Necesito experiencia para ir?",
      a: "No. Cada estudio indica en su página el nivel recomendado, qué llevar y cuánto antes llegar. Muchas clases son para todos los niveles.",
    },
    {
      q: `¿Dónde quedan los estudios de ${a.nombre}?`,
      a: zonas.length ? `En Bogotá: ${zonas.join(" · ")}.` : "En distintas zonas de Bogotá.",
    },
    {
      q: "¿Puedo ir a varios gimnasios con el mismo plan?",
      a: "Sí. Con los mismos créditos reservas en cualquier gimnasio aliado, hasta 3 veces al mes en cada uno, y puedes cancelar sin costo hasta 24 horas antes.",
    },
  ];
  const otras = ACTIVIDADES_SEO.filter((x) => x.slug !== a.slug);

  return (
    <section className="mx-auto max-w-5xl px-4 py-14 sm:px-6">
      <JsonLd data={faqJsonLd(faqs)} />
      <JsonLd
        data={{
          "@context": "https://schema.org",
          "@type": "ItemList",
          name: a.h1,
          itemListElement: gyms.map((g, i) => ({ "@type": "ListItem", position: i + 1, url: `${SITE_URL}${gymPath(g)}`, name: g.name.trim() })),
        }}
      />
      <p className="font-heading text-xs font-bold uppercase tracking-widest text-move-coral">UNIQUE · Bogotá</p>
      <h1 className="mt-2 font-heading text-3xl font-bold text-move-green sm:text-4xl">{a.h1}</h1>
      <p className="mt-3 max-w-2xl font-body text-move-green/75">{a.intro}</p>
      <div className="mt-6 flex flex-wrap gap-3">
        <Link href="/planes" className="rounded-full bg-move-coral px-6 py-3 font-heading text-sm font-semibold text-white">
          Prueba 1 semana · {formatCOP(TRIAL_PLAN.price)}
        </Link>
        {proximas.length > 0 && (
          <a href="#horarios" className="rounded-full border border-move-green/20 px-6 py-3 font-heading text-sm font-semibold text-move-green">
            Ver próximas clases
          </a>
        )}
      </div>

      <h2 className="mt-12 font-heading text-2xl font-bold text-move-green">
        {a.actividades
          ? `${gyms.length} ${gyms.length === 1 ? "estudio" : "estudios"} de ${a.nombre} en Bogotá`
          : `${gyms.length} gimnasios y estudios en Bogotá`}
      </h2>
      <ul className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {gyms.map((g) => {
          const c = calificaciones.get(g.id);
          return (
            <li key={g.id}>
              <Link href={gymPath(g)} className="block h-full overflow-hidden rounded-2xl border border-move-green/10 bg-white transition-shadow hover:shadow-md">
                {g.photoUrl && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={g.photoUrl} alt={`${g.name.trim()}, ${a.nombre} en Bogotá`} loading="lazy" className="aspect-[4/3] w-full object-cover" />
                )}
                <div className="p-4">
                  <p className="font-heading text-base font-semibold text-move-green">{g.name.trim()}</p>
                  <p className="mt-0.5 font-body text-sm text-move-green/60">{zona(g)}</p>
                  <p className="mt-1 font-body text-xs text-move-green/50">{g.activities.map((x) => x.trim()).join(" · ")}</p>
                  {c && (
                    <p className="mt-1 font-heading text-xs font-semibold text-move-green">
                      <span className="text-move-coral">★</span> {c.promedio.toFixed(1).replace(".", ",")}
                    </p>
                  )}
                </div>
              </Link>
            </li>
          );
        })}
      </ul>

      {proximas.length > 0 && (
        <>
          <h2 id="horarios" className="mt-12 scroll-mt-24 font-heading text-2xl font-bold text-move-green">Próximas clases con cupo</h2>
          <ul className="mt-5 divide-y divide-move-green/10 rounded-2xl border border-move-green/10 bg-white">
            {proximas.map((c) => {
              const g = gymPorId.get(c.gimnasioId as string)!;
              return (
                <li key={c.id}>
                  <Link href={`${gymPath(g)}?clase=${c.id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-move-green/[0.03]">
                    {g.photoUrl && (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={g.photoUrl} alt="" loading="lazy" className="h-12 w-12 shrink-0 rounded-xl object-cover" />
                    )}
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-heading text-sm font-semibold text-move-green">{c.name} · {g.name.trim()}</span>
                      <span className="block font-body text-xs text-move-green/60 first-letter:uppercase">
                        {formatFechaLarga(c.fecha as string, "es")} · {formatHora(c.fecha as string, "es")}
                      </span>
                    </span>
                    <span className="shrink-0 rounded-full bg-move-coral/10 px-3 py-1 font-heading text-xs font-semibold text-move-coral">
                      {precioEfectivo(c)} créditos
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </>
      )}

      <h2 className="mt-12 font-heading text-2xl font-bold text-move-green">Precios</h2>
      <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-2xl bg-move-green p-5 text-white">
          <p className="font-heading text-xs font-bold uppercase tracking-widest text-move-lime">Prueba 1 semana</p>
          <p className="mt-2 font-heading text-2xl font-bold">{formatCOP(TRIAL_PLAN.price)}</p>
          <p className="font-body text-sm text-white/75">{TRIAL_PLAN.credits} créditos por 7 días</p>
        </div>
        {CREDIT_PLANS.map((p) => (
          <div key={p.id} className="rounded-2xl border border-move-green/10 bg-white p-5">
            <p className="font-heading text-xs font-bold uppercase tracking-widest text-move-coral">{p.name}</p>
            <p className="mt-2 font-heading text-2xl font-bold text-move-green">{formatCOP(p.price)}</p>
            <p className="font-body text-sm text-move-green/60">{p.credits} créditos al mes</p>
          </div>
        ))}
      </div>
      <p className="mt-3 font-body text-sm text-move-green/60">
        {rangoCreditos ? `Una clase de ${a.nombre} cuesta ${rangoCreditos}. ` : ""}También puedes comprar créditos sueltos a {formatCOP(PRECIO_CREDITO_SUELTO)} cada uno, sin plan.
      </p>
      <Link href="/planes" className="mt-5 inline-block rounded-full bg-move-coral px-6 py-3 font-heading text-sm font-semibold text-white">
        Ver planes
      </Link>

      <h2 className="mt-12 font-heading text-2xl font-bold text-move-green">Preguntas frecuentes</h2>
      <div className="mt-4 divide-y divide-move-green/10">
        {faqs.map((f) => (
          <details key={f.q} className="group py-4">
            <summary className="cursor-pointer list-none font-heading text-base font-semibold text-move-green">
              {f.q}
            </summary>
            <p className="mt-2 font-body text-sm text-move-green/75">{f.a}</p>
          </details>
        ))}
      </div>

      <h2 className="mt-12 font-heading text-lg font-bold text-move-green">Más actividades en Bogotá</h2>
      <div className="mt-3 flex flex-wrap gap-2">
        {otras.map((o) => (
          <Link key={o.slug} href={`/${o.slug}`} className="rounded-full border border-move-green/15 px-4 py-2 font-heading text-sm text-move-green hover:border-move-green">
            {o.h1.replace(" en Bogotá", "").replace(", con un solo plan", "")}
          </Link>
        ))}
      </div>
    </section>
  );
}
