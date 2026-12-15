import Image from "next/image";
import Link from "next/link";
import { auth } from "@clerk/nextjs/server";
import { getGyms, getGymsParaMostrar, esGimnasioDeExperiencias } from "@/lib/gyms";
import { cachedSWR } from "@/lib/server-cache";
import { getClassesForGym } from "@/lib/classes";
import { getCalificacionRed, getComentariosRed } from "@/lib/calificaciones";
import { TRIAL_PLAN, formatCOP } from "@/lib/credits-pricing";
import { formatFechaLarga, claseYaPaso } from "@/lib/dias";
import { gymPath } from "@/lib/slug";
import { esNavidad } from "@/lib/credits-pricing";
import { BarraComprar } from "@/components/gym/gym-highlights";
import { getDictionary } from "@/lib/i18n/dictionaries";
import type { Locale } from "@/lib/i18n/locale";

/** Inicio corto, con un solo objetivo: en Clarity, 83% de quienes llegaban
 * al inicio se iban sin pasar a otra página, y casi nadie bajaba hasta
 * "cómo funciona" ni los planes (estaban al final de 14 pantallas). Aquí:
 * portada con video real y un botón, cómo funciona en 3 pasos, gimnasios en
 * carrusel, la próxima experiencia, comentarios reales y preguntas
 * frecuentes. Explorar gimnasios y clases vive en /gimnasios, y los planes
 * en /planes. */

/** Orden de los gimnasios en el carrusel del inicio (los primeros que ve la
 * gente). Los demás van después, en su orden normal. */
const PRIMEROS_EN_PORTADA = ["blackbox", "balance", "smash", "terraom", "zulu"];
function ordenPortada(nombre: string): number {
  const i = PRIMEROS_EN_PORTADA.findIndex((p) => nombre.toLowerCase().includes(p));
  return i === -1 ? PRIMEROS_EN_PORTADA.length : i;
}

const FOTOS_EXPERIENCIAS = [
  { src: "/home/exp-cascada.jpg", alt: "Comunidad UNIQUE frente a una cascada" },
  { src: "/home/exp-funcional.jpg", alt: "Clase de funcional de la comunidad UNIQUE en una terraza" },
  { src: "/home/exp-yoga-parque.jpg", alt: "Yoga al aire libre con la comunidad UNIQUE" },
  { src: "/home/exp-terraza.jpg", alt: "Comunidad UNIQUE compartiendo después de entrenar" },
  { src: "/home/exp-brunch.jpg", alt: "Brunch UNIQUE" },
];

