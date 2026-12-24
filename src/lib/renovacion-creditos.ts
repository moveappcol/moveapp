import { getAirtableBase, escapeFormulaValue } from "./airtable";
import { getUserCreditsByEmail, setCreditsByEmail, deductCreditsByEmail, addCreditsByEmail } from "./users";
import { getClaseByIdBasic, precioEfectivo } from "./classes";
import { findCatalogItem } from "./orders";
import {
  getPlanesTerminadosSinVencer,
  marcarCreditosVencidos,
  getPlanesProgramadosParaActivar,
  marcarCreditosEntregados,
} from "./subscriptions";
import { hoyBogota } from "./preventa-enero";
import { sendPushNotification } from "./push";

/** Los créditos de un plan no se acumulan de un ciclo a otro (ver términos
 * y "Cómo funciona"): en cada renovación, los que sobraron del plan se
 * pierden. Pero el saldo es uno solo (ver users.ts) y puede tener créditos
 * que no son del plan y que todavía no vencen:
 *   - adicionales y sueltos comprados durante el ciclo que termina;
 *   - créditos de referido sin reclamar — esos los quita después su propio
 *     cron (expirarCreditosReferidoVencidos); si se borraran también acá, se
 *     le restarían dos veces.
 * Se cuenta que lo primero que se gasta son los créditos del plan, así que
 * de lo que quede se conserva primero eso. Devuelve cuántos créditos del
 * saldo actual se conservan (nunca más que el saldo). */
export async function creditosQueSeConservan(correo: string, saldo: number, inicioCiclo: string): Promise<number> {
  const base = getAirtableBase();
  const email = escapeFormulaValue(correo);
  const [compras, referidos] = await Promise.all([
    base("Pagos")
      .select({
        filterByFormula: `AND(LOWER(TRIM({Correo})) = LOWER("${email}"), {Estado} = "Aprobado", OR({Tipo} = "Adicional", {Tipo} = "Suelto"), IS_AFTER(CREATED_TIME(), DATETIME_PARSE("${escapeFormulaValue(inicioCiclo)}")))`,
        fields: ["Creditos"],
      })
      .all(),
    base("Referidos")
      .select({
        filterByFormula: `AND(NOT({Reclamado}), OR(LOWER({ReferenteCorreo}) = LOWER("${email}"), LOWER({ReferidoCorreo}) = LOWER("${email}")))`,
        fields: ["ReferenteCorreo", "CreditosOtorgados", "CreditosOtorgadosReferido"],
      })
      .all(),
  ]);

  const deCompras = compras.reduce((total, r) => total + ((r.get("Creditos") as number) || 0), 0);
  const deReferidos = referidos.reduce((total, r) => {
    const esReferente = ((r.get("ReferenteCorreo") as string) ?? "").trim().toLowerCase() === correo.trim().toLowerCase();
    return total + ((esReferente ? r.get("CreditosOtorgados") : r.get("CreditosOtorgadosReferido")) as number || 0);
  }, 0);

  return Math.min(saldo, deCompras + deReferidos);
}

/** Inicio del ciclo que termina con esta renovación: un mes antes del
 * ProximoCobro que se está cobrando. */
export function inicioDelCiclo(proximoCobro: string | null): string {
  const d = proximoCobro ? new Date(proximoCobro) : new Date();
  d.setMonth(d.getMonth() - 1);
  return d.toISOString();
}

/** Acredita una renovación de plan: el saldo queda en los créditos del plan
 * nuevo más lo que se conserva (ver creditosQueSeConservan), y el
 * vencimiento corre un mes desde hoy. */
export async function acreditarRenovacion(params: {
  correo: string;
  creditosPlan: number;
  proximoCobro: string | null;
}): Promise<void> {
  const cuenta = await getUserCreditsByEmail(params.correo);
  const conservados = cuenta
    ? await creditosQueSeConservan(params.correo, cuenta.credits, inicioDelCiclo(params.proximoCobro))
    : 0;
  await setCreditsByEmail(params.correo, conservados + params.creditosPlan);
}

/** Cuántos créditos de un ciclo del plan quedaron sin usar: los del plan
 * menos lo reservado durante el ciclo (se cuenta que lo primero que se
 * gasta son los del plan). No cuentan las canceladas a tiempo (se
 * devolvieron) ni las del pase gratis del Challenge (no se cobraron). */
