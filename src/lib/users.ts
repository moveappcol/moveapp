import { getAirtableBase, escapeFormulaValue } from "./airtable";
import type { TipoDocumento, Genero } from "./documento";

export type UserCredits = {
  recordId: string;
  credits: number;
  vencimiento: string | null;
  nombre: string | null;
  apellido: string | null;
  tipoDocumento: string | null;
  cedula: string | null;
  fechaNacimiento: string | null;
  telefono: string | null;
  genero: string | null;
  terminosAceptados: boolean;
  tratamientoDatosAceptado: boolean;
  marketingAceptado: boolean;
  perfilCompleto: boolean;
  pushToken: string | null;
  /** false solo si la persona denegó explícitamente el permiso de App
   * Tracking Transparency en la app — true por defecto (cuenta nunca
   * preguntada, o vino de la web, donde ATT no aplica). */
  trackingConsent: boolean;
};

/**
 * Esquema en Airtable — tabla "usuarios" (nombre en minúscula):
 *   - Correo                          (texto, igual al correo de la cuenta de Clerk)
 *   - Creditos                        (número)
 *   - Vencimiento                     (fecha)
 *   - Nombre                          (texto)
 *   - Apellido                        (texto)
 *   - "Teléfono"                      (texto — con tilde)
 *   - "Tipo de documento"             (selección: ver TIPOS_DOCUMENTO en lib/documento.ts)
 *   - "Número de documento"           (texto — el número del documento, sea cual sea el tipo;
 *      OJO: en la tabla "Reservas" el campo equivalente sigue llamándose "Cedula")
 *   - "Fecha de nacimiento "           (fecha — se valida que sea mayor de 18 años al guardar)
 *   - "Terminos aceptados"            (casilla)
 *   - "Tratamiento de datos aceptado" (casilla)
 *   - " Marketing aceptado"           (casilla — OJO: trae un espacio al inicio del nombre;
 *      opcional, la persona puede no aceptar)
 *   - "Perfil completo"               (casilla — true cuando ya llenó todo el formulario)
 *   - Género                          (selección: ver GENEROS en lib/documento.ts — usada para
 *      filtrar gimnasios "solo_mujeres"/"solo_hombres" en la grilla)
 *   - Pushtoken                       (texto — token de notificaciones push de Expo, se guarda
 *      cuando la persona inicia sesión en la app móvil; null/vacío en la web)
 *   - TrackingConsent                 (texto — "denied" solo si denegó el permiso de App Tracking
 *      Transparency en la app; cualquier otro valor o vacío = se asume permitido. Es texto y no
 *      casilla a propósito: una casilla sin marcar es indistinguible de "nunca se le preguntó",
 *      y aquí sí importa la diferencia)
 */
const USUARIOS_TABLE = "usuarios";

export async function getUserCreditsByEmail(email: string): Promise<UserCredits | null> {
  const base = getAirtableBase();
  const records = await base(USUARIOS_TABLE)
    .select({
      filterByFormula: `LOWER({Correo}) = LOWER("${escapeFormulaValue(email)}")`,
      maxRecords: 1,
    })
    .all();

  const record = records[0];
  if (!record) return null;

  return {
    recordId: record.id,
    credits: (record.get("Creditos") as number) ?? 0,
    vencimiento: (record.get("Vencimiento") as string) ?? null,
    nombre: (record.get("Nombre") as string) || null,
    apellido: (record.get("Apellido") as string) || null,
    tipoDocumento: (record.get("Tipo de documento") as string) || null,
    cedula: (record.get("Número de documento") as string) || null,
    fechaNacimiento: (record.get("Fecha de nacimiento ") as string) || null,
    telefono: (record.get("Teléfono") as string) || null,
    genero: (record.get("Género") as string) || null,
    terminosAceptados: Boolean(record.get("Terminos aceptados")),
    tratamientoDatosAceptado: Boolean(record.get("Tratamiento de datos aceptado")),
    marketingAceptado: Boolean(record.get(" Marketing aceptado")),
    perfilCompleto: Boolean(record.get("Perfil completo")),
    pushToken: (record.get("Pushtoken") as string) || null,
    trackingConsent: (record.get("TrackingConsent") as string) !== "denied",
  };
}

