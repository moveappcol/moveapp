import { getAirtableBase } from "./airtable";
import { cached, invalidate } from "./server-cache";
import {
  toBogotaDateString,
  computeFechaDePago,
  claseKeyForLiquidacion,
  fetchAllLiquidaciones,
  agregarOcurrenciaALiquidacion,
  buildOcurrenciaCounts,
} from "./liquidaciones";
import { getGymBillingInfo, getGyms, esGimnasioDeExperiencias, attachmentDisplayUrl, type Attachment, type HorarioFestivos } from "./gyms";
import { esFestivo, siguienteFestivo } from "./festivos";
import { claseEnCierre } from "./cierres";

const CACHE_TTL_MS = 5_000;
const CLASES_CON_CUPOS_CACHE_KEY = "classes:allWithCupos";

/** Llamar después de cualquier escritura que cambie cuántos cupos quedan
 * ocupados (reservar, cancelar) — si no, la próxima persona que vea la
 * lista de clases puede seguir viendo el cupo de antes de esa escritura
 * hasta por CACHE_TTL_MS, que es justo la ventana en la que alguien suele
 * mirar después de reservar. */
export function invalidateClasesCupos(): void {
  invalidate(CLASES_CON_CUPOS_CACHE_KEY);
}

/** "A" (40%) o "B" (30%) — según cuándo el gimnasio le dio ese cupo a
 * UNIQUE: a tiempo (A) o de último momento/el mismo día (B). Es del
 * CUPO, no de la persona que reserva: si el gimnasio da un cupo tarde
 * para un horario que normalmente es A, esa sesión se crea como una fila
 * de Clase aparte marcada B, en vez de reutilizar la fila A existente. */
export type TipoClase = "A" | "B" | null;

export type Clase = {
  id: string;
  name: string;
  credits: number;
  /** Créditos con descuento, si el staff le puso una promoción a esta
   * clase — menor que `credits`. null si no tiene descuento. */
  descuentoCreditos: number | null;
  /** Precio en pesos de esta clase específica, para liquidaciones — nunca
   * se le muestra al usuario. null = usa el precio del gimnasio. */
  precio: number | null;
  /** Ver TipoClase — null hasta que el staff lo clasifique en Airtable
   * (la liquidación de esa clase queda en $0 hasta entonces). */
  tipo: TipoClase;
  cuposTotales: number;
  cuposDisponibles: number;
  fecha: string | null;
  gimnasioId: string | null;
  duracionMinutos: number;
  /** Actividad de esta clase puntual (Yoga, Boxing, etc.) — null si el
   * staff del gimnasio todavía no la clasificó. Es distinto de las
   * "Actividades" del gimnasio (que son varias, el conjunto que ofrece en
   * general): esto es una sola, la de esta clase específica. Se usa para
   * el filtro de actividad del explorador "por día"; mientras no esté
   * puesta, ese filtro cae de vuelta a las actividades del gimnasio. */
  actividad: string | null;
  /** Descripción de la clase (de qué se trata) — opcional, null si el staff
   * todavía no la puso en Airtable. */
  descripcion: string | null;
  /** true si esta ocurrencia todavía no se puede reservar (se está
   * anunciando antes de abrir cupos — típicamente una Experiencia nueva).
   * Mientras sea true, la UI nunca muestra "Reservar" ni "clase llena":
   * siempre un botón de "Avísame cuando pueda reservar" (reutiliza el
   * mismo mecanismo de lista de espera — ver joinWaitlist en waitlist.ts),
   * sin importar cuántos cupos tenga. false para toda clase existente
   * (campo nuevo en Airtable, vacío = false — nunca cambia nada ya
   * publicado). */
  proximamente: boolean;
  /** Experiencia Premium (casilla "Premium" en Clases): se paga con
   * créditos + plata y la tarjeta muestra la etiqueta PREMIUM. */
  premium: boolean;
  /** Solo Premium: precios en pesos (con plan / sin plan) y cuántos
   * créditos se pueden usar como máximo (ver experiencias-premium.ts). */
  precioComunidad: number | null;
  precioPublico: number | null;
  maxCreditosPremium: number;
  /** Fotos propias de esta clase (campo de adjuntos "Fotos" en Airtable) —
   * pensado para las Experiencias, donde cada evento tiene sus fotos; la UI
   * solo las muestra en el gimnasio de Experiencias. Versión liviana para la
   * tarjeta; vacío si no tiene. */
  fotos: string[];
  /** Las mismas fotos en resolución completa, para verlas en grande. */
  fotosFull: string[];
  /** Link a la página de reservas de un aliado (campo "Link reserva externa"
   * en Airtable) — para experiencias que se reservan fuera de UNIQUE (ej.
   * Ozlo). Si está puesto, el botón Reservar abre ese link en vez de
   * reservar con créditos, y la reserva con créditos queda bloqueada. null
   * si la clase se reserva normal en UNIQUE. */
  linkExterno: string | null;
  /** Clase que el gimnasio solo da los festivos (casilla "Solo festivos" en
   * Airtable). Solo se muestra cuando su fecha es festivo, y al renovarse
   * salta al siguiente festivo en vez de a la semana siguiente. */
  soloFestivos: boolean;
};

