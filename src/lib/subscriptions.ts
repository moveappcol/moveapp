import { getAirtableBase, escapeFormulaValue } from "./airtable";
import { withLock } from "./server-cache";
import { TRIAL_PLAN } from "./credits-pricing";

/**
 * Esquema en Airtable — tabla "Suscripciones" (una fila por persona con
 * suscripción activa o inactiva; se reutiliza la misma fila si vuelve a
 * suscribirse):
 *   - Correo               (texto)
 *   - Plan                 (texto — id del catálogo, ej. "plan-starter")
 *   - WompiPaymentSourceId (texto — id de la tarjeta guardada en Wompi)
 *   - Estado               (selección: "Activa" | "Cancelada" | "Pago fallido")
 *   - ProximoCobro         (fecha)
 *   - PlanSiguiente        (texto — plan al que cambia en la próxima renovación, si aplica)
 *   - CreditosVencidos     (casilla — true cuando el plan terminó sin renovarse
 *      (cancelado o pago fallido) y ya se le quitaron los créditos del plan que
 *      sobraron, ver vencerCreditosDePlanesTerminados; se desmarca al renovar
 *      o al volver a suscribirse)
 *   - InicioPlan           (fecha — preventa de enero, ver preventa-enero.ts:
 *      el día que eligió para que empiece el plan)
 *   - CreditosPendientes   (número — créditos ya pagados que se entregan en
 *      InicioPlan, ver activarPlanesProgramados; 0 cuando ya se entregaron)
 */
const SUSCRIPCIONES_TABLE = "Suscripciones";

export type SubscriptionEstado = "Activa" | "Cancelada" | "Pago fallido" | "Prueba";

export type Subscription = {
  id: string;
  correo: string;
  plan: string;
  paymentSourceId: number;
  estado: SubscriptionEstado;
  proximoCobro: string | null;
  planSiguiente: string | null;
  creditosVencidos: boolean;
  inicioPlan: string | null;
  creditosPendientes: number;
};

function mapRecordToSubscription(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  record: any
): Subscription {
  return {
    id: record.id,
    correo: (record.get("Correo") as string) ?? "",
    plan: (record.get("Plan") as string) ?? "",
    paymentSourceId: Number(record.get("WompiPaymentSourceId")) || 0,
    estado: ((record.get("Estado") as string) ?? "Activa") as SubscriptionEstado,
    proximoCobro: (record.get("ProximoCobro") as string) ?? null,
    planSiguiente: (record.get("PlanSiguiente") as string) || null,
    creditosVencidos: Boolean(record.get("CreditosVencidos")),
    inicioPlan: (record.get("InicioPlan") as string) || null,
    creditosPendientes: Number(record.get("CreditosPendientes")) || 0,
  };
}

export async function getSubscriptionByEmail(email: string): Promise<Subscription | null> {
  const base = getAirtableBase();
  const records = await base(SUSCRIPCIONES_TABLE)
    .select({ filterByFormula: `LOWER({Correo}) = LOWER("${escapeFormulaValue(email)}")`, maxRecords: 1 })
    .all();
  const record = records[0];
  return record ? mapRecordToSubscription(record) : null;
}

function oneMonthFrom(dateISO: string): string {
  const d = new Date(dateISO);
  d.setMonth(d.getMonth() + 1);
  return d.toISOString().slice(0, 10);
}

/** Crea o reactiva la suscripción de una persona (primer cobro exitoso).
 *
 * El cobro sincrónico (al suscribirse) y el webhook de Wompi pueden confirmar
 * el mismo pago casi al mismo tiempo — sin este candado, los dos podían
 * revisar "¿ya existe?" antes de que cualquiera alcanzara a crear la fila, y
 * terminaban creando una cada uno para la misma persona (visto en
 * producción). El candado es por correo, así que solo serializa entre sí a
 * las llamadas de la misma persona, no afecta a las demás. */
