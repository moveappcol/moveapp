/** Páginas pensadas para lo que la gente busca en Google ("pilates
 * bogotá", "hyrox bogotá"…). Cada una lista los gimnasios de esa
 * actividad, sus próximas clases, precios y preguntas frecuentes. */
export type ActividadSeo = {
  slug: string;
  /** Nombre como lo dice la gente, en minúscula ("pilates"). */
  nombre: string;
  /** Valores de "Actividades" del gimnasio o "Actividad" de la clase que
   * cuentan (sin importar mayúsculas ni espacios). null = todas. */
  actividades: string[] | null;
  /** Además cuenta si la descripción del gimnasio lo menciona (ej. Hyrox
   * dentro de una clase funcional). */
  enDescripcion?: RegExp;
  title: string;
  description: string;
  h1: string;
  intro: string;
};

export const ACTIVIDADES_SEO: ActividadSeo[] = [
  {
    slug: "gimnasios-bogota",
    nombre: "gimnasio",
    actividades: null,
    title: "Gimnasios en Bogotá con un solo plan: pilates, boxeo, Hyrox, yoga | UNIQUE",
    description:
      "Entrena en los mejores gimnasios y estudios de Bogotá con un solo plan de créditos: pilates, boxeo, funcional, Hyrox, yoga y más. Prueba 1 semana.",
    h1: "Gimnasios y estudios en Bogotá, con un solo plan",
    intro:
      "Con UNIQUE no te amarras a un solo gimnasio: con un plan de créditos reservas clases en estudios de pilates, boxeo, funcional, Hyrox y yoga en Chicó, Chapinero, Usaquén y más zonas de Bogotá. Un día una cosa, otro día otra.",
  },
  {
    slug: "pilates-bogota",
    nombre: "pilates",
    actividades: ["Pilates", "Barre"],
    title: "Clases de pilates en Bogotá: reformer y más estudios | UNIQUE",
    description:
      "Reserva clases de pilates en estudios de Bogotá con un solo plan de créditos. Mira horarios, precios y cupos de hoy. Prueba 1 semana por $69.000.",
    h1: "Clases de pilates en Bogotá",
    intro:
      "Pilates reformer, barre y más en estudios de Bogotá, sin pagar una mensualidad en cada uno. Con UNIQUE eliges el estudio, el horario y reservas con créditos desde la app o la web.",
  },
  {
    slug: "hyrox-bogota",
    nombre: "Hyrox",
    actividades: ["Hyrox"],
    enDescripcion: /hyrox/i,
    title: "Entrenamiento Hyrox en Bogotá: clases y gimnasios | UNIQUE",
    description:
      "Entrena para Hyrox en gimnasios de Bogotá: fuerza, carrera y estaciones. Reserva con un solo plan de créditos. Prueba 1 semana por $69.000.",
    h1: "Entrenamiento Hyrox en Bogotá",
    intro:
      "Hyrox combina carrera y estaciones de fuerza funcional. Estos gimnasios de Bogotá tienen clases con ese enfoque, y con UNIQUE puedes probarlos todos con el mismo plan.",
  },
  {
    slug: "yoga-bogota",
    nombre: "yoga",
    actividades: ["Yoga"],
    title: "Clases de yoga en Bogotá: estudios y horarios | UNIQUE",
    description:
      "Reserva clases de yoga en estudios de Bogotá con un solo plan de créditos. Horarios de hoy, precios y yoga al aire libre en las experiencias UNIQUE.",
    h1: "Clases de yoga en Bogotá",
    intro:
      "Yoga en estudios de Bogotá y, además, yoga en la montaña con las experiencias de la comunidad UNIQUE. Reservas con créditos, sin mensualidad en cada estudio.",
  },
  {
    slug: "boxeo-bogota",
    nombre: "boxeo",
    actividades: ["Boxing"],
    title: "Clases de boxeo en Bogotá: gimnasios y horarios | UNIQUE",
    description:
      "Reserva clases de boxeo y boxing fitness en gimnasios de Bogotá con un solo plan de créditos. Mira horarios y cupos. Prueba 1 semana por $69.000.",
    h1: "Clases de boxeo en Bogotá",
    intro:
      "Boxing fitness y técnica de boxeo en gimnasios de Bogotá, para principiantes y avanzados. Con UNIQUE alternas entre estudios con el mismo plan de créditos.",
  },
  {
    slug: "funcional-bogota",
    nombre: "entrenamiento funcional",
    actividades: ["Funcional"],
    title: "Entrenamiento funcional en Bogotá: gimnasios y clases | UNIQUE",
    description:
      "Clases de entrenamiento funcional en gimnasios de Bogotá con coach y grupos pequeños. Reserva con un solo plan de créditos. Prueba 1 semana.",
    h1: "Entrenamiento funcional en Bogotá",
    intro:
      "Fuerza, cardio y movilidad guiados por coaches, en grupos pequeños. Estos gimnasios de Bogotá tienen clases de funcional que reservas con UNIQUE.",
  },
];

export function normalizarActividad(a: string): string {
  return a.trim().toLowerCase();
}
