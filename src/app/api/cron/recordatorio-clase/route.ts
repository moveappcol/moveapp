import { NextRequest, NextResponse } from "next/server";
import { getAllClasesConFecha } from "@/lib/classes";
import {
  fetchAllReservasDetalle,
  filterReservationsDetailForClase,
  markRecordatorioEnviado,
  markRecordatorioCancelacionEnviado,
  horasParaCancelar,
  CANCELLATION_WINDOW_HOURS_EXPERIENCIAS,
} from "@/lib/reservations";
import { formatFechaLarga as formatFechaConDia } from "@/lib/dias";
import {
  sendClassReminderEmail,
  sendCancellationWindowReminderEmail,
  sendOpsAlertEmail,
} from "@/lib/email";
import { getUserCreditsByEmail } from "@/lib/users";
import { sendPushNotification } from "@/lib/push";
import { getGymById } from "@/lib/gyms";
import { activarPlanesProgramados } from "@/lib/renovacion-creditos";

/** Link de Maps con la ubicación del gimnasio — con coordenadas si las
 * tiene (abre directo la ruta), si no cae a una búsqueda por dirección. */
function buildMapsUrl(gym: { lat: number | null; lng: number | null; address: string }): string | null {
  if (gym.lat !== null && gym.lng !== null) {
    return `https://www.google.com/maps/dir/?api=1&destination=${gym.lat},${gym.lng}`;
  }
  if (gym.address) {
    return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(gym.address)}`;
  }
  return null;
}

const OWNER_EMAIL = "gerencia@uniqueappcol.com";

// Ventana centrada en 3 horas antes de la clase — ancha porque el cron
// corre cada pocos minutos y puede atrasarse. Cada reserva se marca como
// avisada apenas se le manda el correo, así que no importa si el cron la
// vuelve a ver dentro de la misma ventana.
const WINDOW_START_MINUTES = 170; // 2h50 antes
const WINDOW_END_MINUTES = 190; // 3h10 antes

// Correo de hospitalidad ~27h antes ("mañana nos vemos", cómo llegar, qué
// llevar y, de pasada, que puede liberar el cupo sin costo hasta 24h
// antes). Misma lógica de ventana ancha +
// marca por reserva que el de 3h.
const CANCELACION_WINDOW_START_MINUTES = 27 * 60 - 10; // 26h50 antes
const CANCELACION_WINDOW_END_MINUTES = 27 * 60 + 10; // 27h10 antes
// Experiencias: el plazo para cancelar sin costo es de 3 días (ver
// horasParaCancelar), así que el aviso va ~75h antes, 3h antes de que se cierre.
const CANCELACION_EXP_WINDOW_START_MINUTES = (CANCELLATION_WINDOW_HOURS_EXPERIENCIAS + 3) * 60 - 10;
const CANCELACION_EXP_WINDOW_END_MINUTES = (CANCELLATION_WINDOW_HOURS_EXPERIENCIAS + 3) * 60 + 10;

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

  // Preventa de enero: entrega los créditos de los planes que empiezan hoy
  // apenas arranca el día en Bogotá (este cron corre cada 5 minutos). Nunca
  // debe tumbar los recordatorios.
  try {
    const programados = await activarPlanesProgramados();
    if (programados.fallos.length > 0) {
      await sendOpsAlertEmail({
        ownerEmail: OWNER_EMAIL,
        asunto: "No se pudieron entregar los créditos de planes de la preventa",
        detalle: programados.fallos.join("\n"),
      });
    }
  } catch {
    // ver comentario arriba; el cron de cobros lo reintenta a las 8am
  }


  const clases = await getAllClasesConFecha();
  const todasLasReservas = await fetchAllReservasDetalle();
  const now = Date.now();

  let sent = 0;
  let sentCancelacion = 0;
  let skipped = 0;
  let emailFailed = 0;
  const fallos: string[] = [];
  const fallosCancelacion: string[] = [];

  for (const clase of clases) {
    if (!clase.fecha || !clase.gimnasioId) continue;

    const minutesUntilClass = (new Date(clase.fecha).getTime() - now) / (1000 * 60);

    const enVentanaClase =
      minutesUntilClass >= CANCELACION_WINDOW_START_MINUTES && minutesUntilClass <= CANCELACION_WINDOW_END_MINUTES;
    const enVentanaExperiencia =
      minutesUntilClass >= CANCELACION_EXP_WINDOW_START_MINUTES &&
      minutesUntilClass <= CANCELACION_EXP_WINDOW_END_MINUTES;
    if (enVentanaClase || enVentanaExperiencia) {
      const gym = await getGymById(clase.gimnasioId);
      const horasLimite = horasParaCancelar(gym?.name);
      const esExperiencia = horasLimite === CANCELLATION_WINDOW_HOURS_EXPERIENCIAS;
      // Cada tipo se avisa solo en su propia ventana.
      if (esExperiencia !== enVentanaExperiencia) continue;
      const limiteCancelacion = new Date(
        new Date(clase.fecha).getTime() - horasLimite * 60 * 60_000
      ).toISOString();
      const reservas = filterReservationsDetailForClase(todasLasReservas, clase.id, clase.fecha);
      const pendientes = reservas.filter(
        (r) => !r.estado.startsWith("Cancelado") && !r.recordatorioCancelacionEnviado
      );

      for (const r of pendientes) {
        if (!r.correo) {
          skipped += 1;
          continue;
        }

        // Se marca ANTES de mandar (al revés que el de 3h): si la marca no
        // se puede guardar, no se manda — si no, el cron lo reenviaría en
        // cada corrida de la ventana. Perder este correo de cortesía es
        // mejor que mandarlo 4 veces.
        try {
          await markRecordatorioCancelacionEnviado(r.id);
          await sendCancellationWindowReminderEmail({
            userEmail: r.correo,
            nombre: r.userName,
            clase: clase.name,
            fechaLarga: formatFechaConDia(clase.fecha),
            hora: formatHora(clase.fecha),
            gimnasio: gym?.name ?? null,
            mapsUrl: gym ? buildMapsUrl(gym) : null,
            limiteCancelacion: `${formatFechaConDia(limiteCancelacion)} a las ${formatHora(limiteCancelacion)}`,
            experiencia: esExperiencia,
          });
          const persona = await getUserCreditsByEmail(r.correo);
          await sendPushNotification({
            to: persona?.pushToken ?? null,
            title: esExperiencia ? "¡Se acerca tu experiencia! 💚" : "¡Mañana nos vemos! 💚",
            body: esExperiencia
              ? `${clase.name} es el ${formatFechaConDia(clase.fecha)}. Si no puedes ir, cancela sin costo hasta el ${formatFechaConDia(limiteCancelacion)} a las ${formatHora(limiteCancelacion)}.`
              : `${clase.name} mañana a las ${formatHora(clase.fecha)}. Si te salió algún imprevisto, puedes cancelar sin costo hasta 24h antes.`,
            data: { type: esExperiencia ? "recordatorio-experiencia" : "recordatorio-27h", claseId: clase.id },
          });
          sentCancelacion += 1;
        } catch (err) {
          emailFailed += 1;
          const motivo = err instanceof Error ? err.message : "error desconocido";
          fallosCancelacion.push(`${r.userName} (${r.correo}) — ${clase.name}: ${motivo}`);
        }
      }
      continue;
    }

    if (minutesUntilClass < WINDOW_START_MINUTES || minutesUntilClass > WINDOW_END_MINUTES) continue;

    const gym = await getGymById(clase.gimnasioId);
    const mapsUrl = gym ? buildMapsUrl(gym) : null;

    const reservas = filterReservationsDetailForClase(todasLasReservas, clase.id, clase.fecha);
    // Cualquier cancelación — a tiempo o tarde ("Cancelado") — ya no va a
    // la clase, así que no le llega ni recordatorio ni correo de después.
    const pendientes = reservas.filter(
      (r) => !r.estado.startsWith("Cancelado") && !r.recordatorioEnviado
    );

    for (const r of pendientes) {
      if (!r.correo) {
        skipped += 1;
        continue;
      }

      try {
        await sendClassReminderEmail({
          userEmail: r.correo,
          nombre: r.userName,
          clase: clase.name,
          fechaLarga: formatFechaLarga(clase.fecha),
          hora: formatHora(clase.fecha),
          gimnasio: gym?.name ?? null,
          mapsUrl,
        });
        const persona = await getUserCreditsByEmail(r.correo);
        await sendPushNotification({
          to: persona?.pushToken ?? null,
          title: "Tu clase es en 3 horas ⏰",
          body: `${clase.name} a las ${formatHora(clase.fecha)}.`,
          data: { type: "recordatorio-clase", claseId: clase.id },
        });
        await markRecordatorioEnviado(r.id);
        sent += 1;
      } catch (err) {
        emailFailed += 1;
        const motivo = err instanceof Error ? err.message : "error desconocido";
        fallos.push(`${r.userName} (${r.correo}) — ${clase.name}: ${motivo}`);
      }
    }
  }

  if (fallos.length > 0) {
    await sendOpsAlertEmail({
      ownerEmail: OWNER_EMAIL,
      asunto: "No se pudo mandar el recordatorio de clase",
      detalle: `No se pudo avisar a estas personas que su clase es en 3 horas:\n\n${fallos.join("\n")}\n\nSu clase ya está por empezar — si quieres avisarles manual (WhatsApp/llamada), toca hacerlo ya.`,
    });
  }

  if (fallosCancelacion.length > 0) {
    await sendOpsAlertEmail({
      ownerEmail: OWNER_EMAIL,
      asunto: "No se pudo mandar el recordatorio de 27h (cancelar sin costo)",
      detalle: `No se pudo avisar a estas personas que todavía pueden cancelar sin costo hasta 24h antes:\n\n${fallosCancelacion.join("\n")}\n\nSi el error dice que no existe el campo "Recordatorio cancelacion enviado", hay que crear ese checkbox en la tabla Reservas de Airtable.`,
    });
  }

  return NextResponse.json({ processed: clases.length, sent, sentCancelacion, skipped, emailFailed });
}