/** Crea o actualiza (atómicamente, del lado de Airtable) el registro de
 * "usuarios" que coincide con el correo dado. Usamos performUpsert en vez
 * de "buscar y luego crear si no existe": ese patrón tenía una condición de
 * carrera real — si dos llamadas caían casi al mismo tiempo (como pasa acá,
 * saveTrackingConsent y savePushToken se disparan en paralelo desde el
 * mismo useEffect en la app móvil), ambas veían "no existe" y creaban un
 * registro duplicado. performUpsert deja que el propio Airtable decida.
 *
 * Los tipos de la librería "airtable" no conocen performUpsert ni un
 * registro sin `id` en `.update()` (ambos se agregaron a la API REST
 * después de que se escribieran esos tipos), de ahí el `as unknown as`. */
async function upsertUsuarioPorCorreo(email: string, fields: Record<string, unknown>): Promise<void> {
  const base = getAirtableBase();
  const update = base(USUARIOS_TABLE).update as unknown as (
    records: { fields: Record<string, unknown> }[],
    opts: { performUpsert: { fieldsToMergeOn: string[] } }
  ) => Promise<unknown>;
  await update([{ fields: { Correo: email, ...fields } }], {
    performUpsert: { fieldsToMergeOn: ["Correo"] },
  });
}

/** Guarda que la persona denegó (o volvió a permitir) el rastreo de App
 * Tracking Transparency en la app. Crea el registro en "usuarios" si
 * todavía no existe. */
export async function saveTrackingConsent(email: string, granted: boolean): Promise<void> {
  await upsertUsuarioPorCorreo(email, { TrackingConsent: granted ? "" : "denied" });
}

/** Guarda (o borra, si `token` es null) el token de push de la persona.
 * Crea el registro en "usuarios" si todavía no existe (puede pasar antes
 * de completar el perfil). */
export async function savePushToken(email: string, token: string | null): Promise<void> {
  await upsertUsuarioPorCorreo(email, { Pushtoken: token ?? "" });
}

/** Borra la cuenta de la persona: elimina su registro de "usuarios" en
 * Airtable (créditos, perfil, todo) y su cuenta de Clerk (correo y
 * contraseña dejan de funcionar para iniciar sesión). El historial de
 * pagos vive en otra tabla y no se toca aquí — se conserva por obligación
 * contable, como está descrito en /eliminar-cuenta. */
export async function deleteUserAccount(clerkUserId: string, email: string): Promise<void> {
  // Primero Clerk: es lo que de verdad le "borra la cuenta" a la persona
  // (deja de poder iniciar sesión). Si esto falla, no se tocó nada más —
  // se puede reintentar sin dejar un estado a medias.
  const secretKey = process.env.CLERK_SECRET_KEY;
  if (!secretKey) throw new Error("Falta CLERK_SECRET_KEY.");
  const res = await fetch(`https://api.clerk.com/v1/users/${clerkUserId}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${secretKey}` },
  });
  if (!res.ok) {
    throw new Error(`No se pudo borrar la cuenta de Clerk (status ${res.status}).`);
  }

  // El acceso ya quedó revocado, que es lo esencial. Si esto falla, queda
  // un registro huérfano en Airtable (créditos, perfil) sin dueño que
  // pueda iniciar sesión — no afecta a la persona, se limpia aparte.
  const base = getAirtableBase();
  const existing = await getUserCreditsByEmail(email);
  if (existing) {
    await base(USUARIOS_TABLE).destroy([existing.recordId]).catch(() => {});
  }
}

export type CompleteProfileParams = {
  email: string;
  nombre: string;
  apellido: string;
  telefono: string;
  tipoDocumento: TipoDocumento;
  cedula: string;
  fechaNacimiento: string;
  genero: Genero;
  terminosAceptados: boolean;
  tratamientoDatosAceptado: boolean;
  marketingAceptado: boolean;
};

/** Guarda el perfil completo de la persona (nombre, teléfono, documento,
 * consentimientos) — crea el registro en "usuarios" si todavía no existe.
 * Pasa justo después de crear la cuenta, antes de comprar cualquier plan. */
