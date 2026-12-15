import { getAirtableBase, escapeFormulaValue } from "./airtable";
import { gymSlug } from "./slug";
import { cierresDeGimnasio, type CierreGimnasio } from "./cierres";
import { cached, cachedSWR } from "./server-cache";

const CACHE_TTL_MS = 10_000;

// Cuando los gimnasios afiliados estén confirmados, cambiar a false para
// que la grilla y las páginas de detalle sean públicas.
export const GYMS_COMING_SOON = false;

/** Minutos antes de la clase en que cierran las reservas — por defecto,
 * salvo que el gimnasio tenga su propio valor en "Minutos de corte reserva"
 * (ej. LUCKY GIRL PILATES pidió 70 — necesita saber la asistencia con 1h
 * de anticipación mínimo). Un solo lugar para el default, para que la UI
 * (class-list.tsx) y la validación real (reservations.ts) nunca queden
 * desincronizadas. */
export const DEFAULT_BOOKING_CUTOFF_MINUTES = 60;

/** Minutos antes de la clase en que se le manda al gimnasio la lista final
 * de asistentes — salvo que tenga su propio valor en "Minutos aviso lista
 * final" (ej. LUCKY GIRL PILATES pidió 60, para tener más tiempo de
 * prepararse). */
export const DEFAULT_RESERVAS_FINALES_MINUTES = 20;

/** Fecha desde la que se aceptan reservas reales — mientras se van
 * cargando cupos nuevos, las clases se pueden ver pero no reservar, para
 * no dejar que alguien gaste créditos en un cupo que todavía se está
 * armando. Se desactiva sola en cuanto pase esta fecha, sin tocar código;
 * poner en null para quitar el bloqueo antes de tiempo. Hora de Bogotá
 * explícita (-05:00, sin horario de verano) para que "el viernes" sea el
 * viernes en Bogotá sin importar dónde corra el servidor. */
export const RESERVATIONS_OPEN_AT: string | null = "2026-09-25T00:00:00-05:00";

export function reservationsAreOpen(): boolean {
  return !RESERVATIONS_OPEN_AT || Date.now() >= new Date(RESERVATIONS_OPEN_AT).getTime();
}

/** Fecha en español ("viernes 25 de septiembre") para mostrar mientras
 * las reservas siguen cerradas — deriva del mismo valor de arriba para
 * que nunca queden desincronizados. */
export function reservationsOpenLabel(locale: "es" | "en" = "es"): string {
  if (!RESERVATIONS_OPEN_AT) return "";
  return new Date(RESERVATIONS_OPEN_AT).toLocaleDateString(locale === "en" ? "en-US" : "es-CO", {
    timeZone: "America/Bogota",
    weekday: "long",
    day: "numeric",
    month: "long",
  });
}

/** Restricción de acceso por género. "todos" = sin restricción. */
export type GymGenero = "todos" | "solo_mujeres" | "solo_hombres";