const TXT = {
  es: {
    h1: "Entrena donde quieras.",
    sub: "Un plan, muchos gimnasios y experiencias en Bogotá.",
    rating: "calificación promedio de las clases",
    chipRating: "promedio de las clases",
    chipExperiencias: "Experiencias incluidas en tu plan",
    eyebrow: "Gimnasios · Estudios · Experiencias · Bogotá",
    cta: `Empieza con la prueba de 1 semana · ${formatCOP(TRIAL_PLAN.price)}`,
    verGimnasios: "Ver gimnasios",
    navidad: "Esta Navidad, regala UNIQUE 🎁",
    comoTitulo: "Así funciona",
    pasos: [
      ["Eliges tu plan", "Cada mes recibes créditos para gastar donde quieras."],
      ["Cada clase cuesta créditos", "Entre 4 y 9, según el gimnasio. Siempre ves cuánto antes de reservar."],
      ["Vas a lo que quieras", "Un día pilates, otro boxeo, otro una caminata a una cascada."],
    ],
    verPlanes: "Ver planes y precios",
    gimTitulo: "Los mejores gimnasios y estudios",
    verTodos: (n: number) => `Ver los ${n} gimnasios y sus clases`,
    expTitulo: "Experiencias UNIQUE",
    expSub: "Planes que no caben en una clase: caminatas, cascadas, yoga al aire libre, brunch. Incluidas con tu plan.",
    proxima: "Próxima experiencia",
    verExperiencias: "Ver todas las experiencias",
    dicenTitulo: "Lo que dicen quienes ya entrenan con UNIQUE",
    faqTitulo: "Preguntas frecuentes",
    faqs: [
      ["¿Qué es un crédito?", "La moneda de UNIQUE. Tu plan te da créditos cada mes y cada clase descuenta los suyos, según el gimnasio."],
      ["¿Puedo cancelar?", "El plan lo cancelas cuando quieras. Una clase la cancelas sin costo hasta 24 horas antes."],
      ["¿Necesito experiencia?", "No. Cada gimnasio dice en su página el nivel, qué llevar y cuánto antes llegar."],
      ["¿Dónde quedan los gimnasios?", "En Chicó, Chapinero, Usaquén y otras zonas de Bogotá. En la app o la web los ves en el mapa."],
    ],
    finalTitulo: "¿Quieres que algo sea diferente?",
    finalSub: "Empieza esta semana.",
  },
  en: {
    h1: "Train wherever you want.",
    sub: "One plan, many gyms and experiences in Bogotá.",
    rating: "average class rating",
    chipRating: "average class rating",
    chipExperiencias: "Experiences included in your plan",
    eyebrow: "Gyms · Studios · Experiences · Bogotá",
    cta: `Start with the 1-week trial · ${formatCOP(TRIAL_PLAN.price)}`,
    verGimnasios: "See gyms",
    navidad: "This Christmas, gift UNIQUE 🎁",
    comoTitulo: "How it works",
    pasos: [
      ["Choose your plan", "Every month you get credits to spend wherever you want."],
      ["Each class costs credits", "Between 4 and 9, depending on the gym. You always see the cost before booking."],
      ["Go to whatever you like", "Pilates one day, boxing the next, a waterfall hike on the weekend."],
    ],
    verPlanes: "See plans and prices",
    gimTitulo: "The best gyms and studios",
    verTodos: (n: number) => `See all ${n} gyms and their classes`,
    expTitulo: "UNIQUE Experiences",
    expSub: "Plans that don't fit in a class: hikes, waterfalls, outdoor yoga, brunch. Included with your plan.",
    proxima: "Next experience",
    verExperiencias: "See all experiences",
    dicenTitulo: "What people who train with UNIQUE say",
    faqTitulo: "FAQ",
    faqs: [
      ["What is a credit?", "UNIQUE's currency. Your plan gives you credits every month and each class costs some, depending on the gym."],
      ["Can I cancel?", "You can cancel your plan anytime, and a class for free up to 24 hours before."],
      ["Do I need experience?", "No. Each gym lists the level, what to bring and when to arrive."],
      ["Where are the gyms?", "In Chicó, Chapinero, Usaquén and other areas of Bogotá. See them on the map in the app or website."],
    ],
    finalTitulo: "Want something to be different?",
    finalSub: "Start this week.",
  },
} as const;

