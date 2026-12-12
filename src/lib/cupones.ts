import { getAirtableBase, escapeFormulaValue } from "./airtable";
import { addCreditsByEmail } from "./users";
import { getSubscriptionByEmail } from "./subscriptions";

/** Mientras dure el lanzamiento, cualquier plan pagado ANTES de esta fecha
 * empieza a correr ese día (no desde hoy) — nadie paga ahora y le vuelven a
 * cobrar antes del lanzamiento, use o no un cupón. Borra/ajusta esto cuando
 * termine la promo. */
export const LANZAMIENTO_INICIO_DIFERIDO = "2026-09-28";

/** Cupón que se intenta aplicar por defecto a cualquier persona, sin
 * necesidad de un link de campaña — mientras siga activo en Airtable. Un
 * ?cupon= capturado de la URL (ver coupon-capture.tsx) tiene prioridad sobre
 * este default. También se usa para mostrar el precio ya descontado en la
 * sección de planes del home (ver plans-section.tsx) — un solo lugar para
 * no desincronizar el código del cupón. */
export const DEFAULT_COUPON_CODE = "UNIQUE1";

/** Un `inicioDiferido` ya pasado (promo vencida, o ya pasamos la fecha de
 * lanzamiento) se ignora — el plan simplemente empieza hoy, como siempre. */
export function fechaInicioVigente(inicioDiferido: string | null): string | undefined {
  if (!inicioDiferido) return undefined;
  const hoy = new Date().toISOString().slice(0, 10);
  return inicioDiferido >= hoy ? inicioDiferido : undefined;
}

/** El campo "Fecha de expiración" en Airtable es solo el día, sin hora —
 * "expira el 3 de octubre" quiere decir que el cupón sigue válido TODO ese
 * día en Bogotá, hasta las 11:59:59 pm. `new Date("2026-10-03")` a secas
 * interpreta eso como medianoche UTC de ese día, que en Bogotá (UTC-5, sin
 * horario de verano) cae como las 7pm del día ANTERIOR — casi 29 horas antes
 * de lo que de verdad se quiso decir. Este helper calcula el instante
 * correcto: la medianoche de Bogotá del día SIGUIENTE (osea, las 05:00 UTC
 * de ese día siguiente). */
function finDeDiaBogota(fechaISO: string): number {
  const [y, m, d] = fechaISO.slice(0, 10).split("-").map(Number);
  return Date.UTC(y, m - 1, d + 1, 5, 0, 0);
}

/** - "Créditos gratis": se canjean solos, sin pagar nada.
 * - "Descuento": porcentaje menos en el primer cobro de un plan.
 * - "Créditos con plan": créditos de regalo que se suman al comprar el
 *   PRIMER plan (quien ya tuvo un plan no puede usarlo), sin cambiar el
 *   precio — ej. COUNTRY da 5 créditos extra. */
export type TipoCupon = "Créditos gratis" | "Descuento" | "Créditos con plan";

export type Cupon = {
  recordId: string;
  codigo: string;
  tipo: TipoCupon;
  creditos: number | null;
  descuentoPorcentaje: number | null;
  usosMaximos: number | null;
  usosActuales: number;
  fechaExpiracion: string | null;
  /** Solo para cupones de "Descuento" en la web: si está presente, el
   * vencimiento/próximo cobro del plan se calculan desde esta fecha (no
   * desde hoy) — para promos de prepago tipo "paga ahora, tu plan empieza
   * a correr el [fecha]". */
  inicioDiferido: string | null;
};

/**
 * Esquema en Airtable — tabla "Cupones":
 *   - Codigo             (texto, sin tilde — se compara sin importar mayúsculas/espacios)
 *   - Tipo                (selección MÚLTIPLE — solo se usa el primer valor: "Créditos gratis" | "Descuento" | "Créditos con plan")
 *   - Créditos             (número — para tipo "Créditos gratis" o "Créditos con plan")
 *   - Descuento              (número — porcentaje, ej. 20 = 20%, para tipo "Descuento")
 *   - Activo                  (selección MÚLTIPLE — no es casilla; se considera activo si
 *      el primer valor es la cadena "true")
 *   - "Usos máximos "           (número, opcional — vacío = ilimitado)
 *   - "Usos actuales "           (número — se incrementa cada vez que se redime)
 *   - "Fecha de expiración "      (fecha, opcional)
 *   - Inicio                      (fecha, opcional — ver Cupon.inicioDiferido arriba)
 */
const CUPONES_TABLE = "Cupones";

/** Sin guiones ni espacios: las tarjetas físicas traen el código como
 * "UBFY-UGU9" y mucha gente lo escribe pegado ("UBFYUGU9") — igual que
 * codigoComparable en regalos.ts. */
function normalizeCode(code: string): string {
  return code.toUpperCase().replace(/[-\s]/g, "");
}

function mapRecordToCupon(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  record: any
): Cupon | null {
  const codigo = ((record.get("Codigo") as string) ?? "").trim();
  const tipo = (record.get("Tipo") as string[] | undefined)?.[0] ?? "";
  if (!codigo || (tipo !== "Créditos gratis" && tipo !== "Descuento" && tipo !== "Créditos con plan")) return null;

  return {
    recordId: record.id,
    codigo,
    tipo,
    creditos: (record.get("Créditos") as number) ?? null,
    descuentoPorcentaje: (record.get("Descuento") as number) ?? null,
    usosMaximos: (record.get("Usos máximos ") as number) ?? null,
    usosActuales: (record.get("Usos actuales ") as number) ?? 0,
    fechaExpiracion: (record.get("Fecha de expiración ") as string) ?? null,
    inicioDiferido: (record.get("Inicio") as string) ?? null,
  };
}