export type Gym = {
  id: string;
  name: string;
  activities: string[];
  city: string;
  address: string;
  lat: number | null;
  lng: number | null;
  /** Foto que se ve en la grilla (antes de entrar al gimnasio). Versión
   * liviana (thumbnail "large" de Airtable) — nunca se ve a tamaño completo. */
  photoUrl: string | null;
  /** Hasta 3 fotos que se ven dentro de la página del gimnasio. Versión
   * liviana, para la grilla. */
  photoDetailUrls: string[];
  /** Las mismas 3 fotos en resolución completa — solo para cuando la app
   * abre el visor a pantalla completa (zoom). */
  photoDetailFullUrls: string[];
  /** Las mismas fotos con su id de adjunto de Airtable — las URLs de arriba
   * vencen a las pocas horas; con el id, la app las pide por una dirección
   * fija del servidor (ver fotos-estables.ts). Opcional: los datos de
   * prueba no lo tienen. */
  fotos?: { principal: FotoRef | null; detalle: FotoRef[] };
  genero: GymGenero;
  description: string | null;
  puntualidad: string | null;
  politicaCancelacion: string | null;
  ropaCalzado: string | null;
  materiales: string | null;
  servicios: string[];
  politicaMenores: string | null;
  nivelRecomendado: string | null;
  recomendaciones: string | null;
  /** Dónde parquear cerca — texto libre a mano (ej. "Parqueadero Calle 90
   * #15-20, $4.000/hora"), no calculado automático. null si el gimnasio
   * todavía no lo tiene puesto en Airtable. */
  parqueaderosCercanos: string | null;
  /** Ver DEFAULT_BOOKING_CUTOFF_MINUTES — ya resuelto al default si el
   * gimnasio no tiene un valor propio configurado en Airtable. */
  bookingCutoffMinutes: number;
  /** Campo "Orden" de Airtable — controla en qué posición aparece el
   * gimnasio en la grilla y en la app. Menor número sale primero; null
   * (vacío en Airtable) manda al gimnasio al final, ordenado alfabéticamente
   * entre los demás sin orden. Ver sortGymsByOrder. */
  order: number | null;
  /** Qué pasa con las clases de este gimnasio los festivos de Colombia
   * (campo "Horario en festivos" de Airtable — ver festivos.ts y
   * claseAbiertaEnFecha en classes.ts):
   * - "normal" (vacío en Airtable): las clases de siempre, como cualquier día.
   * - "especial": solo las clases marcadas "Solo festivos".
   * - "cerrado": ninguna clase ese día.
   * Opcional porque los datos de prueba no lo traen — undefined = "normal". */
  horarioFestivos?: HorarioFestivos;
  /** Vacaciones del gimnasio (ver cierres.ts). Opcional por los datos de
   * prueba — undefined = nunca cierra. */
  cierres?: CierreGimnasio[];
};

export type HorarioFestivos = "normal" | "especial" | "cerrado";

function normalizeHorarioFestivos(raw: unknown): HorarioFestivos {
  const valor = String(Array.isArray(raw) ? raw[0] ?? "" : raw ?? "").trim().toLowerCase();
  if (valor.startsWith("cerrado")) return "cerrado";
  if (valor.startsWith("especial") || valor.startsWith("solo")) return "especial";
  return "normal";
}

/**
 * Esquema actual en Airtable — tabla "Gimnasios" (ojo: varios nombres de
 * campo traen un espacio al final, hay que copiarlos tal cual):
 *   - Nombre                                     (texto)
 *   - Actividades                                (selección múltiple)
 *   - Ciudad                                     (texto — la ciudad real)
 *   - Dirección                                  (texto — dirección exacta)
 *   - Latitud                                    (número)
 *   - Longitud                                   (número)
 *   - Foto                                       (adjunto — se ve en la grilla)
 *   - "Foto Detalle"                             (adjunto — hasta 3 fotos, se ven dentro del gimnasio)
 *   - Género                                     (selección: vacío = sin restricción; "Mujeres" = solo
 *      mujeres; "Hombres" = solo hombres; "Mujeres, Hombres" = sin restricción)
 *   - "Descripción "                             (texto largo)
 *   - Puntualidad                                (texto largo)
 *   - "Politica de cancelación "                 (texto largo)
 *   - "Ropa/calzado requerido "                  (texto largo)
 *   - "Materiales requeridos "                   (texto largo)
 *   - "Servicios y amenidades "                  (selección múltiple)
 *   - "Política para menores de edad"            (texto largo)
 *   - "Nivel recomendado (principiante/avanzado)" (texto largo)
 *   - "Recomendaciones adicionales"              (texto largo)
 *   - "Parqueaderos cercanos"                    (texto largo, opcional — escrito a mano, no calculado;
 *      vacío = esa sección no se muestra)
 *   - "Minutos de corte reserva"                 (número, opcional — hasta cuántos minutos antes de
 *      la clase se puede reservar; vacío = usa DEFAULT_BOOKING_CUTOFF_MINUTES)
 *   - Activo                                     (casilla — solo se traen los marcados)
 *   - Orden                                      (número, opcional — controla el orden de aparición en
 *      la grilla y la app; menor número sale primero, vacío = al final, orden alfabético)
 *
 * "Numero" y "Reservas" existen en la base pero no se usan aquí todavía.
 */