export async function completeProfile(params: CompleteProfileParams): Promise<void> {
  const base = getAirtableBase();
  const existing = await getUserCreditsByEmail(params.email);

  const fields = {
    Correo: params.email,
    Nombre: params.nombre,
    Apellido: params.apellido,
    "Teléfono": params.telefono,
    "Tipo de documento": params.tipoDocumento,
    "Número de documento": params.cedula,
    "Fecha de nacimiento ": params.fechaNacimiento,
    "Género": params.genero,
    "Terminos aceptados": params.terminosAceptados,
    "Tratamiento de datos aceptado": params.tratamientoDatosAceptado,
    " Marketing aceptado": params.marketingAceptado,
    "Perfil completo": true,
  };

  if (existing) {
    await base(USUARIOS_TABLE).update([{ id: existing.recordId, fields }], { typecast: true });
    return;
  }

  await base(USUARIOS_TABLE).create([{ fields: { ...fields, Creditos: 0 } }], { typecast: true });
}

export async function deductCredits(recordId: string, amount: number): Promise<number> {
  const base = getAirtableBase();
  const record = await base(USUARIOS_TABLE).find(recordId);
  const current = (record.get("Creditos") as number) ?? 0;
  const next = Math.max(0, current - amount);
  await base(USUARIOS_TABLE).update([{ id: recordId, fields: { Creditos: next } }]);
  return next;
}

export async function addCredits(recordId: string, amount: number): Promise<number> {
  const base = getAirtableBase();
  const record = await base(USUARIOS_TABLE).find(recordId);
  const current = (record.get("Creditos") as number) ?? 0;
  const next = current + amount;
  await base(USUARIOS_TABLE).update([{ id: recordId, fields: { Creditos: next } }]);
  return next;
}

function oneMonthFrom(dateISO: string): string {
  const d = new Date(dateISO);
  d.setMonth(d.getMonth() + 1);
  return d.toISOString().slice(0, 10);
}

/** Acredita una compra confirmada por Wompi. Crea el registro en "usuarios"
 * si la persona compra por primera vez. Comprar un plan extiende el
 * vencimiento 1 mes (desde `fechaBase`, o desde hoy si no se pasa — usado
 * por promos de prepago donde el plan empieza a correr en una fecha
 * futura); comprar un adicional solo suma créditos. */
export async function addCreditsByEmail(
  email: string,
  amount: number,
  extendVencimiento: boolean,
  fechaBase?: string
): Promise<void> {
  const base = getAirtableBase();
  const existing = await getUserCreditsByEmail(email);

  const vencimiento = extendVencimiento ? oneMonthFrom(fechaBase ?? new Date().toISOString()) : undefined;

  if (existing) {
    await base(USUARIOS_TABLE).update([
      {
        id: existing.recordId,
        fields: { Creditos: existing.credits + amount, ...(vencimiento && { Vencimiento: vencimiento }) },
      },
    ]);
    return;
  }

  await base(USUARIOS_TABLE).create([
    { fields: { Correo: email, Creditos: amount, ...(vencimiento && { Vencimiento: vencimiento }) } },
  ]);
}

/** Deja el saldo en un valor exacto y corre el vencimiento un mes desde
 * hoy — para la renovación de un plan, que no suma a lo que sobró (ver
 * acreditarRenovacion en renovacion-creditos.ts). */
export async function setCreditsByEmail(email: string, amount: number): Promise<void> {
  const base = getAirtableBase();
  const existing = await getUserCreditsByEmail(email);
  const vencimiento = oneMonthFrom(new Date().toISOString());
  if (existing) {
    await base(USUARIOS_TABLE).update([
      { id: existing.recordId, fields: { Creditos: amount, Vencimiento: vencimiento } },
    ]);
    return;
  }
  await base(USUARIOS_TABLE).create([{ fields: { Correo: email, Creditos: amount, Vencimiento: vencimiento } }]);
}

/** Revierte los créditos de una compra que ya se había acreditado y luego
 * se anuló (ej. reembolso manual desde el dashboard de Wompi) — nunca deja
 * el saldo negativo. No toca "Vencimiento": revertir la fecha exacta de un
 * plan requeriría saber cuál era antes de esa compra, y no se guarda. */
export async function deductCreditsByEmail(email: string, amount: number): Promise<void> {
  const base = getAirtableBase();
  const existing = await getUserCreditsByEmail(email);
  if (!existing) return;
  const next = Math.max(0, existing.credits - amount);
  await base(USUARIOS_TABLE).update([{ id: existing.recordId, fields: { Creditos: next } }]);
}