export async function upsertSubscription(params: {
  correo: string;
  plan: string;
  paymentSourceId: number;
  /** Ver Cupon.inicioDiferido — si se pasa, el próximo cobro se calcula un
   * mes después de esta fecha en vez de un mes después de hoy. */
  fechaInicio?: string;
  /** "Activa" por defecto (suscripción real que cobra sola). Un regalo de
   * plan canjeado (ver canjearRegalo en regalos.ts) pasa "Cancelada" acá —
   * la persona sí pagó un mes real del plan, así que debe quedar visible en
   * Suscripciones para seguimiento, pero NUNCA debe cobrarse solo al mes
   * siguiente (nadie dejó tarjeta guardada para eso, y no fue lo que
   * compró) — "Cancelada" la deja fuera de getDueActiveSubscriptions. */
  estado?: SubscriptionEstado;
  /** Preventa de enero (ver preventa-enero.ts): los créditos ya pagados no
   * se acreditan hoy sino el día de inicio — se guardan acá junto con
   * InicioPlan (= fechaInicio) y los entrega activarPlanesProgramados. */
  creditosPendientes?: number;
}): Promise<void> {
  await withLock(`suscripcion:${params.correo.toLowerCase()}`, async () => {
    const base = getAirtableBase();
    const existing = await getSubscriptionByEmail(params.correo);
    const proximoCobro = oneMonthFrom(params.fechaInicio ?? new Date().toISOString());
    const programado =
      params.creditosPendientes && params.fechaInicio
        ? { InicioPlan: params.fechaInicio, CreditosPendientes: params.creditosPendientes }
        : {};
    const fields = {
      Correo: params.correo,
      Plan: params.plan,
      WompiPaymentSourceId: String(params.paymentSourceId),
      Estado: params.estado ?? "Activa",
      ProximoCobro: proximoCobro,
      PlanSiguiente: "",
      // Solo se escribe si estaba marcada, así esto no depende de que la
      // columna exista en Airtable.
      ...(existing?.creditosVencidos ? { CreditosVencidos: false } : {}),
      ...programado,
    };
    if (existing) {
      await base(SUSCRIPCIONES_TABLE).update([{ id: existing.id, fields }], { typecast: true });
    } else {
      await base(SUSCRIPCIONES_TABLE).create([{ fields }], { typecast: true });
    }
  });
}

/** Planes de la preventa de enero cuyo día de inicio ya llegó (hora
 * Bogotá) y a los que todavía no se les entregaron los créditos. Sin
 * importar el Estado: si cancelaron antes de empezar, igual pagaron ese
 * mes. */
export async function getPlanesProgramadosParaActivar(hoy: string): Promise<Subscription[]> {
  const base = getAirtableBase();
  const records = await base(SUSCRIPCIONES_TABLE)
    .select({ filterByFormula: `{CreditosPendientes} > 0` })
    .all();
  return records
    .map(mapRecordToSubscription)
    .filter((sub) => sub.creditosPendientes > 0 && sub.inicioPlan && sub.inicioPlan.slice(0, 10) <= hoy);
}

/** Marca como entregados los créditos de un plan programado. Quien llama lo
 * hace ANTES de sumarlos, así nunca se entregan dos veces. */
export async function marcarCreditosEntregados(subId: string): Promise<void> {
  const base = getAirtableBase();
  await base(SUSCRIPCIONES_TABLE).update([{ id: subId, fields: { CreditosPendientes: 0 } }]);
}

export async function cancelSubscription(email: string): Promise<void> {
  const base = getAirtableBase();
  const existing = await getSubscriptionByEmail(email);
  if (!existing) return;
  await base(SUSCRIPCIONES_TABLE).update(
    [{ id: existing.id, fields: { Estado: "Cancelada" } }],
    { typecast: true }
  );
}

/** El cambio de plan aplica en la próxima renovación (sin prorrateo). */
export async function scheduleChangePlan(email: string, newPlanId: string): Promise<void> {
  const base = getAirtableBase();
  const existing = await getSubscriptionByEmail(email);
  if (!existing || existing.estado !== "Activa") return;
  await base(SUSCRIPCIONES_TABLE).update(
    [{ id: existing.id, fields: { PlanSiguiente: newPlanId } }],
    { typecast: true }
  );
}

/** Suscripciones activas cuyo ProximoCobro ya llegó. Se filtra la fecha en
 * JS (no con una fórmula de Airtable) — más confiable con los formatos de
 * fecha reales de la base. */
export async function getDueActiveSubscriptions(): Promise<Subscription[]> {
  const base = getAirtableBase();
  const records = await base(SUSCRIPCIONES_TABLE)
    .select({ filterByFormula: `{Estado} = "Activa"` })
    .all();
  const today = new Date().toISOString().slice(0, 10);
  return records
    .map(mapRecordToSubscription)
    .filter((sub) => sub.proximoCobro && sub.proximoCobro <= today);
}

/** Renovación exitosa: aplica el cambio de plan pendiente (si había) y
 * avanza ProximoCobro un mes desde HOY — la misma fecha desde la que
 * addCreditsByEmail corre el Vencimiento de los créditos. Antes se avanzaba
 * desde la fecha que tocaba: si el cron cobraba tarde (pasó el 27 oct con
 * un cobro del 15), los créditos vencían el 27 nov pero el siguiente cobro
 * quedaba el 15 nov, 12 días antes de que se acabara lo que ya pagó. */
export async function markSubscriptionRenewed(sub: Subscription): Promise<void> {
  const base = getAirtableBase();
  const plan = sub.planSiguiente || sub.plan;
  await base(SUSCRIPCIONES_TABLE).update(
    [
      {
        id: sub.id,
        fields: {
          Plan: plan,
          PlanSiguiente: "",
          ProximoCobro: oneMonthFrom(new Date().toISOString()),
          ...(sub.creditosVencidos ? { CreditosVencidos: false } : {}),
        },
      },
    ],
    { typecast: true }
  );
}

