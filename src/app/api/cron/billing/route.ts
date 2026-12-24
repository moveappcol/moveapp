import { NextRequest, NextResponse } from "next/server";
import { getDueActiveSubscriptions, markSubscriptionRenewed, markSubscriptionFailed } from "@/lib/subscriptions";
import { chargeSubscriptionPlan } from "@/lib/billing";
import { vencerCreditosDePlanesTerminados, activarPlanesProgramados } from "@/lib/renovacion-creditos";
import { sendOpsAlertEmail, sendRenovacionFallidaEmail } from "@/lib/email";
import { CREDIT_PLANS } from "@/lib/credits-pricing";
import { getUserCreditsByEmail } from "@/lib/users";

const OWNER_EMAIL = "gerencia@uniqueappcol.com";

export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  const auth = req.headers.get("authorization");
  if (!secret || auth !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  // Preventa de enero: respaldo diario de la entrega de créditos que ya
  // hace el cron de recordatorios cada 5 minutos.
  // Nunca debe frenar los cobros.
  const programados = await activarPlanesProgramados().catch((err) => ({
    activados: 0,
    fallos: [`No se pudo revisar la preventa: ${err instanceof Error ? err.message : "error"}`],
  }));
  if (programados.fallos.length > 0) {
    await sendOpsAlertEmail({
      ownerEmail: OWNER_EMAIL,
      asunto: "No se pudieron entregar los créditos de planes de la preventa",
      detalle: programados.fallos.join("\n"),
    });
  }

  const due = await getDueActiveSubscriptions();
  let approved = 0;
  let failed = 0;
  let pending = 0;

  for (const sub of due) {
    const planToCharge = sub.planSiguiente || sub.plan;
    const result = await chargeSubscriptionPlan({
      correo: sub.correo,
      planId: planToCharge,
      paymentSourceId: sub.paymentSourceId,
      ownerRef: sub.id,
      renovacion: { proximoCobro: sub.proximoCobro },
    });

    if (result.ok) {
      // Si el webhook de Wompi ganó la carrera y ya renovó esta suscripción,
      // no la avances otra vez — ver el comentario de `credited` en billing.ts.
      if (result.credited) {
        await markSubscriptionRenewed(sub);
      }
      approved += 1;
    } else if (result.pending) {
      // Sigue en proceso del lado de Wompi — el webhook la confirmará. No
      // tocamos la suscripción para que el próximo cron la reintente si
      // hace falta.
      pending += 1;
    } else {
      await markSubscriptionFailed(sub.id);
      failed += 1;
      // Correo de marca para que la persona renueve con otra tarjeta o Nequi.
      // Nunca debe tumbar el resto del cron.
      try {
        const plan = CREDIT_PLANS.find((p) => p.id === planToCharge);
        const cuenta = await getUserCreditsByEmail(sub.correo);
        await sendRenovacionFallidaEmail({
          correo: sub.correo,
          nombre: cuenta?.nombre ?? null,
          plan: plan ? `${plan.name ?? ""} — ${plan.label}`.replace(/^ — /, "") : planToCharge,
          valor: plan?.price ?? 0,
          planesUrl: `${process.env.NEXT_PUBLIC_SITE_URL ?? "https://www.uniqueappcol.com"}/planes`,
        });
      } catch {
        // ver comentario arriba
      }
    }
  }

  // Después de cobrar: a los planes que terminaron sin renovarse (incluidos
  // los que acaban de fallar arriba) se les vencen los créditos del plan
  // que sobraron.
  const vencidos = await vencerCreditosDePlanesTerminados();
  if (vencidos.fallos.length > 0) {
    await sendOpsAlertEmail({
      ownerEmail: OWNER_EMAIL,
      asunto: "No se pudieron vencer los créditos de algunos planes terminados",
      detalle: `No se les quitaron los créditos del plan que sobraron a estas personas:\n\n${vencidos.fallos.join("\n")}\n\nSe reintenta en la próxima corrida del cron de cobros.`,
    });
  }

  return NextResponse.json({
    processed: due.length,
    approved,
    failed,
    pending,
    planesVencidos: vencidos.procesados,
    planesActivados: programados.activados,
  });
}