export async function creditosQuedanDelPlan(params: {
  correo: string;
  creditosPlan: number;
  inicioCiclo: string;
  finCiclo: string;
}): Promise<number> {
  const base = getAirtableBase();
  const reservas = await base("Reservas")
    .select({
      filterByFormula: `AND(LOWER(TRIM({Correo})) = LOWER("${escapeFormulaValue(params.correo)}"), IS_AFTER(CREATED_TIME(), DATETIME_PARSE("${escapeFormulaValue(params.inicioCiclo)}")), IS_BEFORE(CREATED_TIME(), DATETIME_PARSE("${escapeFormulaValue(params.finCiclo)}")), NOT({PaseGratis}), {Estado} != "Cancelado on time")`,
      fields: ["Clase"],
    })
    .all();
  const clases = await Promise.all(
    reservas.map((r) => {
      const claseId = (r.get("Clase") as string[] | undefined)?.[0];
      return claseId ? getClaseByIdBasic(claseId) : null;
    })
  );
  const gastado = clases.reduce((total, clase) => total + (clase ? precioEfectivo(clase) : 0), 0);
  return Math.max(0, params.creditosPlan - gastado);
}

/** Cuando un plan termina sin renovarse (cancelado, pago fallido o un
 * regalo que se acabó), los créditos del plan que sobraron vencen con él —
 * igual que en una renovación, no pasan a ningún lado. Solo se quitan esos:
 * los sueltos, adicionales, cupones, regalos o referidos que tenga aparte
 * se quedan. Primero se marca la suscripción (CreditosVencidos) y después
 * se quitan los créditos: si la marca falla, no se quita nada, y nunca se
 * quita dos veces. Corre con el cron de cobros (ver api/cron/billing). */
export async function vencerCreditosDePlanesTerminados(): Promise<{ procesados: number; fallos: string[] }> {
  const terminados = await getPlanesTerminadosSinVencer();
  let procesados = 0;
  const fallos: string[] = [];
  for (const sub of terminados) {
    try {
      const creditosPlan =
        findCatalogItem("plan", sub.plan)?.credits ?? findCatalogItem("regalo", sub.plan)?.credits ?? 0;
      const quedan = await creditosQuedanDelPlan({
        correo: sub.correo,
        creditosPlan,
        inicioCiclo: inicioDelCiclo(sub.proximoCobro),
        finCiclo: new Date(sub.proximoCobro ?? Date.now()).toISOString(),
      });
      await marcarCreditosVencidos(sub.id);
      if (quedan > 0) await deductCreditsByEmail(sub.correo, quedan);
      procesados += 1;
    } catch (err) {
      fallos.push(`${sub.correo}: ${err instanceof Error ? err.message : "error desconocido"}`);
    }
  }
  return { procesados, fallos };
}

/** Preventa de enero: el día de inicio que eligió la persona le llegan los
 * créditos que pagó, con vencimiento un mes después de ese día (igual que
 * su próximo cobro). Primero se marca la suscripción y después se suman,
 * así nunca se entregan dos veces; si la suma falla, queda en `fallos` para
 * que ops la entregue a mano. Corre con los crons de cada 5 minutos y con
 * el de cobros, para que lleguen apenas empieza el día en Bogotá. */
export async function activarPlanesProgramados(ahora: Date = new Date()): Promise<{ activados: number; fallos: string[] }> {
  const programados = await getPlanesProgramadosParaActivar(hoyBogota(ahora));
  let activados = 0;
  const fallos: string[] = [];
  for (const sub of programados) {
    try {
      await marcarCreditosEntregados(sub.id);
    } catch (err) {
      fallos.push(`${sub.correo}: no se pudo marcar (${err instanceof Error ? err.message : "error"}), no se entregó nada`);
      continue;
    }
    try {
      await addCreditsByEmail(sub.correo, sub.creditosPendientes, true, sub.inicioPlan ?? undefined);
      activados += 1;
    } catch (err) {
      fallos.push(
        `${sub.correo}: hay que sumarle ${sub.creditosPendientes} créditos a mano (${err instanceof Error ? err.message : "error"})`
      );
      continue;
    }
    // El aviso es un extra: si falla, los créditos ya quedaron.
    try {
      const persona = await getUserCreditsByEmail(sub.correo);
      await sendPushNotification({
        to: persona?.pushToken ?? null,
        title: "Hoy empieza tu plan UNIQUE 💚",
        body: `Ya tienes tus ${sub.creditosPendientes} créditos. ¡A reservar tu primera clase!`,
        data: { type: "plan-activado" },
      });
    } catch {
      // ver comentario arriba
    }
  }
  return { activados, fallos };
}
