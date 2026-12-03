import { NextRequest, NextResponse } from "next/server";
import { getAllClasesConFecha } from "@/lib/classes";
import { getGymBillingInfo } from "@/lib/gyms";
import { fetchAllReservasDetalle, filterReservationsDetailForClase } from "@/lib/reservations";
import {
  fetchAllLiquidaciones,
  agregarOcurrenciaALiquidacion,
  buildOcurrenciaCounts,
  computeFechaDePago,
  toBogotaDateString,
  claseKeyForLiquidacion,
} from "@/lib/liquidaciones";
import { sendLiquidacionEmail, sendOpsAlertEmail } from "@/lib/email";
import { buildReservasFinalesPdf } from "@/lib/pdf";

const OWNER_EMAIL = "gerencia@uniqueappcol.com";
const LOCK_IN_HOURS = 24;

function formatFechaLarga(iso: string): string {
  return new Date(iso).toLocaleDateString("es-CO", {
    timeZone: "America/Bogota",
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}

function formatHora(iso: string): string {
  return new Date(iso).toLocaleTimeString("es-CO", {
    timeZone: "America/Bogota",
    hour: "numeric",
    minute: "2-digit",
  });
}

export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  const auth = req.headers.get("authorization");
  if (!secret || auth !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const clases = await getAllClasesConFecha();
  const todasLasReservas = await fetchAllReservasDetalle();
  const todasLasLiquidaciones = await fetchAllLiquidaciones();
  const now = Date.now();

  let generated = 0;
  let skipped = 0;
  let emailFailed = 0;
  const fallos: string[] = [];
  const erroresLiquidacion: string[] = [];

  for (const clase of clases) {
    if (!clase.fecha || !clase.gimnasioId) continue;

    const hoursUntilClass = (new Date(clase.fecha).getTime() - now) / (1000 * 60 * 60);
    if (hoursUntilClass > LOCK_IN_HOURS) continue; // todavía se puede cancelar gratis
    // Una clase que YA pasó nunca debe generar el correo "Reservas
    // confirmadas en 24h" — sin este piso, cualquier clase vieja que no
    // tuviera todavía su liquidación (ej. justo después de limpiar la
    // tabla) se procesa aquí mismo y le manda al gimnasio el PDF de "24h
    // antes" para una clase que ya ocurrió, sin importar hace cuánto. El
    // respaldo de clases atrasadas sin facturar es trabajo de
    // /api/cron/liquidaciones-respaldo, que nunca manda correos — este
    // cron es solo para el aviso puntual a tiempo.
    if (hoursUntilClass < 0) continue;

    const gym = await getGymBillingInfo(clase.gimnasioId);
    if (!gym) continue;

    const fecha = toBogotaDateString(clase.fecha);
    const claseKey = claseKeyForLiquidacion(clase.name, clase.fecha);

    const reservas = filterReservationsDetailForClase(todasLasReservas, clase.id, clase.fecha);
    const precio = clase.precio ?? gym.pricePerReservation;
    const counts = buildOcurrenciaCounts(reservas, clase.credits, clase.tipo, precio, {
      tipoA: gym.porcentajeTipoA,
      tipoB: gym.porcentajeTipoB,
    });

    // Una clase que falle no puede frenar la liquidación de todas las demás
    // de esta corrida (antes un solo error cortaba el cron entero).
    let resultado;
    try {
      resultado = await agregarOcurrenciaALiquidacion({
        gimnasio: gym.name,
        claseKey,
        claseFechaISO: clase.fecha,
        fechaDePago: computeFechaDePago(clase.fecha),
        counts,
        liquidacionesExistentes: todasLasLiquidaciones,
      });
    } catch (err) {
      const motivo = err instanceof Error ? err.message : "error desconocido";
      erroresLiquidacion.push(`${gym.name} — ${clase.name} (${fecha}): ${motivo}`);
      continue;
    }

    if (resultado.yaIncluida) {
      skipped += 1;
      continue;
    }

    generated += 1;

    const confirmadas = reservas.filter((r) => r.estado !== "Cancelado on time");

    // Sin reservas no hay nada que avisarle al gimnasio — mandarle el PDF
    // igual solo le llena la bandeja de correos vacíos. La liquidación en
    // $0 ya quedó creada arriba, eso sí importa para el registro contable.
    if (confirmadas.length === 0) continue;

    const pdf = await buildReservasFinalesPdf({
      variant: { kind: "24h" },
      fecha: formatFechaLarga(clase.fecha),
      gimnasio: gym.name,
      clase: clase.name,
      hora: formatHora(clase.fecha),
      reservas: confirmadas.map((r) => ({
        tipo: clase.tipo,
        nombre: r.userName,
        cedula: r.cedula,
        molestias: r.molestias,
      })),
    });

    try {
      await sendLiquidacionEmail({
        gymEmail: gym.email,
        ownerEmail: OWNER_EMAIL,
        clase: clase.name,
        fechaLarga: formatFechaLarga(clase.fecha),
        hora: formatHora(clase.fecha),
        asistentes: confirmadas.map((r) => r.userName),
        archivo: `${clase.name}-${fecha}`,
        pdf,
      });
    } catch (err) {
      emailFailed += 1;
      const motivo = err instanceof Error ? err.message : "error desconocido";
      fallos.push(`${gym.name} — ${clase.name} (${fecha}): ${motivo}`);
    }
  }

  if (fallos.length > 0) {
    await sendOpsAlertEmail({
      ownerEmail: OWNER_EMAIL,
      asunto: "No se pudo mandar la lista de 24h antes",
      detalle: `No se pudo avisar a estos gimnasios de sus reservas 24h antes de la clase:\n\n${fallos.join("\n")}\n\nTodavía queda tiempo para avisarles manual mientras se revisa qué pasó.`,
    });
  }

  if (erroresLiquidacion.length > 0) {
    console.error("[cron/liquidaciones] no se pudieron liquidar:", erroresLiquidacion);
    await sendOpsAlertEmail({
      ownerEmail: OWNER_EMAIL,
      asunto: "El cron de liquidaciones no pudo guardar algunas clases",
      detalle: `Estas clases no se pudieron sumar a la liquidación del gimnasio:\n\n${erroresLiquidacion.join("\n")}\n\nEl resto de las clases se liquidó normal. El cron lo vuelve a intentar en la siguiente corrida.`,
    });
  }

  return NextResponse.json({
    processed: clases.length,
    generated,
    skipped,
    emailFailed,
    errores: erroresLiquidacion.length,
  });
}