// Datos de ejemplo — se usan si AIRTABLE_API_KEY/AIRTABLE_BASE_ID no están
// configurados, para que la sección funcione en desarrollo sin Airtable.
const MOCK_GYMS: Gym[] = [
  {
    id: "mock-1",
    name: "Cycling House",
    activities: ["Cycling"],
    city: "Bogotá",
    address: "Chapinero, Bogotá",
    lat: 4.6486,
    lng: -74.0628,
    photoUrl: null,
    photoDetailUrls: [],
    photoDetailFullUrls: [],
    genero: "todos",
    description: "Clases de cycling con música en vivo y luces LED.",
    puntualidad: "Llega 10 minutos antes de tu clase.",
    politicaCancelacion: "Cancela con 24h de anticipación para no perder tus créditos.",
    ropaCalzado: "Ropa deportiva cómoda y tenis con suela plana.",
    materiales: "Prestamos zapatillas de spinning sin costo.",
    servicios: ["Casilleros", "Duchas", "Agua / hidratación"],
    politicaMenores: "Solo mayores de 16 años.",
    nivelRecomendado: "Apto para todos los niveles.",
    recomendaciones: "Trae toalla y una botella de agua.",
    bookingCutoffMinutes: DEFAULT_BOOKING_CUTOFF_MINUTES,
    order: null,
    parqueaderosCercanos: null,
  },
  {
    id: "mock-2",
    name: "Box Fit Studio",
    activities: ["Boxing"],
    city: "Bogotá",
    address: "Usaquén, Bogotá",
    lat: 4.6946,
    lng: -74.0307,
    photoUrl: null,
    photoDetailUrls: [],
    photoDetailFullUrls: [],
    genero: "todos",
    description: null,
    puntualidad: null,
    politicaCancelacion: null,
    ropaCalzado: null,
    materiales: null,
    servicios: [],
    politicaMenores: null,
    nivelRecomendado: null,
    recomendaciones: null,
    bookingCutoffMinutes: DEFAULT_BOOKING_CUTOFF_MINUTES,
    order: null,
    parqueaderosCercanos: null,
  },
  {
    id: "mock-3",
    name: "Yoga Flow",
    activities: ["Yoga"],
    city: "Medellín",
    address: "Poblado, Medellín",
    lat: 6.2088,
    lng: -75.5679,
    photoUrl: null,
    photoDetailUrls: [],
    photoDetailFullUrls: [],
    genero: "todos",
    description: null,
    puntualidad: null,
    politicaCancelacion: null,
    ropaCalzado: null,
    materiales: null,
    servicios: [],
    politicaMenores: null,
    nivelRecomendado: null,
    recomendaciones: null,
    bookingCutoffMinutes: DEFAULT_BOOKING_CUTOFF_MINUTES,
    order: null,
    parqueaderosCercanos: null,
  },
  {
    id: "mock-4",
    name: "Núcleo Funcional",
    activities: ["Funcional"],
    city: "Bogotá",
    address: "Chicó, Bogotá",
    lat: 4.6707,
    lng: -74.0479,
    photoUrl: null,
    photoDetailUrls: [],
    photoDetailFullUrls: [],
    genero: "todos",
    description: null,
    puntualidad: null,
    politicaCancelacion: null,
    ropaCalzado: null,
    materiales: null,
    servicios: [],
    politicaMenores: null,
    nivelRecomendado: null,
    recomendaciones: null,
    bookingCutoffMinutes: DEFAULT_BOOKING_CUTOFF_MINUTES,
    order: null,
    parqueaderosCercanos: null,
  },
  {
    id: "mock-5",
    name: "Pilates Lab",
    activities: ["Pilates"],
    city: "Medellín",
    address: "Laureles, Medellín",
    lat: 6.2447,
    lng: -75.5916,
    photoUrl: null,
    photoDetailUrls: [],
    photoDetailFullUrls: [],
    genero: "todos",
    description: null,
    puntualidad: null,
    politicaCancelacion: null,
    ropaCalzado: null,
    materiales: null,
    servicios: [],
    politicaMenores: null,
    nivelRecomendado: null,
    recomendaciones: null,
    bookingCutoffMinutes: DEFAULT_BOOKING_CUTOFF_MINUTES,
    order: null,
    parqueaderosCercanos: null,
  },
  {
    id: "mock-6",
    name: "Iron Crossfit",
    activities: ["Crossfit"],
    city: "Medellín",
    address: "Envigado, Medellín",
    lat: 6.1719,
    lng: -75.5636,
    photoUrl: null,
    photoDetailUrls: [],
    photoDetailFullUrls: [],
    genero: "todos",
    description: null,
    puntualidad: null,
    politicaCancelacion: null,
    ropaCalzado: null,
    materiales: null,
    servicios: [],
    politicaMenores: null,
    nivelRecomendado: null,
    recomendaciones: null,
    bookingCutoffMinutes: DEFAULT_BOOKING_CUTOFF_MINUTES,
    order: null,
    parqueaderosCercanos: null,
  },
];