export default async function HomeNueva({ locale }: { locale: Locale }) {
  const t = TXT[locale === "en" ? "en" : "es"];
  const tg = getDictionary(locale).gimnasio;
  const { userId } = await auth();
  // Todo lo de la portada sale de cachés que responden al instante con el
  // último dato y refrescan por detrás: con poco tráfico, esperar a Airtable
  // en cada visita demoraba ~3 s el inicio (y con eso las fotos).
  const [{ gyms }, red, todosComentarios, proximasExperiencias] = await Promise.all([
    getGymsParaMostrar(),
    getCalificacionRed(),
    getComentariosRed(10),
    cachedSWR("home:clasesExperiencias", 60 * 1000, 30 * 60 * 1000, async () => {
      const { gyms } = await getGyms();
      const exp = gyms.find((g) => esGimnasioDeExperiencias(g.name));
      return exp ? getClassesForGym(exp.id) : [];
    }),
  ]);
  // Solo comentarios de gimnasios que siguen activos (si no, no hay a dónde mandar a la gente).
  const activos = new Set(gyms.map((g) => g.id));
  const comentarios = todosComentarios.filter((c) => activos.has(c.gimnasioId)).slice(0, 3);
  const gimnasios = gyms.filter((g) => !esGimnasioDeExperiencias(g.name));
  const conFoto = gimnasios
    .filter((g) => g.photoUrl)
    .sort((a, b) => ordenPortada(a.name) - ordenPortada(b.name))
    .slice(0, 8);
  const experiencias = gyms.find((g) => esGimnasioDeExperiencias(g.name));
  const proxima = experiencias
    ? proximasExperiencias
        .filter((c) => c.fecha && !claseYaPaso(c.fecha))
        .sort((a, b) => (a.fecha as string).localeCompare(b.fecha as string))[0]
    : undefined;
  const nombreGym = new Map(gyms.map((g) => [g.id, g.name.trim()]));
  const promedio = red ? red.promedio.toLocaleString(locale === "en" ? "en-US" : "es-CO", { minimumFractionDigits: 1, maximumFractionDigits: 1 }) : null;
  const ctaHref = "/planes";

  return (
    <div className={userId ? "" : "pb-24 md:pb-0"}>
      {/* 1 · Portada: en celular el video va de fondo a pantalla completa; en
          computador va en un marco vertical a la derecha (es un video
          vertical: estirarlo a lo ancho lo pixelaría). Un solo <video>. */}
      <section className="relative overflow-hidden bg-move-green">
        {/* Fondo de computador: una experiencia real, desenfocada y teñida de
            verde, con brillos lima y coral, para que no sea un verde plano. */}
        <div aria-hidden className="pointer-events-none absolute inset-0 hidden md:block">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/home/exp-cascada.jpg" alt="" className="h-full w-full scale-110 object-cover opacity-45 blur-2xl" />
          <div className="absolute inset-0 bg-gradient-to-r from-move-green via-move-green/85 to-move-green/40" />
          <div className="absolute -left-32 -top-40 h-[28rem] w-[28rem] rounded-full bg-move-lime/20 blur-3xl" />
          <div className="absolute -bottom-48 right-[8%] h-[30rem] w-[30rem] rounded-full bg-move-coral/25 blur-3xl" />
          {/* Círculos coral rellenos, de distintos tamaños */}
          <div className="absolute -bottom-40 -left-24 h-80 w-80 rounded-full bg-move-coral/80" />
          <div className="absolute right-[6%] top-[8%] h-56 w-56 rounded-full bg-move-coral/90" />
          <div className="absolute bottom-[14%] right-[3%] h-24 w-24 rounded-full bg-move-coral/60" />
          <div className="absolute left-[46%] top-[12%] h-10 w-10 rounded-full bg-move-coral/70" />
          <div className="absolute bottom-[22%] left-[40%] h-5 w-5 rounded-full bg-move-coral" />
          <div className="absolute inset-x-0 bottom-0 h-px bg-gradient-to-r from-transparent via-move-lime/40 to-transparent" />
        </div>
        <div className="relative mx-auto grid max-w-6xl md:grid-cols-[1.1fr_0.9fr] md:items-center md:gap-12 md:px-6 md:py-20">
          <div className="md:relative md:order-2 md:flex md:justify-center">
            {/* Fotos de experiencias asomadas detrás del video (solo computador) */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/home/exp-yoga-parque.jpg" alt="" aria-hidden loading="lazy" className="absolute left-0 top-[14%] hidden aspect-[3/4] w-40 -rotate-[8deg] rounded-3xl object-cover shadow-2xl ring-4 ring-white/10 lg:block xl:-left-6" />
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/home/exp-brunch.jpg" alt="" aria-hidden loading="lazy" className="absolute bottom-[10%] right-0 hidden aspect-[3/4] w-40 rotate-[7deg] rounded-3xl object-cover shadow-2xl ring-4 ring-white/10 lg:block xl:-right-6" />
            <video
              className="absolute inset-0 h-full w-full object-cover md:relative md:inset-auto md:aspect-[9/16] md:h-auto md:max-h-[600px] md:w-auto md:rounded-[2rem] md:shadow-[0_30px_80px_-20px_rgba(0,0,0,0.6)] md:ring-4 md:ring-white/15"
              src="/home/portada.mp4"
              poster="/home/portada-poster.jpg"
              autoPlay
              muted
              loop
              playsInline
              preload="metadata"
              aria-hidden
            />
            {promedio && (
              <span className="absolute left-[8%] top-[6%] hidden items-center gap-1.5 rounded-full bg-white px-4 py-2 font-heading text-sm font-bold text-move-green shadow-xl md:flex lg:left-[14%]">
                <span className="text-move-coral">★</span> {promedio}
                <span className="font-body text-xs font-normal text-move-green/60">{t.chipRating}</span>
              </span>
            )}
            <span className="absolute bottom-[5%] left-[4%] hidden items-center gap-2 rounded-2xl bg-move-lime px-4 py-2.5 font-heading text-sm font-bold text-move-green shadow-xl md:flex lg:left-[10%]">
              🌿 {t.chipExperiencias}
            </span>
          </div>
          <div className="absolute inset-0 bg-gradient-to-t from-move-green via-move-green/55 to-move-green/10 md:hidden" />
          <div className="relative flex min-h-[min(78svh,680px)] flex-col justify-end px-4 pb-12 pt-32 sm:px-6 md:order-1 md:min-h-0 md:p-0">
            <p className="mb-4 hidden self-start rounded-full border border-white/20 bg-white/5 px-3 py-1 font-heading text-xs font-semibold uppercase tracking-[0.18em] text-move-lime backdrop-blur md:block">{t.eyebrow}</p>
            <h1 className="max-w-2xl font-heading text-4xl font-bold leading-tight text-white sm:text-6xl">{t.h1}</h1>
            <p className="mt-3 max-w-xl font-body text-lg text-white/90">{t.sub}</p>
            {promedio && (
              <p className="mt-3 font-heading text-sm font-semibold text-white md:hidden">
                <span className="text-move-lime">★</span> {promedio} <span className="font-body font-normal text-white/75">· {t.rating}</span>
              </p>
            )}
            <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:items-center">
              <Link href={ctaHref} className="rounded-full bg-move-coral px-6 py-3.5 text-center font-heading text-sm font-bold text-white shadow-lg transition-opacity hover:opacity-90">
                {t.cta}
              </Link>
              <Link href="/gimnasios" className="text-center font-heading text-sm font-semibold text-white underline-offset-4 hover:underline sm:px-2">
                {t.verGimnasios} →
              </Link>
            </div>
            {esNavidad() && (
              <Link href="/regalar" className="mt-5 self-start rounded-full bg-white/15 px-4 py-2 font-heading text-xs font-semibold text-white backdrop-blur hover:bg-white/25">
                {t.navidad}
              </Link>
            )}
          </div>
        </div>
      </section>

      {/* 2 · Cómo funciona */}
      <section className="mx-auto max-w-6xl px-4 py-14 sm:px-6">
        <h2 className="font-heading text-2xl font-bold text-move-green sm:text-3xl">{t.comoTitulo}</h2>
        <ol className="mt-6 grid gap-4 md:grid-cols-3">
          {t.pasos.map(([titulo, texto], i) => (
            <li key={titulo} className="flex gap-4 rounded-3xl border border-move-green/10 bg-white p-5">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-move-lime font-heading font-bold text-move-green">{i + 1}</span>
              <span>
                <span className="block font-heading text-base font-semibold text-move-green">{titulo}</span>
                <span className="mt-1 block font-body text-sm text-move-green/70">{texto}</span>
              </span>
            </li>
          ))}
        </ol>
        <Link href="/planes" className="mt-5 inline-block font-heading text-sm font-semibold text-move-coral hover:underline">
          {t.verPlanes} →
        </Link>
      </section>

      {/* 3 · Gimnasios en carrusel */}
      <section className="bg-move-green/[0.03] py-14">
        <div className="mx-auto max-w-6xl px-4 sm:px-6">
          <h2 className="font-heading text-2xl font-bold text-move-green sm:text-3xl">{t.gimTitulo}</h2>
          <div className="-mx-4 mt-6 flex snap-x snap-mandatory gap-3 overflow-x-auto px-4 pb-2 sm:mx-0 sm:px-0">
            {conFoto.map((g) => (
              <Link key={g.id} href={gymPath(g)} className="relative w-[72%] shrink-0 snap-start overflow-hidden rounded-3xl sm:w-[30%]">
                {g.fotos?.principal ? (
                  // Foto en alta resolución por la ruta fija del servidor, y
                  // Next la entrega del tamaño justo para cada pantalla (la
                  // miniatura de Airtable, ~512px, se veía borrosa en celular).
                  <span className="relative block aspect-[4/5] w-full">
                    <Image
                      src={`/api/fotos/gimnasio/${g.id}/${g.fotos.principal.id}/full`}
                      alt={g.name.trim()}
                      fill
                      // Las fotos son horizontales y la tarjeta vertical (4:5):
                      // para que el alto salga nítido, el ancho pedido es ~1,9
                      // veces el de la tarjeta.
                      sizes="(min-width: 640px) 700px, 140vw"
                      className="object-cover"
                    />
                  </span>
                ) : (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={g.photoUrl as string} alt={g.name.trim()} loading="lazy" className="aspect-[4/5] w-full object-cover" />
                )}
                <span className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/75 to-transparent p-4">
                  <span className="block font-heading text-sm font-bold text-white">{g.name.trim()}</span>
                  <span className="block font-body text-xs text-white/80">{g.activities.map((a) => a.trim()).join(" · ")}</span>
                </span>
              </Link>
            ))}
          </div>
          <Link href="/gimnasios" className="mt-5 inline-block rounded-full border border-move-green/20 px-5 py-2.5 font-heading text-sm font-semibold text-move-green hover:border-move-green">
            {t.verTodos(gimnasios.length)} →
          </Link>
        </div>
      </section>

      {/* 4 · Experiencias */}
      <section className="mx-auto max-w-6xl px-4 py-14 sm:px-6">
        <h2 className="font-heading text-2xl font-bold text-move-green sm:text-3xl">{t.expTitulo}</h2>
        <p className="mt-2 max-w-2xl font-body text-move-green/70">{t.expSub}</p>
        {proxima && experiencias && (
          <Link href={`${gymPath(experiencias)}?clase=${proxima.id}`} className="mt-6 flex items-center gap-4 rounded-3xl bg-move-green p-4 text-white">
            {proxima.fotos[0] && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={proxima.fotos[0]} alt="" className="h-20 w-20 shrink-0 rounded-2xl object-cover" />
            )}
            <span className="min-w-0">
              <span className="block font-heading text-xs font-bold uppercase tracking-widest text-move-lime">{t.proxima}</span>
              <span className="mt-0.5 block font-heading text-base font-bold">{proxima.name}</span>
              <span className="block font-body text-sm text-white/75 first-letter:uppercase">{formatFechaLarga(proxima.fecha as string, locale)}</span>
            </span>
          </Link>
        )}
        <div className="-mx-4 mt-5 flex snap-x gap-3 overflow-x-auto px-4 pb-2 sm:mx-0 sm:grid sm:grid-cols-5 sm:overflow-visible sm:px-0">
          {FOTOS_EXPERIENCIAS.map((f) => (
            // eslint-disable-next-line @next/next/no-img-element
            <img key={f.src} src={f.src} alt={f.alt} loading="lazy" className="aspect-[3/4] w-[55%] shrink-0 snap-start rounded-3xl object-cover sm:w-full" />
          ))}
        </div>
        {experiencias && (
          <Link href={gymPath(experiencias)} className="mt-5 inline-block font-heading text-sm font-semibold text-move-coral hover:underline">
            {t.verExperiencias} →
          </Link>
        )}
      </section>

      {/* 5 · Confianza y cierre */}
      {comentarios.length > 0 && (
        <section className="bg-move-green/[0.03] py-14">
          <div className="mx-auto max-w-6xl px-4 sm:px-6">
            <h2 className="font-heading text-2xl font-bold text-move-green sm:text-3xl">{t.dicenTitulo}</h2>
            <ul className={`mt-6 grid gap-4 ${comentarios.length >= 3 ? "md:grid-cols-3" : "md:grid-cols-2"}`}>
              {comentarios.map((c) => (
                <li key={c.comentario} className="rounded-3xl bg-white p-6">
                  <p className="font-heading text-sm text-move-coral">★★★★★</p>
                  <p className="mt-2 font-body text-base text-move-green">“{c.comentario}”</p>
                  <p className="mt-2 font-body text-xs text-move-green/50">{nombreGym.get(c.gimnasioId)}</p>
                </li>
              ))}
            </ul>
          </div>
        </section>
      )}

      <section className="mx-auto max-w-3xl px-4 py-14 sm:px-6">
        <h2 className="font-heading text-2xl font-bold text-move-green sm:text-3xl">{t.faqTitulo}</h2>
        <div className="mt-4 divide-y divide-move-green/10">
          {t.faqs.map(([q, a]) => (
            <details key={q} className="py-4">
              <summary className="cursor-pointer list-none font-heading text-base font-semibold text-move-green">{q}</summary>
              <p className="mt-2 font-body text-sm text-move-green/75">{a}</p>
            </details>
          ))}
        </div>
      </section>

      <section className="bg-move-coral">
        <div className="mx-auto max-w-6xl px-4 py-14 text-center sm:px-6">
          <h2 className="font-heading text-3xl font-bold text-white">{t.finalTitulo}</h2>
          <p className="mt-2 font-body text-white/90">{t.finalSub}</p>
          <Link href={ctaHref} className="mt-6 inline-block rounded-full bg-white px-6 py-3.5 font-heading text-sm font-bold text-move-coral">
            {t.cta}
          </Link>
        </div>
      </section>

      {!userId && <BarraComprar volver="/" t={tg} />}
    </div>
  );
}