/** Cobro rechazado: no reintenta automáticamente (v1). La persona debe
 * volver a suscribirse desde /mi-suscripcion. */
export async function markSubscriptionFailed(subId: string): Promise<void> {
  const base = getAirtableBase();
  await base(SUSCRIPCIONES_TABLE).update(
    [{ id: subId, fields: { Estado: "Pago fallido" } }],
    { typecast: true }
  );
}

/** Crea (o reutiliza) en "Suscripciones" el renglón de seguimiento de una
 * Prueba UNIQUE recién comprada, con Estado "Prueba" — nunca "Activa", así
 * que getDueActiveSubscriptions() jamás la toma y el cron de cobro mensual
 * no la ve. Solo es para que quede visible en la misma tabla para
 * seguimiento; cuando la prueba convierte a Starter, convertirPruebaAStarter
 * (billing.ts) pisa esta misma fila con upsertSubscription normal
 * (Estado "Activa"). */
export async function trackPruebaSubscription(params: {
  correo: string;
  paymentSourceId: number;
  fechaFin: string;
}): Promise<void> {
  await withLock(`suscripcion:${params.correo.toLowerCase()}`, async () => {
    const base = getAirtableBase();
    const existing = await getSubscriptionByEmail(params.correo);
    const fields = {
      Correo: params.correo,
      Plan: TRIAL_PLAN.id,
      WompiPaymentSourceId: String(params.paymentSourceId),
      Estado: "Prueba",
      ProximoCobro: params.fechaFin,
      PlanSiguiente: "",
    };
    if (existing) {
      await base(SUSCRIPCIONES_TABLE).update([{ id: existing.id, fields }], { typecast: true });
    } else {
      await base(SUSCRIPCIONES_TABLE).create([{ fields }], { typecast: true });
    }
  });
}

/** Mueve el Estado del renglón de seguimiento de una prueba (cancelación,
 * reactivación, cobro fallido definitivo) — nunca toca un renglón que no
 * sea de una prueba (Plan != TRIAL_PLAN.id), para no arriesgarse a pisar
 * por error la suscripción real de otra persona. */
export async function setPruebaSubscriptionEstado(
  correo: string,
  estado: "Prueba" | "Cancelada" | "Pago fallido"
): Promise<void> {
  const base = getAirtableBase();
  const existing = await getSubscriptionByEmail(correo);
  if (!existing || existing.plan !== TRIAL_PLAN.id) return;
  await base(SUSCRIPCIONES_TABLE).update([{ id: existing.id, fields: { Estado: estado } }], {
    typecast: true,
  });
}

/** Planes que terminaron sin renovarse — cancelados, con pago fallido o un
 * regalo que ya se acabó — cuyo último ciclo pagado (hasta ProximoCobro) ya
 * pasó y a los que todavía no se les quitaron los créditos del plan que
 * sobraron. Las de la Prueba UNIQUE no: esas las vence pruebas.ts. */
export async function getPlanesTerminadosSinVencer(): Promise<Subscription[]> {
  const base = getAirtableBase();
  const records = await base(SUSCRIPCIONES_TABLE)
    .select({ filterByFormula: `OR({Estado} = "Cancelada", {Estado} = "Pago fallido")` })
    .all();
  const today = new Date().toISOString().slice(0, 10);
  return records
    .map(mapRecordToSubscription)
    .filter(
      (sub) => sub.plan !== TRIAL_PLAN.id && !sub.creditosVencidos && sub.proximoCobro && sub.proximoCobro <= today
    );
}

/** Marca que ya se vencieron los créditos de este plan terminado. Lanza si
 * la columna CreditosVencidos no existe en Airtable — quien llama lo hace
 * ANTES de quitar los créditos, así nunca se quitan dos veces. */
export async function marcarCreditosVencidos(subId: string): Promise<void> {
  const base = getAirtableBase();
  await base(SUSCRIPCIONES_TABLE).update([{ id: subId, fields: { CreditosVencidos: true } }]);
}

/** Regalos de 2 o 3 meses: cada mes entregado corre un mes más el fin del
 * plan, para que el vencimiento de créditos no lo dé por terminado antes de
 * tiempo (ver entregarMesesDeRegalos). Solo toca la fila si no es una
 * suscripción real activa. */
export async function extenderPlanDeRegalo(correo: string, hastaISO: string): Promise<void> {
  const base = getAirtableBase();
  const existing = await getSubscriptionByEmail(correo);
  if (!existing || existing.estado === "Activa" || existing.plan === TRIAL_PLAN.id) return;
  await base(SUSCRIPCIONES_TABLE).update(
    [
      {
        id: existing.id,
        fields: { ProximoCobro: hastaISO.slice(0, 10), ...(existing.creditosVencidos ? { CreditosVencidos: false } : {}) },
      },
    ],
    { typecast: true }
  );
}