function isAirtableConfigured(): boolean {
  return Boolean(process.env.AIRTABLE_API_KEY && process.env.AIRTABLE_BASE_ID);
}

function textField(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  record: any,
  field: string
): string | null {
  const value = ((record.get(field) as string) ?? "").trim();
  return value || null;
}

/** El campo "Género" puede venir como texto único ("Mujeres", "Hombres",
 * "Mujeres, Hombres") o como selección múltiple (array). En cualquier caso,
 * si aparecen los dos géneros mencionados (o el campo está vacío) no hay
 * restricción. */
function normalizeGymGenero(raw: unknown): GymGenero {
  const text = (Array.isArray(raw) ? raw.join(", ") : ((raw as string) ?? "")).toLowerCase();
  const mencionaMujeres = text.includes("mujer");
  const mencionaHombres = text.includes("hombre");
  if (mencionaMujeres && mencionaHombres) return "todos";
  if (mencionaMujeres) return "solo_mujeres";
  if (mencionaHombres) return "solo_hombres";
  return "todos";
}

export type Attachment = {
  id?: string;
  url: string;
  thumbnails?: { large?: { url: string }; full?: { url: string } };
};

/** Muchos gimnasios suben fotos directo desde iPhone en formato HEIC, que
 * casi ningún navegador sabe mostrar en un <img> (sale como imagen rota).
 * Airtable genera thumbnails ya convertidos a JPEG/PNG para cualquier
 * adjunto de imagen — "large" (~512px, liviano, para grillas y listas) y
 * "full" (resolución casi original, solo para cuando se hace zoom). Si no
 * hay thumbnail del tamaño pedido, cae al siguiente más grande disponible,
 * y por último al archivo original (adjuntos que no son imagen). */
export function attachmentDisplayUrl(attachment: Attachment, size: "large" | "full" = "full"): string {
  if (size === "large") {
    return attachment.thumbnails?.large?.url ?? attachment.thumbnails?.full?.url ?? attachment.url;
  }
  return attachment.thumbnails?.full?.url ?? attachment.url;
}

/** Un adjunto de foto con sus dos tamaños ya resueltos (ver
 * attachmentDisplayUrl). */
export type FotoRef = { id: string; large: string; full: string };