/** Si una clase se da en su fecha, según el "Horario en festivos" de su
 * gimnasio (ver Gym.horarioFestivos):
 * - Un festivo con horario "especial" solo tiene las clases "Solo
 *   festivos"; con "cerrado", ninguna; con "normal", las de siempre.
 * - Una clase "Solo festivos" nunca aparece un día que no es festivo. */
export function claseAbiertaEnFecha(
  clase: Pick<Clase, "fecha" | "soloFestivos">,
  modo: HorarioFestivos = "normal"
): boolean {
  if (!clase.fecha) return !clase.soloFestivos;
  const festivo = esFestivo(toBogotaDateString(clase.fecha));
  if (clase.soloFestivos) return festivo && modo !== "cerrado";
  return !festivo || modo === "normal";
}

/** Los créditos que realmente se cobran al reservar — el descuento si
 * aplica, si no el precio normal. */
export function precioEfectivo(clase: Pick<Clase, "credits" | "descuentoCreditos">): number {
  return clase.descuentoCreditos !== null && clase.descuentoCreditos < clase.credits
    ? clase.descuentoCreditos
    : clase.credits;
}

/**
 * Esquema en Airtable — tabla "Clases":
 *   - Clase          (texto, nombre de la clase)
 *   - Creditos       (número)
 *   - "Descuento creditos" (número, opcional — precio promocional en
 *      créditos, menor que Creditos; vacío = sin descuento)
 *   - Precio         (número, opcional — precio en pesos de esta clase para
 *      liquidaciones; vacío = usa "Precio por reserva" del gimnasio)
 *   - Tipo           (selección: "A" | "B", opcional — ver TipoClase arriba;
 *      vacío = la liquidación de esta clase queda en $0 hasta que se
 *      clasifique)
 *   - Cupos totales  (número)
 *   - Horario        (fecha y hora — cada fila es una sesión específica,
 *                      no un horario recurrente)
 *   - "Gimnasio "    (link a Gimnasios — OJO: el nombre real trae un espacio al final)
 *   - Actividad      (selección, opcional — Yoga/Boxing/Cycling/etc. de
 *      esta clase puntual; vacío = todavía no clasificada, el filtro de
 *      actividad del explorador "por día" cae de vuelta a las actividades
 *      del gimnasio)
 *   - Duración        (campo tipo Duration de Airtable — la API SIEMPRE lo
 *      devuelve en SEGUNDOS sin importar el formato que se vea en la
 *      interfaz (m:ss, h:mm:ss, etc.), opcional — si está vacío se asume
 *      60 min; se usa para saber cuándo termina la clase: calificaciones y
 *      el correo "AFTER CLASS". Ojo con este campo — ver DEFAULT_DURACION_MINUTOS.)
 *   - "Descripción "  (texto largo, opcional — OJO: trae un espacio al
 *      final del nombre del campo; se le muestra a la persona al ver la
 *      clase)
 *   - "Sepuedereservar" (casilla, opcional — OJO: nombre real sin espacios
 *      (tal como quedó creado en Airtable), y la app la lee al REVÉS:
 *      MARCADA bloquea la reserva (es la que arranca una clase nueva como
 *      "próximamente"), vacía/sin marcar se comporta como cualquier clase
 *      normal y SÍ se puede reservar. Quedó así a propósito: el campo es
 *      nuevo, así que todas las clases que ya existían tenían que seguir
 *      reservándose igual que siempre sin que nadie tuviera que ir a
 *      marcar cientos de filas una por una — ver el campo `proximamente`
 *      en el tipo Clase arriba)
 *
 * "Numero", "Reservas" y "Reservas 2" existen pero no se usan aquí.
 *
 * Los cupos disponibles se calculan (no se guardan): Cupos totales menos el
 * número de Reservas activas (Estado = "Reservado") para esa clase.
 */
const GIMNASIO_FIELD = "Gimnasio ";
const DESCRIPCION_FIELD = "Descripción ";
const DEFAULT_DURACION_MINUTOS = 60;

/** Clave compuesta claseId+fecha, no solo claseId: las clases recurrentes
 * reutilizan la misma fila semana a semana (el "Horario" se adelanta 7 días
 * en vez de crear una fila nueva — ver renovarClasesPasadas), así que una
 * reserva vieja de la semana pasada (mismo claseId, "Fecha" ya distinta a la
 * actual) no debe seguir contando contra los cupos de la semana nueva. */