export type CuponValidationResult =
  | { ok: true; cupon: Cupon }
  | { ok: false; error: string };

/** Valida que el cupón exista, esté activo, no haya expirado y no haya
 * agotado sus usos. No lo marca como usado — eso pasa solo al redimirlo.
 *
 * Antes traía la tabla "Cupones" COMPLETA en cada llamada — y esto se
 * dispara solo, sin que nadie escriba nada, cada vez que alguien ABRE la
 * página de pago de un plan (el cupón por defecto se intenta aplicar al
 * cargar). Una de las páginas más visitadas del sitio haciendo un
 * select().all() en cada carga fue una causa fuerte de pasarse el límite
 * mensual de llamadas a Airtable. Ahora se filtra por código del lado del
 * servidor — sin guiones ni espacios en los dos lados, como normalizeCode
 * en JS. */
export async function validateCoupon(code: string): Promise<CuponValidationResult> {
  const base = getAirtableBase();
  const target = normalizeCode(code);
  if (!target) return { ok: false, error: "Ese cupón no existe." };
  const records = await base(CUPONES_TABLE)
    .select({
      filterByFormula: `SUBSTITUTE(SUBSTITUTE(UPPER({Codigo}), "-", ""), " ", "") = "${escapeFormulaValue(target)}"`,
      maxRecords: 1,
    })
    .all();
  const record = records[0];

  if (!record) return { ok: false, error: "Ese cupón no existe." };

  const activo = (record.get("Activo") as string[] | undefined)?.[0] === "true";
  if (!activo) return { ok: false, error: "Ese cupón ya no está activo." };

  const cupon = mapRecordToCupon(record);
  if (!cupon) return { ok: false, error: "Ese cupón no está configurado correctamente." };

  if (cupon.fechaExpiracion && finDeDiaBogota(cupon.fechaExpiracion) < Date.now()) {
    return { ok: false, error: "Ese cupón ya expiró." };
  }

  if (cupon.usosMaximos !== null && cupon.usosActuales >= cupon.usosMaximos) {
    return { ok: false, error: "Ese cupón ya alcanzó el máximo de usos." };
  }

  if ((cupon.tipo === "Créditos gratis" || cupon.tipo === "Créditos con plan") && (!cupon.creditos || cupon.creditos <= 0)) {
    return { ok: false, error: "Ese cupón no tiene créditos configurados." };
  }

  if (cupon.tipo === "Descuento" && (!cupon.descuentoPorcentaje || cupon.descuentoPorcentaje <= 0)) {
    return { ok: false, error: "Ese cupón no tiene un descuento configurado." };
  }

  return { ok: true, cupon };
}

/** Marca el cupón como usado una vez más — se llama solo después de que la
 * acción que depende de él (redimir créditos o cobrar con descuento) tuvo
 * éxito. */
export async function markCouponRedeemed(recordId: string, usosActuales: number): Promise<void> {
  const base = getAirtableBase();
  await base(CUPONES_TABLE).update([{ id: recordId, fields: { "Usos actuales ": usosActuales + 1 } }]);
}

export type CuponCompraPlan = {
  descuento?: number;
  fechaInicio?: string;
  creditosExtra?: number;
  recordId: string;
  usosActuales: number;
};

/** El cupón escrito al comprar un plan (web y app), ya revisado en el
 * servidor — nunca confiar en lo que validó el navegador. Un "Créditos
 * con plan" solo sirve si la persona nunca ha tenido un plan (no tiene
 * fila en Suscripciones, en ningún estado). */
export async function cuponParaCompraDePlan(
  code: string,
  correo: string
): Promise<{ ok: true; cupon: CuponCompraPlan } | { ok: false; error: string }> {
  const validated = await validateCoupon(code);
  if (!validated.ok) return validated;
  const { cupon } = validated;
  if (cupon.tipo === "Créditos gratis") {
    return { ok: false, error: "Ese cupón no aplica a un pago con tarjeta." };
  }
  if (cupon.tipo === "Créditos con plan") {
    if (await getSubscriptionByEmail(correo)) {
      return { ok: false, error: "Ese código es solo para tu primer plan en UNIQUE." };
    }
    return { ok: true, cupon: { creditosExtra: cupon.creditos ?? 0, recordId: cupon.recordId, usosActuales: cupon.usosActuales } };
  }
  return {
    ok: true,
    cupon: {
      descuento: (cupon.descuentoPorcentaje ?? 0) / 100,
      fechaInicio: fechaInicioVigente(cupon.inicioDiferido),
      recordId: cupon.recordId,
      usosActuales: cupon.usosActuales,
    },
  };
}

export type RedeemFreeCouponResult = { ok: true; credits: number } | { ok: false; error: string };

/** Canjea un cupón de "Créditos gratis": suma los créditos directo a la
 * cuenta, sin pasar por Wompi ni pedir tarjeta. No activa ni renueva
 * ninguna suscripción — es un abono único. Comparten esta lógica la web
 * (ver redeemFreeCoupon en suscripcion/actions.ts) y la app (ver
 * api/mobile/cupon/canjear). */
export async function redeemFreeCouponForEmail(email: string, code: string): Promise<RedeemFreeCouponResult> {
  const validated = await validateCoupon(code);
  if (!validated.ok) return { ok: false, error: validated.error };
  if (validated.cupon.tipo !== "Créditos gratis") {
    return { ok: false, error: "Ese cupón no es de créditos gratis." };
  }

  const creditos = validated.cupon.creditos ?? 0;
  await addCreditsByEmail(email, creditos, false);
  await markCouponRedeemed(validated.cupon.recordId, validated.cupon.usosActuales);

  return { ok: true, credits: creditos };
}