function fotoRef(attachment: Attachment): FotoRef | null {
  if (!attachment.id) return null;
  return {
    id: attachment.id,
    large: attachmentDisplayUrl(attachment, "large"),
    full: attachmentDisplayUrl(attachment, "full"),
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function mapRecordToGym(record: any): Gym {
  const photos = record.get("Foto") as Attachment[] | undefined;
  const photosDetail = record.get("Foto Detalle") as Attachment[] | undefined;
  const activities = (record.get("Actividades") as string[]) ?? [];
  const servicios = (record.get("Servicios y amenidades ") as string[]) ?? [];
  return {
    id: record.id,
    name: (record.get("Nombre") as string) ?? "Sin nombre",
    activities: activities.map((a) => a.trim()).filter(Boolean),
    city: ((record.get("Ciudad") as string) ?? "").trim(),
    address: ((record.get("Dirección") as string) ?? "").trim(),
    lat: (record.get("Latitud") as number) ?? null,
    lng: (record.get("Longitud") as number) ?? null,
    photoUrl: photos?.[0] ? attachmentDisplayUrl(photos[0], "large") : null,
    photoDetailUrls: (photosDetail ?? []).slice(0, 3).map((p) => attachmentDisplayUrl(p, "large")),
    photoDetailFullUrls: (photosDetail ?? []).slice(0, 3).map((p) => attachmentDisplayUrl(p, "full")),
    fotos: {
      principal: photos?.[0] ? fotoRef(photos[0]) : null,
      detalle: (photosDetail ?? []).slice(0, 3).map(fotoRef).filter((f): f is FotoRef => f !== null),
    },
    genero: normalizeGymGenero(record.get("Género")),
    description: textField(record, "Descripción "),
    puntualidad: textField(record, "Puntualidad"),
    politicaCancelacion: textField(record, "Politica de cancelación "),
    ropaCalzado: textField(record, "Ropa/calzado requerido "),
    materiales: textField(record, "Materiales requeridos "),
    servicios: servicios.map((s) => s.trim()).filter(Boolean),
    politicaMenores: textField(record, "Política para menores de edad"),
    nivelRecomendado: textField(record, "Nivel recomendado (principiante/avanzado)"),
    recomendaciones: textField(record, "Recomendaciones adicionales"),
    parqueaderosCercanos: textField(record, "Parqueaderos cercanos"),
    bookingCutoffMinutes: Number(record.get("Minutos de corte reserva")) || DEFAULT_BOOKING_CUTOFF_MINUTES,
    order: record.get("Orden") !== undefined && record.get("Orden") !== "" ? Number(record.get("Orden")) : null,
    horarioFestivos: normalizeHorarioFestivos(record.get("Horario en festivos")),
    cierres: cierresDeGimnasio(record.id),
  };
}

/** Orden de aparición en la grilla y en la app: menor "Orden" primero: los
 * gimnasios sin "Orden" van al final, ordenados alfabéticamente. */
export function sortGymsByOrder(gyms: Gym[]): Gym[] {
  const conOrden = gyms.filter((g) => g.order !== null).sort((a, b) => a.order! - b.order!);
  const sinOrden = gyms
    .filter((g) => g.order === null)
    .sort((a, b) => a.name.localeCompare(b.name, "es"));
  return [...conOrden, ...sinOrden];
}

/** Un hombre no puede acceder a gimnasios "solo_mujeres" y viceversa. Sin
 * género definido (invitado sin cuenta, o "Otro") puede acceder a todos, sin
 * restricción. Único lugar con esta regla — la grilla, la página del
 * gimnasio y la reserva real todas llaman a esto para no desincronizarse. */
export function canAccessGymByGenero(gymGenero: GymGenero, userGenero: string | null): boolean {
  if (userGenero === "Hombre" && gymGenero === "solo_mujeres") return false;
  if (userGenero === "Mujer" && gymGenero === "solo_hombres") return false;
  return true;
}

export function filterGymsByGenero(gyms: Gym[], userGenero: string | null): Gym[] {
  return gyms.filter((g) => canAccessGymByGenero(g.genero, userGenero));
}

/** Las Experiencias de UNIQUE (eventos propios, no clases de un aliado) se
 * publican como un gimnasio más en Airtable, en vez de necesitar tablas o
 * campos nuevos — se identifica por nombre en vez de por id, para no
 * depender de que quede creado con un id fijo. Se usa tanto para
 * destacarlo con otro color en la grilla como para el link "Experiencias"
 * del menú, que redirige derecho a su página. */
export function esGimnasioDeExperiencias(nombre: string): boolean {
  return nombre.toLowerCase().includes("experiencia");
}

export async function getGyms(): Promise<{ gyms: Gym[]; usingMockData: boolean }> {
  if (!isAirtableConfigured()) {
    return { gyms: sortGymsByOrder(MOCK_GYMS), usingMockData: true };
  }

  return cached("gyms:list", CACHE_TTL_MS, async () => {
    const base = getAirtableBase();
    const records = await base("Gimnasios")
      .select({ filterByFormula: "{Activo} = 1" })
      .all();

    const gyms = sortGymsByOrder(
      records.filter((r) => Boolean(r.get("Nombre"))).map(mapRecordToGym)
    );

    return { gyms, usingMockData: false };
  });
}

/** getGyms para páginas que solo MUESTRAN la lista (inicio): responde al
 * instante con el último resultado y refresca por detrás (ver cachedSWR).
 * Nunca usarlo para validar una reserva — para eso está getGyms. */
export async function getGymsParaMostrar(): Promise<{ gyms: Gym[]; usingMockData: boolean }> {
  if (!isAirtableConfigured()) return getGyms();
  return cachedSWR("gyms:list:mostrar", CACHE_TTL_MS, 30 * 60 * 1000, () => getGyms());
}

/** Un gimnasio por su dirección legible (ver gymSlug) o por su id de
 * Airtable — la página /gimnasios/[id] acepta los dos. */
export async function getGymBySlugOrId(slugOrId: string): Promise<Gym | null> {
  if (/^rec[A-Za-z0-9]{14}$/.test(slugOrId)) return getGymById(slugOrId);
  const { gyms } = await getGyms();
  return gyms.find((g) => gymSlug(g.name) === slugOrId) ?? null;
}

export async function getGymById(id: string): Promise<Gym | null> {
  if (!isAirtableConfigured()) {
    return MOCK_GYMS.find((g) => g.id === id) ?? null;
  }

  return cached(`gyms:byId:${id}`, CACHE_TTL_MS, () => fetchGymById(id));
}

async function fetchGymById(id: string): Promise<Gym | null> {
  const base = getAirtableBase();
  try {
    const record = await base("Gimnasios").find(id);
    return mapRecordToGym(record);
  } catch {
    return null;
  }
}

export type GymBillingInfo = {
  id: string;
  name: string;
  email: string | null;
  pricePerReservation: number | null;
  /** Fracción (0.4 = 40%) — null si el gimnasio no tiene un porcentaje
   * propio configurado todavía en Airtable (se usa el default). */
  porcentajeTipoA: number | null;
  porcentajeTipoB: number | null;
  /** Ver DEFAULT_RESERVAS_FINALES_MINUTES — ya resuelto al default si el
   * gimnasio no tiene un valor propio configurado en Airtable. */
  reservasFinalesMinutes: number;
  /** Casilla "Correo por cada reserva" en Airtable: si está marcada, el
   * gimnasio recibe un correo apenas alguien reserva (ver
   * sendNuevaReservaGimnasioEmail). Sin marcar, solo le llega la lista final. */
  correoPorCadaReserva: boolean;
};

/** Convierte el entero guardado en Airtable ("Porcentaje tipo A" = 40) a
 * fracción (0.4). */
function toPorcentaje(value: number | string | undefined): number | null {
  if (value === undefined || value === "") return null;
  return Number(value) / 100;
}

/** Datos de facturación del gimnasio — no forman parte del Gym público
 * (no se muestran en el storefront), solo se usan para liquidaciones. */
export async function getGymBillingInfo(id: string): Promise<GymBillingInfo | null> {
  return cached(`gyms:billingInfo:${id}`, CACHE_TTL_MS, () => fetchGymBillingInfo(id));
}

export type GymManagerInfo = { id: string; name: string };

/** Busca el gimnasio cuyo campo "Correo" incluye este correo — es la llave
 * de acceso al panel de gimnasios (ver /gimnasio): cualquier cuenta de
 * UNIQUE creada con un correo que ya esté registrado como contacto de un
 * gimnasio en Airtable entra automáticamente a su panel, sin un rol nuevo
 * que mantener. El campo puede traer varios correos separados por coma —
 * FIND() sobre el texto completo (en minúsculas) alcanza para ese caso,
 * igual que el resto del código hace con este mismo campo (ver
 * parseGymEmails en email.ts). */
export async function getGymByManagerEmail(email: string): Promise<GymManagerInfo | null> {
  const base = getAirtableBase();
  const target = email.trim().toLowerCase();
  if (!target) return null;

  const records = await base("Gimnasios")
    .select({
      filterByFormula: `FIND("${escapeFormulaValue(target)}", LOWER({Correo}))`,
      maxRecords: 1,
    })
    .all();

  const record = records[0];
  if (!record) return null;
  return { id: record.id, name: ((record.get("Nombre") as string) ?? "").trim() };
}

async function fetchGymBillingInfo(id: string): Promise<GymBillingInfo | null> {
  const base = getAirtableBase();
  try {
    const record = await base("Gimnasios").find(id);
    const price = record.get("Precio por reserva") as number | string | undefined;
    return {
      id: record.id,
      name: ((record.get("Nombre") as string) ?? "").trim(),
      email: (record.get("Correo") as string) ?? null,
      pricePerReservation: price !== undefined ? Number(price) : null,
      porcentajeTipoA: toPorcentaje(record.get("Porcentaje tipo A") as number | string | undefined),
      porcentajeTipoB: toPorcentaje(record.get("Porcentaje tipo B") as number | string | undefined),
      reservasFinalesMinutes:
        Number(record.get("Minutos aviso lista final ")) || DEFAULT_RESERVAS_FINALES_MINUTES,
      correoPorCadaReserva: Boolean(record.get("Correo por cada reserva")),
    };
  } catch {
    return null;
  }
}