async function getActiveReservationCounts(): Promise<Map<string, number>> {
  const base = getAirtableBase();
  const records = await base("Reservas")
    .select({ filterByFormula: '{Estado} = "Reservado"' })
    .all();

  const counts = new Map<string, number>();
  for (const record of records) {
    const claseId = (record.get("Clase") as string[] | undefined)?.[0];
    const fecha = record.get("Fecha") as string | undefined;
    if (!claseId || !fecha) continue;
    const key = `${claseId}|${fecha}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

/** `fecha` es el "Horario" actual de la clase — ver nota en
 * getActiveReservationCounts sobre por qué hace falta, no solo el id. */
export async function countActiveReservationsForClase(claseId: string, fecha: string): Promise<number> {
  const base = getAirtableBase();
  const records = await base("Reservas")
    .select({ filterByFormula: '{Estado} = "Reservado"' })
    .all();
  return records.filter(
    (r) =>
      (r.get("Clase") as string[] | undefined)?.[0] === claseId &&
      (r.get("Fecha") as string | undefined) === fecha
  ).length;
}

/** Lee un campo de selección de Airtable sin asumir si quedó configurado
 * como selección única (llega como string) o múltiple (llega como
 * array) — para no reventar si alguien lo crea distinto a lo esperado.
 * Con selección múltiple, se queda con el primer valor. */
function firstSelectValue(raw: unknown): string {
  if (Array.isArray(raw)) return String(raw[0] ?? "").trim();
  return String(raw ?? "").trim();
}

function mapRecordToClase(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  record: any,
  reservados: number
): Clase {
  const gimnasio = record.get(GIMNASIO_FIELD) as string[] | undefined;
  const cuposTotales = (record.get("Cupos totales") as number) ?? 0;
  const duracion = record.get("Duración") as number | undefined;
  const descuento = record.get("Descuento creditos") as number | undefined;
  const precio = record.get("Precio") as number | undefined;
  const tipo = firstSelectValue(record.get("Tipo"));
  const actividad = firstSelectValue(record.get("Actividad"));
  const descripcion = (record.get(DESCRIPCION_FIELD) as string)?.trim();
  const fotos = (record.get("Fotos") as Attachment[] | undefined) ?? [];
  const linkExterno = (record.get("Link reserva externa") as string | undefined)?.trim();
  return {
    id: record.id,
    name: (record.get("Clase") as string)?.trim() ?? "Sin nombre",
    credits: (record.get("Creditos") as number) ?? 0,
    descuentoCreditos: descuento !== undefined && descuento !== null ? descuento : null,
    precio: precio !== undefined && precio !== null ? precio : null,
    tipo: tipo === "A" || tipo === "B" ? tipo : null,
    cuposTotales,
    cuposDisponibles: Math.max(0, cuposTotales - reservados),
    fecha: (record.get("Horario") as string) ?? null,
    gimnasioId: gimnasio?.[0] ?? null,
    // El campo "Duración" es un Duration de Airtable → llega en segundos.
    duracionMinutos: duracion && duracion > 0 ? duracion / 60 : DEFAULT_DURACION_MINUTOS,
    actividad: actividad || null,
    descripcion: descripcion || null,
    proximamente: Boolean(record.get("Sepuedereservar")),
    premium: Boolean(record.get("Premium")),
    precioComunidad: (record.get("Precio comunidad") as number | undefined) ?? null,
    precioPublico: (record.get("Precio público") as number | undefined) ?? null,
    maxCreditosPremium: (record.get("Max creditos premium") as number | undefined) ?? 0,
    fotos: fotos.map((f) => attachmentDisplayUrl(f, "large")),
    fotosFull: fotos.map((f) => attachmentDisplayUrl(f, "full")),
    linkExterno: linkExterno && /^https?:\/\//i.test(linkExterno) ? linkExterno : null,
    soloFestivos: Boolean(record.get("Solo festivos")),
  };
}

/** Trae TODAS las clases con sus cupos calculados — es lo mismo sin
 * importar de qué gimnasio se pida, así que se cachea una sola vez (unos
 * segundos) y cada gimnasio filtra sobre el mismo resultado en vez de
 * repetir 2 escaneos completos de Airtable por cada uno que se visite. */
async function getAllClasesConCupos(): Promise<Clase[]> {
  return cached(CLASES_CON_CUPOS_CACHE_KEY, CACHE_TTL_MS, async () => {
    const base = getAirtableBase();
    // Se filtra en JS en vez de con filterByFormula: ARRAYJOIN sobre un campo
    // de enlace concatena los nombres de los registros vinculados, no sus IDs,
    // así que no se puede buscar el gimnasioId directamente en una fórmula.
    const [records, activeCounts, { gyms }] = await Promise.all([
      base("Clases").select().all(),
      getActiveReservationCounts(),
      getGyms(),
    ]);
    const modoFestivos = new Map(gyms.map((g) => [g.id, g.horarioFestivos]));

    return records
      .filter((record) => Boolean(record.get("Clase")))
      .map((record) => {
        const horario = record.get("Horario") as string | undefined;
        const key = horario ? `${record.id}|${horario}` : "";
        return mapRecordToClase(record, activeCounts.get(key) ?? 0);
      })
      .filter((clase) => claseAbiertaEnFecha(clase, modoFestivos.get(clase.gimnasioId ?? "")))
      // Gimnasio de vacaciones ese día (ver cierres.ts): la clase no se da.
      .filter(
        (clase) =>
          !clase.fecha || !clase.gimnasioId || !claseEnCierre(clase.gimnasioId, clase.fecha)
      );
  });
}

export async function getClassesForGym(gimnasioId: string): Promise<Clase[]> {
  const clases = await getAllClasesConCupos();
  return clases
    .filter((clase) => clase.gimnasioId === gimnasioId)
    .sort((a, b) => (a.fecha ?? "").localeCompare(b.fecha ?? ""));
}

/** Todas las clases de todos los gimnasios, con cupos — para la vista "Por
 * día" que agrega clases de toda la red en una sola lista. Reutiliza el
 * mismo resultado cacheado que getClassesForGym, así que no cuesta un
 * escaneo extra de Airtable. */
export async function getAllClasesDeTodosLosGimnasios(): Promise<Clase[]> {
  const clases = await getAllClasesConCupos();
  return clases
    .filter((clase) => clase.gimnasioId !== null)
    .sort((a, b) => (a.fecha ?? "").localeCompare(b.fecha ?? ""));
}

/** Todas las clases con fecha, de cualquier gimnasio — usado por el cron de
 * liquidaciones (no necesita cupos disponibles, así que no calcula reservas
 * activas por clase). */
export async function getAllClasesConFecha(): Promise<Clase[]> {
  const base = getAirtableBase();
  const records = await base("Clases").select().all();
  return records
    .filter((record) => Boolean(record.get("Clase")) && Boolean(record.get("Horario")))
    .map((record) => mapRecordToClase(record, 0));
}

export type UpdateCuposResult = { ok: true } | { ok: false; error: string };

/** Actualiza "Cupos totales" de una clase — para el panel de gimnasios
 * (ver /gimnasio/panel). Siempre revisa que la clase sea de verdad de ese
 * gimnasio antes de escribir: sin este chequeo, un gimnasio podría
 * editarle los cupos a otro con solo adivinar/probar un id de clase. */
export async function updateCuposTotales(
  claseId: string,
  gimnasioId: string,
  nuevoCupos: number
): Promise<UpdateCuposResult> {
  if (!Number.isInteger(nuevoCupos) || nuevoCupos < 0) {
    return { ok: false, error: "Los cupos deben ser un número entero mayor o igual a 0." };
  }

  const base = getAirtableBase();
  const record = await base("Clases").find(claseId).catch(() => null);
  if (!record) return { ok: false, error: "Esa clase no existe." };

  const gimnasio = record.get(GIMNASIO_FIELD) as string[] | undefined;
  if (gimnasio?.[0] !== gimnasioId) {
    return { ok: false, error: "Esa clase no es de tu gimnasio." };
  }

  const horario = record.get("Horario") as string | undefined;
  const reservasActivas = horario ? await countActiveReservationsForClase(claseId, horario) : 0;
  if (nuevoCupos < reservasActivas) {
    return {
      ok: false,
      error: `No puedes bajar los cupos a menos de ${reservasActivas} — ya hay ${reservasActivas} reserva${reservasActivas === 1 ? "" : "s"} confirmada${reservasActivas === 1 ? "" : "s"} para esta clase.`,
    };
  }

  await base("Clases").update([{ id: claseId, fields: { "Cupos totales": nuevoCupos } }], {
    typecast: true,
  });
  invalidateClasesCupos();
  return { ok: true };
}

export type ClaseTemplate = {
  /** Id de una fila existente de esta clase — se usa para copiar sus campos
   * al crear una nueva ocurrencia, nunca se muestra ni se edita. */
  templateId: string;
  name: string;
  credits: number;
  descripcion: string | null;
};

/** Las clases "conocidas" de un gimnasio, una por nombre — para que el
 * panel (ver /gimnasio/panel) solo deje armar un horario nuevo a partir de
 * una clase que ya existe, en vez de dejar que el gimnasio escriba nombre,
 * créditos, tipo, etc. a mano: esos campos a mano son justo donde se
 * cometen errores (un nombre mal escrito que no hace match en reportes, un
 * Tipo A/B mal puesto que paga de más o de menos). Se queda con la
 * ocurrencia más reciente de cada nombre como "plantilla" a copiar. */
export async function getClaseTemplatesForGym(gimnasioId: string): Promise<ClaseTemplate[]> {
  const clases = await getClassesForGym(gimnasioId);

  const porNombre = new Map<string, Clase>();
  for (const clase of clases) {
    const existente = porNombre.get(clase.name);
    if (!existente || (clase.fecha ?? "") > (existente.fecha ?? "")) {
      porNombre.set(clase.name, clase);
    }
  }

  return [...porNombre.values()]
    .map((clase) => ({
      templateId: clase.id,
      name: clase.name,
      credits: precioEfectivo(clase),
      descripcion: clase.descripcion,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export type CrearClaseResult = { ok: true; id: string } | { ok: false; error: string };

/** Crea una nueva ocurrencia de una clase ya existente del gimnasio, en un
 * horario nuevo — copia TODOS los campos de la plantilla (nombre, créditos,
 * descuento, precio, Tipo, actividad, descripción, duración) salvo Horario
 * y Cupos totales, que son los dos únicos que el gimnasio elige. A
 * propósito no deja mandar ningún otro campo por fuera de la plantilla —
 * ver getClaseTemplatesForGym sobre por qué. */
export async function crearClaseDesdeTemplate(params: {
  gimnasioId: string;
  templateId: string;
  horarioISO: string;
  cuposTotales: number;
}): Promise<CrearClaseResult> {
  if (!Number.isInteger(params.cuposTotales) || params.cuposTotales < 0) {
    return { ok: false, error: "Los cupos deben ser un número entero mayor o igual a 0." };
  }
  if (Number.isNaN(new Date(params.horarioISO).getTime())) {
    return { ok: false, error: "Esa fecha y hora no son válidas." };
  }

  const base = getAirtableBase();
  const template = await base("Clases").find(params.templateId).catch(() => null);
  if (!template) return { ok: false, error: "Esa clase no existe." };

  const gimnasio = template.get(GIMNASIO_FIELD) as string[] | undefined;
  if (gimnasio?.[0] !== params.gimnasioId) {
    return { ok: false, error: "Esa clase no es de tu gimnasio." };
  }

  type ClaseFieldValue = string | number | boolean | string[] | undefined;
  const fields: Record<string, ClaseFieldValue> = {
    Clase: (template.get("Clase") as string) ?? "",
    Creditos: (template.get("Creditos") as number) ?? 0,
    "Cupos totales": params.cuposTotales,
    Horario: new Date(params.horarioISO).toISOString(),
    [GIMNASIO_FIELD]: gimnasio,
  };
  const descuento = template.get("Descuento creditos") as number | undefined;
  if (descuento !== undefined && descuento !== null) fields["Descuento creditos"] = descuento;
  const precio = template.get("Precio") as number | undefined;
  if (precio !== undefined && precio !== null) fields.Precio = precio;
  const tipo = template.get("Tipo") as string | undefined;
  if (tipo) fields.Tipo = tipo;
  const actividad = template.get("Actividad") as string | undefined;
  if (actividad) fields.Actividad = actividad;
  const descripcion = template.get(DESCRIPCION_FIELD) as string | undefined;
  if (descripcion) fields[DESCRIPCION_FIELD] = descripcion;
  const duracion = template.get("Duración") as number | undefined;
  if (duracion !== undefined && duracion !== null) fields["Duración"] = duracion;

  const created = await base("Clases").create([{ fields }], { typecast: true });
  invalidateClasesCupos();
  return { ok: true, id: created[0].id };
}

export type EliminarClaseResult = { ok: true } | { ok: false; error: string };

/** Elimina una ocurrencia de clase — solo si no tiene ninguna reserva
 * activa. Si tiene, el gimnasio primero tendría que cancelarlas desde
 * Airtable (o esperar a que la persona misma las cancele) para no borrarle
 * la clase a alguien que ya pagó créditos por ella sin devolvérselos ni
 * avisarle. */
export async function eliminarClase(claseId: string, gimnasioId: string): Promise<EliminarClaseResult> {
  const base = getAirtableBase();
  const record = await base("Clases").find(claseId).catch(() => null);
  if (!record) return { ok: false, error: "Esa clase no existe." };

  const gimnasio = record.get(GIMNASIO_FIELD) as string[] | undefined;
  if (gimnasio?.[0] !== gimnasioId) {
    return { ok: false, error: "Esa clase no es de tu gimnasio." };
  }

  const horario = record.get("Horario") as string | undefined;
  const reservasActivas = horario ? await countActiveReservationsForClase(claseId, horario) : 0;
  if (reservasActivas > 0) {
    return {
      ok: false,
      error: `No puedes eliminar esta clase — tiene ${reservasActivas} reserva${reservasActivas === 1 ? "" : "s"} activa${reservasActivas === 1 ? "" : "s"}. Primero debe cancelarse cada una.`,
    };
  }

  await base("Clases").destroy([claseId]);
  invalidateClasesCupos();
  return { ok: true };
}

export async function getClaseById(id: string): Promise<Clase | null> {
  const base = getAirtableBase();
  try {
    const record = await base("Clases").find(id);
    const horario = record.get("Horario") as string | undefined;
    const reservados = horario ? await countActiveReservationsForClase(id, horario) : 0;
    return mapRecordToClase(record, reservados);
  } catch {
    return null;
  }
}

/** Igual que getClaseById pero sin calcular cuposDisponibles (evita un
 * escaneo completo de "Reservas" por cada llamada) — para listas como "Mis
 * reservas" que no muestran cupos, solo nombre/fecha/duración. */
export async function getClaseByIdBasic(id: string): Promise<Clase | null> {
  const base = getAirtableBase();
  try {
    const record = await base("Clases").find(id);
    return mapRecordToClase(record, 0);
  } catch {
    return null;
  }
}

const SIETE_DIAS_MS = 7 * 24 * 60 * 60 * 1000;
const LISTA_ESPERA_TABLE = "Lista de espera";

/** Para una clase puntual (claseId+fecha) que está a punto de adelantarse
 * de semana, arma las reservas tal como las vería el cron de liquidaciones
 * de 24h antes — mismo shape que buildOcurrenciaCounts espera. Se
 * resuelve en JS contra una lista ya traída de toda la tabla "Reservas"
 * (no se importa fetchAllReservasDetalle de reservations.ts a propósito:
 * ese archivo ya importa de este, y crearía un ciclo). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function reservasParaClaseYFecha(todasLasReservas: readonly any[], claseId: string, fechaISO: string) {
  return todasLasReservas
    .filter(
      (r) =>
        (r.get("Clase") as string[] | undefined)?.[0] === claseId &&
        (r.get("Fecha") as string | undefined) === fechaISO
    )
    .map((r) => ({
      estado: ((r.get("Estado") as string) ?? "Reservado").trim(),
      userName: ((r.get("Usuario") as string) ?? "Desconocido").trim(),
    }));
}

export type LiquidacionCreada = { gimnasio: string; clase: string; fecha: string; total: number };

/** Garantiza que esta ocurrencia esté sumada en la liquidación de su
 * quincena — usada tanto antes de que su fila de Clase se reutilice para
 * la semana siguiente (ver nota larga en renovarClasesPasadas) como por el
 * cron de respaldo diario (ver generarLiquidacionesFaltantes) que revisa
 * TODO lo que ya debería estar facturado, sin importar la razón por la que
 * no lo esté. Si esa ocurrencia puntual ya estaba incluida (el cron normal
 * de 24h antes ya la sumó, como debería ser lo normal), no hace nada y
 * devuelve null. Si el gimnasio no tiene info de facturación configurada,
 * se deja pasar igual que hace el cron de liquidaciones (nunca bloquea por
 * eso). */
async function asegurarLiquidacion(params: {
  record: { id: string; get: (field: string) => unknown };
  liquidacionesExistentes: Awaited<ReturnType<typeof fetchAllLiquidaciones>>;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  todasLasReservas: readonly any[];
}): Promise<LiquidacionCreada | null> {
  const { record, liquidacionesExistentes, todasLasReservas } = params;
  const horario = record.get("Horario") as string;
  const nombre = ((record.get("Clase") as string) ?? "").trim();
  const gimnasioId = (record.get(GIMNASIO_FIELD) as string[] | undefined)?.[0];
  if (!gimnasioId) return null;

  const claseKey = claseKeyForLiquidacion(nombre, horario);

  const gym = await getGymBillingInfo(gimnasioId);
  if (!gym) return null;

  const claseCredits = (record.get("Creditos") as number) ?? 0;
  const tipoRaw = firstSelectValue(record.get("Tipo"));
  const tipo = tipoRaw === "A" || tipoRaw === "B" ? tipoRaw : null;
  const precioClase = record.get("Precio") as number | undefined;
  const precio = precioClase !== undefined && precioClase !== null ? precioClase : gym.pricePerReservation;

  const reservas = reservasParaClaseYFecha(todasLasReservas, record.id, horario);
  const counts = buildOcurrenciaCounts(reservas, claseCredits, tipo, precio, {
    tipoA: gym.porcentajeTipoA,
    tipoB: gym.porcentajeTipoB,
  });

  const resultado = await agregarOcurrenciaALiquidacion({
    gimnasio: gym.name,
    claseKey,
    claseFechaISO: horario,
    fechaDePago: computeFechaDePago(horario),
    counts,
    liquidacionesExistentes,
  });

  if (resultado.yaIncluida) return null;
  return { gimnasio: gym.name, clase: claseKey, fecha: toBogotaDateString(horario), total: counts.totalAPagar };
}

type OcurrenciaReal = {
  gimnasioId: string;
  claseId: string;
  fechaISO: string;
  reservas: { estado: string; userName: string }[];
};

/** Agrupa las reservas CONFIRMADAS (todo menos "Cancelado on time") por
 * ocurrencia real: gimnasio + clase + la fecha exacta que quedó congelada
 * en cada Reserva al momento de reservar. Es clave usar la fecha de la
 * RESERVA, no el "Horario" actual de la fila de Clase — una clase
 * recurrente reutiliza la misma fila semana a semana (ver
 * renovarClasesPasadas, que adelanta el Horario +7 días en la misma fila),
 * así que para cualquier clase que ya rodó varias veces desde que alguien
 * reservó, su Horario actual ya no tiene nada que ver con la fecha real de
 * esa reserva. Usar el Horario actual acá fue justo el bug de la primera
 * versión de este archivo: creaba liquidaciones en $0 con la fecha de hoy
 * en vez de encontrar la plata real de la fecha en que pasó la clase. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function agruparReservasPorOcurrencia(todasLasReservas: readonly any[]): Map<string, OcurrenciaReal> {
  const grupos = new Map<string, OcurrenciaReal>();
  for (const r of todasLasReservas) {
    const estado = ((r.get("Estado") as string) ?? "Reservado").trim();
    if (estado === "Cancelado on time") continue;

    const claseId = (r.get("Clase") as string[] | undefined)?.[0];
    const gimnasioId = (r.get("Gimnasios") as string[] | undefined)?.[0];
    const fechaISO = r.get("Fecha") as string | undefined;
    if (!claseId || !gimnasioId || !fechaISO) continue;

    const userName = ((r.get("Usuario") as string) ?? "Desconocido").trim();
    const key = `${gimnasioId}|${claseId}|${fechaISO}`;
    const existente = grupos.get(key);
    if (existente) {
      existente.reservas.push({ estado, userName });
    } else {
      grupos.set(key, { gimnasioId, claseId, fechaISO, reservas: [{ estado, userName }] });
    }
  }
  return grupos;
}

/**
 * Red de seguridad diaria (ver /api/cron/liquidaciones-respaldo): revisa
 * TODAS las reservas confirmadas de clases que ya deberían estar
 * facturadas (empiezan en menos de 24h o ya pasaron) y crea la liquidación
 * de cualquiera que no la tenga — sin importar la razón por la que se
 * saltó el cron normal de 24h antes (/api/cron/liquidaciones, que corre
 * desde un servicio en Railway fuera de este repo, así que una falla ahí
 * no se puede diagnosticar desde el código). No reemplaza ese cron — este
 * nunca manda el PDF de asistentes ni el correo al gimnasio, solo se
 * asegura de que el registro de plata exista. Si crea algo, es porque el
 * mecanismo normal falló en algún punto — el llamador decide si avisar
 * por correo con la lista.
 *
 * A propósito NO crea liquidaciones en $0 para clases sin ninguna reserva
 * (a diferencia del cron normal de 24h antes) — esta red de seguridad
 * existe para no perder plata real, no para mantener un placeholder por
 * cada clase vacía; con cientos de clases en la tabla, intentar igualar
 * ese comportamiento exacto aquí multiplicaría las escrituras sin ningún
 * beneficio real.
 */
export async function generarLiquidacionesFaltantes(): Promise<{ creadas: LiquidacionCreada[] }> {
  const base = getAirtableBase();
  const [todasLasReservas, clases, liquidacionesExistentes] = await Promise.all([
    base("Reservas").select().all(),
    getAllClasesConFecha(),
    fetchAllLiquidaciones(),
  ]);

  const claseById = new Map(clases.map((c) => [c.id, c]));
  const grupos = agruparReservasPorOcurrencia(todasLasReservas);

  const now = Date.now();
  const LOCK_IN_HOURS = 24;
  const creadas: LiquidacionCreada[] = [];

  for (const { gimnasioId, claseId, fechaISO, reservas } of grupos.values()) {
    const hoursUntil = (new Date(fechaISO).getTime() - now) / (1000 * 60 * 60);
    if (hoursUntil > LOCK_IN_HOURS) continue; // todavía se puede cancelar gratis

    const clase = claseById.get(claseId);
    if (!clase) continue; // la fila de Clase ya no existe (se borró) — nada de donde sacar credits/tipo/precio

    const gym = await getGymBillingInfo(gimnasioId);
    if (!gym) continue;

    const fecha = toBogotaDateString(fechaISO);
    const claseKey = claseKeyForLiquidacion(clase.name, fechaISO);

    const precio = clase.precio ?? gym.pricePerReservation;
    const counts = buildOcurrenciaCounts(reservas, clase.credits, clase.tipo, precio, {
      tipoA: gym.porcentajeTipoA,
      tipoB: gym.porcentajeTipoB,
    });

    const resultado = await agregarOcurrenciaALiquidacion({
      gimnasio: gym.name,
      claseKey,
      claseFechaISO: fechaISO,
      fechaDePago: computeFechaDePago(fechaISO),
      counts,
      liquidacionesExistentes,
    });

    if (resultado.yaIncluida) continue;
    creadas.push({ gimnasio: gym.name, clase: claseKey, fecha, total: counts.totalAPagar });
  }

  return { creadas };
}

/**
 * Hace rodar el calendario de clases semana a semana sin que nadie tenga
 * que volver a cargarlas — pensada para correr una vez al día (ver
 * /api/cron/renovar-clases). Para cada clase cuyo DÍA (hora de Bogotá) ya
 * terminó por completo, adelanta su propio "Horario" 7 días exactos (misma
 * hora del día) — misma fila, no una nueva, para que la pestaña de Clases en
 * Airtable no crezca sin parar. Los cupos quedan tal cual estaban (si el
 * gimnasio los cambió antes de que pasara el día, esos son los que
 * siguen); para que eso sea correcto hace falta que los cupos disponibles
 * se calculen por clase+fecha y no solo por clase — ver
 * countActiveReservationsForClase y getActiveReservationClaseIds — porque
 * la misma fila ahora representa una semana distinta cada vez. Nunca toca
 * "Reservas".
 *
 * Antes de adelantar cada clase, se asegura de que su liquidación de la
 * semana que está por terminar ya exista (ver asegurarLiquidacion) — si
 * la fila se reutiliza para la
 * semana nueva sin que esto corra antes, esa semana queda sin ninguna
 * forma de recuperarse después (el cron de 24h antes ya no la va a ver, su
 * "Horario" para ese entonces ya es el de la semana siguiente). Esto fue
 * justo lo que pasó con la semana del 17 de septiembre de 2026, corregido
 * a mano una vez — este seguro es para que no se repita.
 *
 * Nunca toca las clases del gimnasio "Experiencias" (ver
 * esGimnasioDeExperiencias en gyms.ts) — esas son eventos puntuales de
 * UNIQUE, no clases recurrentes, así que no deben reaparecer solas una
 * semana después. Dejarlas afuera de este cron fue justo lo que faltó
 * cuando "Brunch + Yoga" se duplicó sobre una fecha real el 12 de octubre
 * de 2026 (resuelto a mano esa vez).
 *
 * Idempotente: una clase ya adelantada queda con fecha futura, así que la
 * próxima corrida la salta sola (no hay nada que marcar aparte).
 */
/** Misma hora del día (Bogotá), en el primer festivo después de `hoy`
 * ("YYYY-MM-DD") — para renovar las clases "Solo festivos". */
export function moverAlSiguienteFestivo(horario: string, hoy: string): string {
  const dia = (ymd: string) => Date.UTC(Number(ymd.slice(0, 4)), Number(ymd.slice(5, 7)) - 1, Number(ymd.slice(8, 10)));
  const dias = Math.round((dia(siguienteFestivo(hoy)) - dia(toBogotaDateString(horario))) / 86_400_000);
  return new Date(new Date(horario).getTime() + dias * 86_400_000).toISOString();
}

export async function renovarClasesPasadas(): Promise<{ renovadas: number }> {
  const base = getAirtableBase();
  const [records, { gyms }] = await Promise.all([
    base("Clases")
      .select({ filterByFormula: 'AND({Clase} != "", {Horario} != "")' })
      .all(),
    getGyms(),
  ]);

  const idsExperiencias = new Set(
    gyms.filter((g) => esGimnasioDeExperiencias(g.name)).map((g) => g.id)
  );

  const hoy = toBogotaDateString(new Date().toISOString());

  const pendientes = records.filter((record) => {
    const gimnasioId = (record.get(GIMNASIO_FIELD) as string[] | undefined)?.[0];
    if (gimnasioId && idsExperiencias.has(gimnasioId)) return false;

    const horario = record.get("Horario") as string;
    return toBogotaDateString(horario) < hoy; // ese día ya terminó
  });

  if (pendientes.length === 0) return { renovadas: 0 };

  const [liquidacionesExistentes, todasLasReservas] = await Promise.all([
    fetchAllLiquidaciones(),
    base("Reservas").select().all(),
  ]);

  for (const record of pendientes) {
    await asegurarLiquidacion({ record, liquidacionesExistentes, todasLasReservas });
  }

  const porActualizar: { id: string; fields: { Horario: string } }[] = [];
  const idsQueAvanzan = new Set<string>();

  for (const record of pendientes) {
    const horario = record.get("Horario") as string;
    const siguienteHorario = record.get("Solo festivos")
      ? moverAlSiguienteFestivo(horario, hoy)
      : new Date(new Date(horario).getTime() + SIETE_DIAS_MS).toISOString();
    porActualizar.push({ id: record.id, fields: { Horario: siguienteHorario } });
    idsQueAvanzan.add(record.id);
  }

  for (let i = 0; i < porActualizar.length; i += 10) {
    await base("Clases").update(porActualizar.slice(i, i + 10), { typecast: true });
  }

  await expirarListaDeEsperaDeClasesQueAvanzan(idsQueAvanzan);
  invalidateClasesCupos();

  return { renovadas: porActualizar.length };
}

/** Al adelantar una clase a la semana siguiente, nadie se queda
 * "Esperando" de la semana que ya pasó: si alguien nunca se promovió ni se
 * salió de la lista, su entrada se cierra sola, porque "Lista de espera"
 * guarda a qué clase corresponde pero no a qué fecha exacta (ver
 * WaitlistEntry en waitlist.ts) — si no se cerrara, se vería como si
 * estuviera esperando la clase de la semana nueva sin haberse anotado.
 * Se usa el nombre de tabla directo (no se importa waitlist.ts) para no
 * crear un ciclo de imports: waitlist.ts ya importa de este archivo. */
async function expirarListaDeEsperaDeClasesQueAvanzan(claseIds: Set<string>): Promise<void> {
  const base = getAirtableBase();
  const records = await base(LISTA_ESPERA_TABLE)
    .select({ filterByFormula: '{Estado} = "Esperando"' })
    .all();

  const porExpirar = records
    .filter((r) => claseIds.has((r.get("Clase") as string) ?? ""))
    .map((r) => ({ id: r.id, fields: { Estado: "Cancelado" } }));

  for (let i = 0; i < porExpirar.length; i += 10) {
    await base(LISTA_ESPERA_TABLE).update(porExpirar.slice(i, i + 10), { typecast: true });
  }
}
