import { formatCOP } from "./credits-pricing";
import { formatFechaLarga, formatHora } from "./dias";

type EmailAttachment = { filename: string; content: string };

// Sin esto, un fetch que Resend deja colgado (así sea rara vez) se queda
// esperando indefinidamente — y como varios crons mandan correos uno por
// uno en un loop, uno solo trabado bloquea a todos los siguientes (incluida
// la copia interna del dueño, que suele mandarse al final). Pasado este
// tiempo, se aborta y se trata como un fallo normal de envío, sin frenar el
// resto.
const RESEND_TIMEOUT_MS = 20_000;

async function sendEmail(params: {
  to: string[];
  bcc?: string[];
  subject: string;
  html: string;
  attachments?: EmailAttachment[];
}): Promise<void> {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) throw new Error("Falta RESEND_API_KEY.");
  const from = process.env.RESEND_FROM_EMAIL || "UNIQUE <onboarding@resend.dev>";

  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from,
      to: params.to,
      bcc: params.bcc,
      subject: params.subject,
      html: params.html,
      attachments: params.attachments,
    }),
    signal: AbortSignal.timeout(RESEND_TIMEOUT_MS),
  });

  if (!res.ok) {
    const json = await res.json().catch(() => null);
    throw new Error(json?.message ?? `Resend respondió ${res.status}`);
  }
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function toAttachment(filename: string, content: Buffer): EmailAttachment {
  return { filename, content: content.toString("base64") };
}

/** El campo "Correo" del gimnasio en Airtable puede traer más de una
 * dirección separadas por coma o punto y coma (ej: "dueño@x.com,
 * encargado@x.com") — Resend exige cada destinatario como un elemento
 * separado de la lista, así que no basta con mandar el texto tal cual. */
function parseGymEmails(gymEmail: string | null): string[] {
  if (!gymEmail) return [];
  return gymEmail
    .split(/[,;]/)
    .map((e) => e.trim())
    .filter(Boolean);
}

/** El gimnasio va en "to"; la copia del dueño va en "bcc" — así el
 * gimnasio nunca ve el correo personal del dueño mezclado en el "Para"
 * (se veía poco profesional y mezclar un Gmail personal con la bandeja
 * del negocio en el mismo "to" también puede leerse como envío masivo).
 * Si el gimnasio no tiene correo registrado, el del dueño pasa a "to"
 * para que el envío no se quede sin ningún destinatario. */
function recipients(gymEmail: string | null, ownerEmail: string): { to: string[]; bcc?: string[] } {
  const gymEmails = parseGymEmails(gymEmail);
  if (gymEmails.length === 0) return { to: [ownerEmail] };
  return { to: gymEmails, bcc: [ownerEmail] };
}

function attendeesListHtml(nombres: string[]): string {
  if (nombres.length === 0) return "<p>Sin reservas confirmadas.</p>";
  return `<ul>${nombres.map((n) => `<li>${escapeHtml(n)}</li>`).join("")}</ul>`;
}

/** Recordatorio de clase, 3 horas antes — va directo a la persona que
 * reservó (no al gimnasio ni al dueño), con el mismo diseño de la
 * plantilla "CLASS REMINDER". */
export async function sendClassReminderEmail(params: {
  userEmail: string;
  nombre: string;
  clase: string;
  fechaLarga: string;
  hora: string;
  gimnasio: string | null;
  mapsUrl: string | null;
}): Promise<void> {
  const html = `
    <div style="font-family: sans-serif;">
      <p style="text-align:center;font-size:28px;font-weight:800;color:#063009;margin:0 0 24px;">UNIQUE</p>
      <p style="font-size:18px;font-weight:800;color:#ff4f3f;margin:0 0 20px;">CLASS REMINDER</p>
      <p>¡Hola, ${escapeHtml(params.nombre)}! Esperamos que estés muy bien.</p>
      <p>Te recordamos que tu clase de <strong>${escapeHtml(params.clase)}</strong>${params.gimnasio ? ` en <strong>${escapeHtml(params.gimnasio)}</strong>` : ""} es hoy, <strong>${escapeHtml(params.fechaLarga)}</strong> a las <strong>${escapeHtml(params.hora)}</strong>.</p>
      ${params.mapsUrl ? `<p><a href="${params.mapsUrl}" target="_blank" rel="noopener noreferrer" style="color:#ff4f3f;font-weight:700;">Ver ubicación en Google Maps</a></p>` : ""}
      <p>Te esperamos para que disfrutes mucho la clase y tengas un espacio para moverte, desconectarte y disfrutar.</p>
      <p>Equipo UNIQUE</p>
    </div>
  `;

  await sendEmail({
    to: [params.userEmail],
    subject: "Class reminder — tu clase es en 3 horas",
    html,
  });
}

/** Correo de bienvenida a la clase ~27h antes — tono de hospitalidad
 * (te estamos esperando, cómo llegar, qué llevar). Al final, de pasada, le
 * cuenta que si le sale algo puede liberar el cupo sin costo hasta 24h
 * antes (ver CANCELLATION_WINDOW_HOURS en reservations.ts). */
export async function sendCancellationWindowReminderEmail(params: {
  userEmail: string;
  nombre: string;
  clase: string;
  fechaLarga: string;
  hora: string;
  gimnasio: string | null;
  mapsUrl: string | null;
  limiteCancelacion: string;
  /** Experiencia UNIQUE: el aviso llega ~3 días antes y el plazo para
   * cancelar sin costo es de 3 días, no de 24h. */
  experiencia?: boolean;
}): Promise<void> {
  const exp = params.experiencia === true;
  const html = `
    <div style="font-family: sans-serif;">
      <p style="text-align:center;font-size:28px;font-weight:800;color:#063009;margin:0 0 24px;">UNIQUE</p>
      <p style="font-size:18px;font-weight:800;color:#ff4f3f;margin:0 0 20px;">${exp ? "¡SE ACERCA TU EXPERIENCIA!" : "¡MAÑANA NOS VEMOS!"}</p>
      <p>¡Hola, ${escapeHtml(params.nombre)}!</p>
      ${exp
        ? `<p>Ya casi es tu experiencia <strong>${escapeHtml(params.clase)}</strong> y te estamos esperando. Quedó para el <strong>${escapeHtml(params.fechaLarga)}</strong> a las <strong>${escapeHtml(params.hora)}</strong>. Los detalles del plan te llegan a este correo.</p>`
        : `<p>Ya casi es tu clase de <strong>${escapeHtml(params.clase)}</strong>${params.gimnasio ? ` en <strong>${escapeHtml(params.gimnasio)}</strong>` : ""} y te estamos esperando. Quedó para el <strong>${escapeHtml(params.fechaLarga)}</strong> a las <strong>${escapeHtml(params.hora)}</strong>.</p>
      <p style="font-weight:700;color:#063009;margin:20px 0 8px;">Para que la disfrutes al máximo:</p>
      <ul style="margin:0 0 16px;padding-left:20px;">
        <li>Llega unos 10 minutos antes para instalarte con calma.</li>
        <li>Lleva tu botella de agua y ropa cómoda.</li>
        <li>Si tienes alguna molestia o lesión, cuéntaselo al instructor antes de empezar.</li>
      </ul>
      ${params.mapsUrl ? `<p><a href="${params.mapsUrl}" target="_blank" rel="noopener noreferrer" style="color:#ff4f3f;font-weight:700;">Cómo llegar</a></p>` : ""}`}
      <p><strong>Recuerda que si te salió algún imprevisto, todavía puedes cancelar ${exp ? "tu experiencia" : "tu clase"} sin que se te cobren los créditos hasta ${exp ? "3 días" : "24 horas"} antes (el ${escapeHtml(params.limiteCancelacion)}), desde <a href="https://www.uniqueappcol.com/mis-reservas" target="_blank" rel="noopener noreferrer" style="color:#ff4f3f;">Mis reservas</a> o la app.</strong></p>
      <p><strong>Acá estamos pendientes para que puedas disfrutar al máximo tu experiencia UNIQUE.</strong></p>
      <p>Equipo UNIQUE</p>
    </div>
  `;

  await sendEmail({
    to: [params.userEmail],
    subject: exp ? `¡Se acerca tu experiencia ${params.clase}! 💚` : `¡Mañana nos vemos en ${params.clase}! 💚`,
    html,
  });
}

/** Challenge UNIQUE: completó los 4 retos y se ganó un pase de clase
 * gratis (ver challenge.ts). Va además del push, porque la mayoría de la
 * gente no tiene las notificaciones del celular activadas. */
export async function sendChallengeGanasteEmail(params: {
  userEmail: string;
  nombre: string;
  venceLabel: string;
}): Promise<void> {
  const html = `
    <div style="font-family: sans-serif;">
      <p style="text-align:center;font-size:28px;font-weight:800;color:#063009;margin:0 0 24px;">UNIQUE</p>
      <p style="font-size:18px;font-weight:800;color:#ff4f3f;margin:0 0 20px;">🎁 ¡GANASTE UNA CLASE GRATIS!</p>
      <p>¡Hola, ${escapeHtml(params.nombre)}!</p>
      <p>Completaste los 4 retos de tu <strong>Challenge UNIQUE</strong>: fuiste a 3 gimnasios distintos, probaste 3 disciplinas, viviste una experiencia wellness e invitaste a alguien a UNIQUE. ¡Qué nivel!</p>
      <p>Te ganaste <strong>una clase gratis en el gimnasio que quieras</strong>, sin gastar tus créditos. Al reservar, elige <strong>"Usar mi clase gratis"</strong>.</p>
      <p style="font-weight:700;color:#063009;">⏳ Tienes hasta el ${escapeHtml(params.venceLabel)} para usarla.</p>
      <p>Y tu challenge ya volvió a empezar: todo lo que hagas desde hoy cuenta para tu próxima clase gratis 🔁</p>
      <p>Equipo UNIQUE</p>
    </div>
  `;
  await sendEmail({ to: [params.userEmail], subject: "🎁 ¡Ganaste una clase gratis en UNIQUE!", html });
}

/** Challenge UNIQUE: a su pase de clase gratis le quedan 2 días. */
export async function sendPaseGratisPorVencerEmail(params: {
  userEmail: string;
  nombre: string;
  venceLabel: string;
}): Promise<void> {
  const html = `
    <div style="font-family: sans-serif;">
      <p style="text-align:center;font-size:28px;font-weight:800;color:#063009;margin:0 0 24px;">UNIQUE</p>
      <p style="font-size:18px;font-weight:800;color:#ff4f3f;margin:0 0 20px;">⏳ TU CLASE GRATIS ESTÁ POR VENCER</p>
      <p>¡Hola, ${escapeHtml(params.nombre)}!</p>
      <p>Tu clase gratis del Challenge UNIQUE vence el <strong>${escapeHtml(params.venceLabel)}</strong>. Reserva la clase que quieras y elige <strong>"Usar mi clase gratis"</strong> para no perderla.</p>
      <p><a href="https://www.uniqueappcol.com/#gimnasios" target="_blank" rel="noopener noreferrer" style="color:#ff4f3f;font-weight:700;">Ver clases</a></p>
      <p>Equipo UNIQUE</p>
    </div>
  `;
  await sendEmail({ to: [params.userEmail], subject: "⏳ Tu clase gratis de UNIQUE vence pronto", html });
}

/** Correo "AFTER CLASS" — se manda a la persona apenas termina su clase,
 * invitándola (sin obligar) a calificarla desde "Mis reservas". */
export async function sendAfterClassEmail(params: { userEmail: string }): Promise<void> {
  const html = `
    <div style="font-family: sans-serif;">
      <p style="text-align:center;font-size:28px;font-weight:800;color:#063009;margin:0 0 24px;">UNIQUE</p>
      <p style="font-size:18px;font-weight:800;color:#ff4f3f;margin:0 0 20px;">AFTER CLASS</p>
      <p>¡Esperamos que hayas disfrutado mucho de tu entrenamiento!</p>
      <p>Nos encanta que seas parte de <strong>UNIQUE</strong> y que estés disfrutando de esta experiencia con nosotros.</p>
      <p>Si quieres calificar tu experiencia y dejarnos algún comentario, puedes hacerlo fácilmente desde <strong>TUS RESERVAS</strong> en nuestra página web.</p>
      <p>¡Gracias por ser parte de UNIQUE!</p>
    </div>
  `;

  await sendEmail({
    to: [params.userEmail],
    subject: "¿Cómo estuvo tu clase?",
    html,
  });
}

export type AnalisisGymRow = {
  gimnasio: string;
  clases: number;
  reservas: number;
  cupos: number;
  ocupacion: number;
};

export type AnalisisClaseRow = {
  gimnasio: string;
  clase: string;
  horario: string;
  reservas: number;
  cupos: number;
  ocupacion: number;
};

/** Análisis semanal de reservas por gimnasio — ranking, horarios con poca
 * demanda y clases casi llenas que podrían necesitar más cupos. Solo para
 * el dueño de la plataforma. */
export async function sendWeeklyAnalysisEmail(params: {
  ownerEmail: string;
  periodo: string;
  porGimnasio: AnalisisGymRow[];
  pocaDemanda: AnalisisClaseRow[];
  necesitanCupos: AnalisisClaseRow[];
}): Promise<void> {
  const pct = (n: number) => `${Math.round(n * 100)}%`;

  const gymRows = params.porGimnasio
    .map(
      (g) =>
        `<tr><td style="padding:6px 10px;border:1px solid #ddd;">${escapeHtml(g.gimnasio)}</td><td style="padding:6px 10px;border:1px solid #ddd;text-align:center;">${g.clases}</td><td style="padding:6px 10px;border:1px solid #ddd;text-align:center;">${g.reservas}/${g.cupos}</td><td style="padding:6px 10px;border:1px solid #ddd;text-align:center;">${pct(g.ocupacion)}</td></tr>`
    )
    .join("");

  const claseRow = (c: AnalisisClaseRow) =>
    `<tr><td style="padding:6px 10px;border:1px solid #ddd;">${escapeHtml(c.gimnasio)}</td><td style="padding:6px 10px;border:1px solid #ddd;">${escapeHtml(c.clase)}</td><td style="padding:6px 10px;border:1px solid #ddd;">${escapeHtml(c.horario)}</td><td style="padding:6px 10px;border:1px solid #ddd;text-align:center;">${c.reservas}/${c.cupos}</td><td style="padding:6px 10px;border:1px solid #ddd;text-align:center;">${pct(c.ocupacion)}</td></tr>`;

  const tableHeader = (cols: string[]) =>
    `<tr>${cols.map((c) => `<th style="padding:6px 10px;border:1px solid #ddd;background:#063009;color:#fff;">${c}</th>`).join("")}</tr>`;

  const html = `
    <div style="font-family: sans-serif; color:#111;">
      <p style="font-size:18px;font-weight:800;color:#063009;margin:0 0 4px;">Análisis semanal de reservas</p>
      <p style="margin:0 0 20px;color:#555;">Periodo: ${escapeHtml(params.periodo)}</p>

      <p style="font-weight:700;margin:20px 0 8px;">Gimnasios con más reservas</p>
      <table style="border-collapse:collapse;width:100%;font-size:13px;">
        ${tableHeader(["Gimnasio", "Clases", "Reservas/Cupos", "Ocupación"])}
        ${gymRows || `<tr><td colspan="4" style="padding:8px;">Sin datos esta semana.</td></tr>`}
      </table>

      <p style="font-weight:700;margin:24px 0 8px;">Horarios que casi no se mueven (≤30% de ocupación)</p>
      <table style="border-collapse:collapse;width:100%;font-size:13px;">
        ${tableHeader(["Gimnasio", "Clase", "Horario", "Reservas/Cupos", "Ocupación"])}
        ${params.pocaDemanda.map(claseRow).join("") || `<tr><td colspan="5" style="padding:8px;">Ninguno esta semana.</td></tr>`}
      </table>

      <p style="font-weight:700;margin:24px 0 8px;">Gimnasios/horarios que podrían necesitar más cupos (≥90% de ocupación)</p>
      <table style="border-collapse:collapse;width:100%;font-size:13px;">
        ${tableHeader(["Gimnasio", "Clase", "Horario", "Reservas/Cupos", "Ocupación"])}
        ${params.necesitanCupos.map(claseRow).join("") || `<tr><td colspan="5" style="padding:8px;">Ninguno esta semana.</td></tr>`}
      </table>
    </div>
  `;

  await sendEmail({
    to: [params.ownerEmail],
    subject: `Análisis semanal de reservas — ${params.periodo}`,
    html,
  });
}

/** Backup diario de seguridad: todas las tablas de Airtable en un solo
 * Excel adjunto, solo para el dueño de la plataforma. */
export async function sendBackupEmail(params: {
  ownerEmail: string;
  fecha: string;
  xlsx: Buffer;
}): Promise<void> {
  const html = `
    <div style="font-family: sans-serif;">
      <p style="font-size:18px;font-weight:800;color:#063009;margin:0 0 20px;">Backup diario — ${escapeHtml(params.fecha)}</p>
      <p>Adjunto va el respaldo completo de toda la información de Airtable de este día.</p>
    </div>
  `;

  await sendEmail({
    to: [params.ownerEmail],
    subject: `Backup - ${params.fecha}`,
    html,
    attachments: [toAttachment(`backup-${params.fecha}.xlsx`, params.xlsx)],
  });
}

/** Alerta operativa genérica al dueño de la plataforma — se usa en los
 * crons críticos (24h antes, 20 min antes, reporte quincenal, recordatorio
 * de clase) para avisar de inmediato si algo no se pudo mandar, en vez de
 * que el fallo quede en silencio hasta que alguien lo note por accidente.
 * Nunca lanza: si la alerta misma falla, no debe tumbar el cron que la
 * disparó — ya bastante daño hace un fallo silencioso, dos no ayudan. */
export async function sendOpsAlertEmail(params: {
  ownerEmail: string;
  asunto: string;
  detalle: string;
}): Promise<void> {
  const html = `
    <div style="font-family: sans-serif;">
      <p style="font-size:18px;font-weight:800;color:#ff4f3f;margin:0 0 20px;">🚨 ALERTA — ${escapeHtml(params.asunto)}</p>
      <pre style="white-space:pre-wrap;font-family:sans-serif;font-size:14px;">${escapeHtml(params.detalle)}</pre>
    </div>
  `;

  try {
    await sendEmail({
      to: [params.ownerEmail],
      subject: `🚨 ALERTA UNIQUE — ${params.asunto}`,
      html,
    });
  } catch {
    // No hay a quién más avisarle si esto falla — se deja constancia en la
    // respuesta JSON del cron (los llamadores igual devuelven el detalle).
  }
}

/** Alerta interna cuando alguien califica una clase con 3 estrellas o
 * menos — se manda solo al dueño de la plataforma, nunca al gimnasio ni
 * al usuario. */
export async function sendLowRatingAlertEmail(params: {
  ownerEmail: string;
  gimnasio: string;
  clase: string;
  userName: string;
  userEmail: string;
  userTelefono: string | null;
  calificacion: number;
  comentario: string;
}): Promise<void> {
  const html = `
    <div style="font-family: sans-serif;">
      <p style="font-size:18px;font-weight:800;color:#ff4f3f;margin:0 0 20px;">⚠️ URGENTE — CALIFICACIÓN BAJA</p>
      <p><strong>Gimnasio:</strong> ${escapeHtml(params.gimnasio)}</p>
      <p><strong>Clase:</strong> ${escapeHtml(params.clase)}</p>
      <p><strong>Usuario:</strong> ${escapeHtml(params.userName)}</p>
      <p><strong>Correo:</strong> ${escapeHtml(params.userEmail)}</p>
      <p><strong>Teléfono:</strong> ${params.userTelefono ? escapeHtml(params.userTelefono) : "(sin registrar)"}</p>
      <p><strong>Calificación:</strong> ${"★".repeat(params.calificacion)}${"☆".repeat(5 - params.calificacion)} (${params.calificacion}/5)</p>
      <p><strong>Comentario:</strong> ${params.comentario ? escapeHtml(params.comentario) : "(sin comentario)"}</p>
    </div>
  `;

  await sendEmail({
    to: [params.ownerEmail],
    subject: `URGENTE CALIFICACIÓN — ${params.calificacion}★ en ${params.clase}`,
    html,
  });
}

/** Aviso al dueño de la plataforma cada vez que alguien reserva una clase
 * (reserva directa o promoción automática desde lista de espera) — ver
 * createReservation en reservations.ts. No usa ninguna llamada a Airtable
 * propia: todos los datos ya estaban en memoria en ese punto (el gimnasio ya
 * se había consultado para validar el cupo/cutoff de la reserva). */
export async function sendNewReservationEmail(params: {
  ownerEmail: string;
  userName: string;
  userEmail: string;
  gimnasio: string;
  fechaISO: string;
  creditos: number;
  creditosRestantes: number;
}): Promise<void> {
  const fecha = new Date(params.fechaISO).toLocaleString("es-CO", {
    dateStyle: "full",
    timeStyle: "short",
    timeZone: "America/Bogota",
  });

  const html = `
    <div style="font-family: sans-serif;">
      <p style="font-size:18px;font-weight:800;color:#063009;margin:0 0 20px;">📅 Nueva reserva</p>
      <p><strong>Usuario:</strong> ${escapeHtml(params.userName)}</p>
      <p><strong>Correo:</strong> ${escapeHtml(params.userEmail)}</p>
      <p><strong>Gimnasio:</strong> ${escapeHtml(params.gimnasio)}</p>
      <p><strong>Clase:</strong> ${escapeHtml(fecha)}</p>
      <p><strong>Créditos cobrados:</strong> ${params.creditos} (le quedan ${params.creditosRestantes})</p>
    </div>
  `;

  try {
    await sendEmail({
      to: [params.ownerEmail],
      subject: `Nueva reserva — ${params.userName} en ${params.gimnasio}`,
      html,
    });
  } catch {
    // Nunca debe tumbar la reserva que ya se hizo — si este aviso falla,
    // simplemente no llega, sin reintentos (ver createReservation).
  }
}

/** Aviso al gimnasio de cada reserva nueva, apenas se hace — solo para los
 * gimnasios que lo pidieron (casilla "Correo por cada reserva", ver
 * GymBillingInfo.correoPorCadaReserva). Va solo al gimnasio: el dueño ya
 * recibe su propio aviso (sendNewReservationEmail). No lleva el correo ni
 * la cédula de la persona — eso le llega en la lista final. */
export async function sendNuevaReservaGimnasioEmail(params: {
  gymEmail: string | null;
  gimnasio: string;
  userName: string;
  clase: string;
  fechaISO: string;
  molestias?: string;
}): Promise<void> {
  const to = parseGymEmails(params.gymEmail);
  if (to.length === 0) return;
  const fecha = new Date(params.fechaISO).toLocaleString("es-CO", {
    dateStyle: "full",
    timeStyle: "short",
    timeZone: "America/Bogota",
  });
  const molestias = params.molestias?.trim();

  const html = `
    <div style="font-family: sans-serif;">
      <p style="font-size:18px;font-weight:800;color:#063009;margin:0 0 20px;">📅 Nueva reserva en ${escapeHtml(params.gimnasio)}</p>
      <p><strong>${escapeHtml(params.userName)}</strong> acaba de reservar por UNIQUE.</p>
      <p><strong>Clase:</strong> ${escapeHtml(params.clase)}</p>
      <p><strong>Fecha:</strong> ${escapeHtml(fecha)}</p>
      ${molestias ? `<p><strong>Molestias o lesiones:</strong> ${escapeHtml(molestias)}</p>` : ""}
      <p style="color:#666;">Antes de la clase les llega la lista final con todas las reservas.</p>
    </div>
  `;

  try {
    await sendEmail({ to, subject: `Nueva reserva — ${params.userName}, ${params.clase}`, html });
  } catch {
    // Nunca debe tumbar la reserva que ya se hizo — si falla, no llega.
  }
}

/** Avisa a la persona que acaba de salir de una lista de espera porque se
 * liberó un cupo y ya quedó reservada automático (créditos ya descontados,
 * visible en "Mis reservas") — ver promoverDeListaDeEspera en
 * reservations.ts. Al correo con el que tiene la cuenta, igual que
 * cualquier otro correo transaccional de la plataforma. */
export async function sendWaitlistPromotedEmail(params: {
  correo: string;
  userName: string;
  gimnasio: string;
  fechaISO: string;
}): Promise<void> {
  const fecha = new Date(params.fechaISO).toLocaleString("es-CO", {
    dateStyle: "full",
    timeStyle: "short",
    timeZone: "America/Bogota",
  });

  const html = `
    <div style="font-family: sans-serif;">
      <p style="font-size:18px;font-weight:800;color:#063009;margin:0 0 20px;">🎉 ¡Saliste de la lista de espera!</p>
      <p>Hola ${escapeHtml(params.userName)}, se liberó un cupo y te inscribimos automáticamente — ya te descontamos los créditos.</p>
      <p><strong>Gimnasio:</strong> ${escapeHtml(params.gimnasio)}</p>
      <p><strong>Clase:</strong> ${escapeHtml(fecha)}</p>
      <p>Ya puedes verla en "Mis reservas".</p>
    </div>
  `;

  try {
    await sendEmail({
      to: [params.correo],
      subject: `Saliste de la lista de espera — ${params.gimnasio}`,
      html,
    });
  } catch {
    // No bloquea la reserva ya hecha — si falla, simplemente no llega.
  }
}

/** Aviso a gerencia cada vez que alguien ENTRA a una lista de espera (no
 * cuando solo consulta su posición) — ver joinWaitlist en waitlist.ts. */
export async function sendNewWaitlistEmail(params: {
  ownerEmail: string;
  gymEmail: string | null;
  userName: string;
  userEmail: string;
  gimnasio: string;
  fechaISO: string | null;
}): Promise<void> {
  const fecha = params.fechaISO
    ? new Date(params.fechaISO).toLocaleString("es-CO", {
        dateStyle: "full",
        timeStyle: "short",
        timeZone: "America/Bogota",
      })
    : "(sin fecha registrada)";

  const html = `
    <div style="font-family: sans-serif;">
      <p style="font-size:18px;font-weight:800;color:#063009;margin:0 0 20px;">⏳ Nueva persona en lista de espera</p>
      <p><strong>Usuario:</strong> ${escapeHtml(params.userName)}</p>
      <p><strong>Correo:</strong> ${escapeHtml(params.userEmail)}</p>
      <p><strong>Gimnasio:</strong> ${escapeHtml(params.gimnasio)}</p>
      <p><strong>Clase:</strong> ${escapeHtml(fecha)}</p>
      <p style="color:#666;">Apruébala o recházala desde tu panel en UNIQUE.</p>
    </div>
  `;

  try {
    await sendEmail({
      ...recipients(params.gymEmail, params.ownerEmail),
      subject: `Lista de espera — ${params.userName} en ${params.gimnasio}`,
      html,
    });
  } catch {
    // No bloquea la entrada a la lista ya hecha — si falla, simplemente no llega.
  }
}

/** Cancelación con AVISO — la persona canceló con ${CANCELLATION_WINDOW_HOURS}h
 * o más de anticipación (ver `onTime` en cancelReservation), así que se le
 * devolvieron los créditos y el gimnasio NO cobra ese cupo: es puramente
 * informativo, para que sepan que ese puesto quedó libre de verdad. */
export async function sendCancelacionConAvisoEmail(params: {
  ownerEmail: string;
  gymEmail: string | null;
  userName: string;
  gimnasio: string;
  fechaISO: string;
}): Promise<void> {
  const fecha = new Date(params.fechaISO).toLocaleString("es-CO", {
    dateStyle: "full",
    timeStyle: "short",
    timeZone: "America/Bogota",
  });

  const html = `
    <div style="font-family: sans-serif;">
      <p style="font-size:18px;font-weight:800;color:#063009;margin:0 0 20px;">❌ Cancelación con aviso</p>
      <p><strong>${escapeHtml(params.userName)}</strong> canceló su reserva con tiempo de sobra.</p>
      <p><strong>Gimnasio:</strong> ${escapeHtml(params.gimnasio)}</p>
      <p><strong>Clase:</strong> ${escapeHtml(fecha)}</p>
      <p style="color:#666;">Le devolvimos el crédito, así que ese cupo queda libre — no les toca pagarlo.</p>
    </div>
  `;

  try {
    await sendEmail({
      ...recipients(params.gymEmail, params.ownerEmail),
      subject: `Cancelación — ${params.userName} en ${params.gimnasio}`,
      html,
    });
  } catch {
    // No bloquea la cancelación ya hecha — si falla, simplemente no llega.
  }
}

/** Cancelación TARDÍA — canceló dentro de las últimas
 * ${CANCELLATION_WINDOW_HOURS}h antes de la clase (ver `onTime` en
 * cancelReservation), así que NO se le devolvió el crédito: al gimnasio
 * igual le toca pagarse ese cupo (ya estaba contado en la liquidación),
 * así que puede ofrecérselo a alguien más sin perder nada. */
export async function sendCancelacionTardiaEmail(params: {
  ownerEmail: string;
  gymEmail: string | null;
  userName: string;
  gimnasio: string;
  fechaISO: string;
}): Promise<void> {
  const fecha = new Date(params.fechaISO).toLocaleString("es-CO", {
    dateStyle: "full",
    timeStyle: "short",
    timeZone: "America/Bogota",
  });

  const html = `
    <div style="font-family: sans-serif;">
      <p style="font-size:18px;font-weight:800;color:#063009;margin:0 0 20px;">⚠️ Cancelación tardía</p>
      <p><strong>${escapeHtml(params.userName)}</strong> canceló su reserva a última hora.</p>
      <p><strong>Gimnasio:</strong> ${escapeHtml(params.gimnasio)}</p>
      <p><strong>Clase:</strong> ${escapeHtml(fecha)}</p>
      <p style="color:#666;">Igual se les paga ese cupo — no le devolvimos el crédito a la persona. Pueden ofrecérselo a alguien más si quieren.</p>
    </div>
  `;

  try {
    await sendEmail({
      ...recipients(params.gymEmail, params.ownerEmail),
      subject: `Cancelación tardía — ${params.userName} en ${params.gimnasio}`,
      html,
    });
  } catch {
    // No bloquea la cancelación ya hecha — si falla, simplemente no llega.
  }
}

/** Factura electrónica de una compra (plan o créditos) — se manda apenas
 * Dataico confirma la generación (ver facturarCompra en billing.ts). Enlaza
 * al PDF de Dataico en vez de adjuntarlo — ese link ya queda vigente de
 * forma permanente del lado de Dataico. */
export async function sendInvoiceEmail(params: {
  correo: string;
  concepto: string;
  totalConIva: number;
  pdfUrl: string;
}): Promise<void> {
  const html = `
    <div style="font-family: sans-serif;">
      <p style="text-align:center;font-size:28px;font-weight:800;color:#063009;margin:0 0 24px;">UNIQUE</p>
      <p>¡Gracias por tu compra!</p>
      <p><strong>${escapeHtml(params.concepto)}</strong> — ${formatCOP(params.totalConIva)}</p>
      <p>Adjunto va el link a tu factura electrónica:</p>
      <p><a href="${params.pdfUrl}" target="_blank" rel="noopener noreferrer" style="color:#ff4f3f;font-weight:700;">Ver factura electrónica</a></p>
      <p>Equipo UNIQUE</p>
    </div>
  `;

  await sendEmail({
    to: [params.correo],
    subject: "Tu factura electrónica — UNIQUE",
    html,
  });
}

/** Correo de las 24h antes: adjunta el PDF "RESERVAS FINALES (24 h antes)".
 * No incluye el total a pagar (ese queda solo en el form de pagos). */
export async function sendLiquidacionEmail(params: {
  gymEmail: string | null;
  ownerEmail: string;
  clase: string;
  fechaLarga: string;
  hora: string;
  asistentes: string[];
  archivo: string;
  pdf: Buffer;
}): Promise<void> {
  const html = `
    <p>Hola,</p>
    <p>Les compartimos las reservas confirmadas para la clase de <strong>${escapeHtml(params.clase)}</strong>, programada para el ${escapeHtml(params.fechaLarga)} a las ${escapeHtml(params.hora)}.</p>
    <p>A continuación encontrarán el listado de personas que, hasta este momento, tienen su reserva confirmada:</p>
    ${attendeesListHtml(params.asistentes)}
    <p>Esta información se envía 24 horas antes del inicio de la clase para facilitar su organización.</p>
    <p>¡Gracias por ser parte de UNIQUE!</p>
  `;

  await sendEmail({
    ...recipients(params.gymEmail, params.ownerEmail),
    subject: "Reservas confirmadas para la clase en 24 h",
    html,
    attachments: [toAttachment(`pre-reservas-${params.archivo}.pdf`, params.pdf)],
  });
}

/** Correo de la lista final, justo antes de que empiece la clase (por
 * defecto 20 min, pero cada gimnasio puede tener su propio valor — ver
 * DEFAULT_RESERVAS_FINALES_MINUTES en gyms.ts). El texto del correo no
 * menciona los minutos exactos porque varían según el gimnasio; el PDF
 * adjunto "RESERVAS FINALES (N min antes)" sí trae el valor real de cada
 * uno. Puede incluir gente que reservó después del corte de las 24h. */
export async function sendReservasFinalesEmail(params: {
  gymEmail: string | null;
  ownerEmail: string;
  clase: string;
  asistentes: string[];
  archivo: string;
  pdf: Buffer;
}): Promise<void> {
  const html = `
    <p>Hola,</p>
    <p>La clase de <strong>${escapeHtml(params.clase)}</strong> está por comenzar.</p>
    <p>Les compartimos el listado final de asistentes confirmados:</p>
    ${attendeesListHtml(params.asistentes)}
    <p>Les deseamos una excelente clase y, como siempre, gracias por ser parte de UNIQUE.</p>
  `;

  await sendEmail({
    ...recipients(params.gymEmail, params.ownerEmail),
    subject: "Actualización final de asistentes – Clase próxima a iniciar",
    html,
    attachments: [toAttachment(`reservas-finales-${params.archivo}.pdf`, params.pdf)],
  });
}

/** Correo quincenal (días 1–14 y 15–fin de mes) para cada gimnasio: adjunta
 * el PDF "RESERVAS TOTALES DEL PERIODO" — solo cantidades, sin plata. */
export async function sendReservasTotalesPeriodoEmail(params: {
  gymEmail: string | null;
  ownerEmail: string;
  periodo: string;
  archivo: string;
  pdf: Buffer;
}): Promise<void> {
  const html = `
    <p>Hola,</p>
    <p>Les compartimos el registro de todas las reservas confirmadas en su gimnasio durante el periodo del ${escapeHtml(params.periodo)}.</p>
    <p>El documento adjunto incluye el detalle de cada reserva (nombre, cédula, clase y fecha) y el total por tipo de reserva.</p>
    <p>¡Gracias por ser parte de UNIQUE!</p>
  `;

  await sendEmail({
    ...recipients(params.gymEmail, params.ownerEmail),
    subject: `Registro de reservas del periodo — ${params.periodo}`,
    html,
    attachments: [toAttachment(`reservas-periodo-${params.archivo}.pdf`, params.pdf)],
  });
}

/** Correo quincenal (días 1–14 y 15–fin de mes), solo para el dueño: adjunta
 * el PDF "form pagos" con porcentaje, valor por reserva y total a pagar de
 * cada gimnasio. Nunca se manda a los gimnasios. */
export async function sendFormPagosEmail(params: {
  ownerEmail: string;
  periodo: string;
  pdf: Buffer;
}): Promise<void> {
  const html = `
    <p>Hola,</p>
    <p>Adjunto el detalle de pagos a gimnasios correspondiente al periodo del ${escapeHtml(params.periodo)}, con el porcentaje, el valor por reserva y el total a pagar de cada uno.</p>
    <p>¡Gracias!</p>
  `;

  await sendEmail({
    to: [params.ownerEmail],
    subject: `Form pagos — ${params.periodo}`,
    html,
    attachments: [toAttachment(`form-pagos-${params.periodo}.pdf`, params.pdf)],
  });
}

/** Solicitud de un gimnasio que quiere afiliarse a la plataforma. */
export async function sendGymApplicationEmail(params: {
  ownerEmail: string;
  nombre: string;
  direccion: string;
  ciudad: string;
  instagram: string;
  disciplina: string;
  descripcion: string;
  correo: string;
}): Promise<void> {
  const html = `
    <p>Nueva solicitud de afiliación de gimnasio:</p>
    <p>
      <strong>Nombre:</strong> ${escapeHtml(params.nombre)}<br/>
      <strong>Dirección:</strong> ${escapeHtml(params.direccion)}<br/>
      <strong>Ciudad:</strong> ${escapeHtml(params.ciudad)}<br/>
      <strong>Instagram:</strong> ${escapeHtml(params.instagram)}<br/>
      <strong>Disciplina:</strong> ${escapeHtml(params.disciplina)}<br/>
      <strong>Correo:</strong> ${escapeHtml(params.correo)}
    </p>
    <p><strong>Descripción:</strong><br/>${escapeHtml(params.descripcion).replace(/\n/g, "<br/>")}</p>
  `;

  await sendEmail({
    to: [params.ownerEmail],
    subject: `Nueva solicitud de gimnasio — ${params.nombre}`,
    html,
  });
}

/** Reporte del agente diario que revisa la salud de la web, la app y las
 * integraciones (Airtable, Clerk, Wompi, los cron jobs). `requiereAtencion`
 * resalta el asunto cuando el hallazgo es algo que el agente no debía
 * arreglar solo (ej. cualquier cosa de pagos o suscripciones). */
export async function sendAgentReportEmail(params: {
  ownerEmail: string;
  cuerpo: string;
  requiereAtencion: boolean;
}): Promise<void> {
  const html = `
    <div style="font-family: sans-serif; white-space: pre-wrap; line-height: 1.5;">
      ${escapeHtml(params.cuerpo)}
    </div>
  `;

  await sendEmail({
    to: [params.ownerEmail],
    subject: params.requiereAtencion
      ? "🚨 Agente diario — necesita tu atención"
      : "Agente diario — reporte de salud",
    html,
  });
}

/** Fotos de la caja de regalo (cerrada arriba, abierta abajo con el CTA
 * "adentro") — recortadas y ajustadas de color (rojo -> coral de la marca)
 * a partir de un render 3D que pasó Paula, alojadas en /public/email para
 * que cualquier cliente de correo las pueda cargar desde una URL real. Se
 * usa el dominio de producción siempre (no NEXT_PUBLIC_SITE_URL): quien
 * abre el correo las carga desde SU navegador, nunca desde donde corre el
 * servidor que arma el HTML. */
const EMAIL_ASSETS_BASE = "https://www.uniqueappcol.com/email";

/** Plantilla compartida de las dos variantes del correo de regalo (al
 * comprador y a quien lo recibe) — mismo formato de "tarjeta de regalo
 * festiva", solo cambian el saludo y el botón. Tabla + estilos inline a
 * propósito (nada de flexbox/grid ni CSS externo): es lo único que los
 * clientes de correo (Gmail, Outlook, Apple Mail) renderizan de forma
 * confiable. El botón se monta sobre la caja abierta con `position:relative`
 * + `top` negativo (un margen negativo directo en la tabla del botón le
 * rompía el fondo coral — el navegador dejaba de pintarlo) — funciona en
 * Gmail/Apple Mail; en clientes que ignoran position (Outlook de
 * escritorio) el botón simplemente cae justo debajo de la caja. */
function giftEmailHtml(params: {
  saludo: string;
  codigo: string;
  planLabel: string;
  fechaCompraLabel: string;
  fechaLimiteLabel: string;
  ctaLabel: string;
  ctaUrl: string;
  nota: string;
}): string {
  return `
    <div style="background:#063009;padding:32px 16px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;">
      <table role="presentation" width="100%" style="max-width:520px;margin:0 auto;border-collapse:collapse;">
        <tr>
          <td style="padding:8px 24px 0;text-align:center;">
            <p style="margin:0;font-size:12px;font-weight:800;letter-spacing:5px;text-transform:uppercase;color:#ffffff;opacity:0.55;">Un regalo para ti</p>
            <img src="${EMAIL_ASSETS_BASE}/gift-box-closed.png" width="200" alt="" style="display:block;margin:18px auto 4px;width:200px;max-width:60%;height:auto;" />
            <p style="margin:16px 0 0;font-size:20px;font-weight:800;line-height:1.4;color:#ffffff;">${escapeHtml(params.saludo)} 🎁</p>
          </td>
        </tr>
        <tr>
          <td style="padding:20px 24px 0;text-align:center;">
            <p style="margin:0;font-size:11px;font-weight:800;letter-spacing:4px;text-transform:uppercase;color:#ff4f3f;">Tu código</p>
            <p style="margin:10px 0 0;font-size:36px;font-weight:800;letter-spacing:6px;color:#ffffff;">${escapeHtml(params.codigo)}</p>
            <p style="margin:10px 0 0;font-size:14px;color:#ffffff;opacity:0.6;">Plan ${escapeHtml(params.planLabel)}</p>
            <p style="margin:18px 0 0;font-size:14px;line-height:1.6;color:#ffffff;opacity:0.85;">
              Comprado el <strong>${escapeHtml(params.fechaCompraLabel)}</strong><br />
              Válido hasta el <strong>${escapeHtml(params.fechaLimiteLabel)}</strong> (6 meses desde la compra)
            </p>
          </td>
        </tr>
        <tr>
          <td style="padding:12px 0 0;text-align:center;">
            <img src="${EMAIL_ASSETS_BASE}/gift-box-open.png" width="440" alt="" style="display:block;margin:0 auto;width:440px;max-width:90%;height:auto;" />
          </td>
        </tr>
        <tr>
          <td style="padding:0 24px;text-align:center;">
            <table role="presentation" style="position:relative;top:-56px;margin:0 auto;border-collapse:collapse;">
              <tr>
                <td style="border-radius:999px;background:#ff4f3f;">
                  <a href="${params.ctaUrl}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:14px 36px;font-size:14px;font-weight:700;color:#ffffff;text-decoration:none;border-radius:999px;">
                    ${escapeHtml(params.ctaLabel)}
                  </a>
                </td>
              </tr>
            </table>
          </td>
        </tr>
        <tr>
          <td style="padding:4px 32px 4px;text-align:center;">
            <p style="margin:0;font-size:13px;line-height:1.6;color:#ffffff;opacity:0.6;">
              ${escapeHtml(params.nota)}
            </p>
          </td>
        </tr>
        <tr>
          <td style="padding:20px 32px 8px;text-align:center;">
            <p style="margin:0;font-size:12px;color:#ffffff;opacity:0.35;">UNIQUE — Bogotá</p>
          </td>
        </tr>
      </table>
    </div>
  `;
}

/** Va al comprador justo después de pagar un regalo virtual (la física
 * tiene el suyo, sendGiftFisicaCompraEmail) — el código y el link
 * para verlo/imprimirlo o reenviarlo a quien se lo va a regalar (ver
 * /regalar/voucher/[codigo]). No lleva créditos todavía: esos solo se dan
 * cuando alguien canjea el código en /canjear. */
export async function sendGiftPurchaseEmail(params: {
  compradorEmail: string;
  compradorNombre: string;
  planLabel: string;
  codigo: string;
  fechaCompraLabel: string;
  fechaLimiteLabel: string;
  voucherUrl: string;
}): Promise<void> {
  const html = giftEmailHtml({
    saludo: `¡Hola ${params.compradorNombre}! Gracias por regalar un plan UNIQUE`,
    codigo: params.codigo,
    planLabel: params.planLabel,
    fechaCompraLabel: params.fechaCompraLabel,
    fechaLimiteLabel: params.fechaLimiteLabel,
    ctaLabel: "Ver mi regalo",
    ctaUrl: params.voucherUrl,
    nota: "Desde ahí puedes imprimirlo o mandárselo directo por correo a quien se lo vas a regalar.",
  });

  await sendEmail({
    to: [params.compradorEmail],
    subject: "Tu regalo UNIQUE está listo 🎁",
    html,
  });
}

/** Va al comprador de una tarjeta de regalo FÍSICA apenas se aprueba el
 * pago: confirma la compra y cuándo llega (2 a 3 días). A diferencia de la
 * virtual (sendGiftPurchaseEmail), no lleva botón para ver o imprimir el
 * regalo — la sorpresa va en la tarjeta —; el código solo aparece abajo, en
 * pequeño, por si se necesita. */
export async function sendGiftFisicaCompraEmail(params: {
  compradorEmail: string;
  compradorNombre: string;
  planLabel: string;
  codigo: string;
  para: string;
  deParte: string;
  direccion: string;
  ciudad: string;
}): Promise<void> {
  const para = params.para.trim() || "quien lo recibe";
  const fila = (k: string, v: string) => `
    <tr>
      <td style="padding:10px 0;border-bottom:1px solid rgba(6,48,10,0.1);font-size:12px;font-weight:800;letter-spacing:2px;text-transform:uppercase;color:#ff4f3f;white-space:nowrap;vertical-align:top;">${k}</td>
      <td style="padding:10px 0 10px 16px;border-bottom:1px solid rgba(6,48,10,0.1);font-size:15px;font-weight:600;color:#063009;text-align:right;">${escapeHtml(v)}</td>
    </tr>`;
  const html = `
    <div style="background:#063009;padding:32px 16px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;">
      <table role="presentation" width="100%" style="max-width:520px;margin:0 auto;border-collapse:collapse;">
        <tr>
          <td style="padding:8px 24px 0;text-align:center;">
            <p style="margin:0;font-size:12px;font-weight:800;letter-spacing:5px;text-transform:uppercase;color:#ffffff;opacity:0.55;">Compra aprobada</p>
            <img src="${EMAIL_ASSETS_BASE}/gift-box-closed.png" width="180" alt="" style="display:block;margin:18px auto 4px;width:180px;max-width:55%;height:auto;" />
            <p style="margin:18px 0 0;font-size:26px;font-weight:800;line-height:1.25;color:#ffffff;">¡${escapeHtml(params.compradorNombre)}, tu compra fue aprobada! 🎁</p>
            <p style="margin:12px 0 0;font-size:16px;line-height:1.55;color:#ffffff;opacity:0.85;">Tu regalo para <strong>${escapeHtml(para)}</strong> ya está en preparación.</p>
          </td>
        </tr>
        <tr>
          <td style="padding:24px 24px 0;">
            <table role="presentation" width="100%" style="border-collapse:collapse;background:#ffffff;border-radius:18px;">
              <tr>
                <td style="padding:22px 24px 8px;text-align:center;">
                  <p style="margin:0;font-size:11px;font-weight:800;letter-spacing:4px;text-transform:uppercase;color:#063009;opacity:0.6;">Lo recibirás en</p>
                  <p style="margin:6px 0 0;font-size:40px;font-weight:800;color:#ff4f3f;line-height:1;">2 a 3 días</p>
                </td>
              </tr>
              <tr>
                <td style="padding:8px 24px 18px;">
                  <table role="presentation" width="100%" style="border-collapse:collapse;">
                    ${fila("Regalo", `Plan ${params.planLabel}`)}
                    ${fila("Para", para)}
                    ${params.deParte.trim() ? fila("De parte de", params.deParte.trim()) : ""}
                    ${fila("Entrega", [params.direccion, params.ciudad].filter((x) => x.trim()).join(", "))}
                  </table>
                </td>
              </tr>
            </table>
          </td>
        </tr>
        <tr>
          <td style="padding:28px 32px 0;text-align:center;">
            <p style="margin:0;font-size:18px;font-weight:800;line-height:1.45;color:#ffffff;">Gracias por ser parte de la comunidad de UNIQUE 💚</p>
            <p style="margin:10px 0 0;font-size:13px;line-height:1.6;color:#ffffff;opacity:0.6;">Si necesitas cambiar algo de la entrega, escríbenos por WhatsApp.</p>
          </td>
        </tr>
        <tr>
          <td style="padding:24px 32px 8px;text-align:center;">
            <p style="margin:0;font-size:12px;color:#ffffff;opacity:0.4;">Código de la tarjeta, por si lo necesitas: ${escapeHtml(params.codigo)}</p>
            <p style="margin:8px 0 0;font-size:12px;color:#ffffff;opacity:0.35;">UNIQUE — Bogotá</p>
          </td>
        </tr>
      </table>
    </div>
  `;

  await sendEmail({
    to: [params.compradorEmail],
    subject: `¡Tu compra fue aprobada! Tu regalo para ${para} va en camino 🎁`,
    html,
  });
}

/** Aviso a gerencia cada vez que alguien canjea un código en "Canjear":
 * una tarjeta de regalo (virtual o física) o un cupón de créditos gratis
 * escrito ahí mismo (ej. las tarjetas físicas de 16 créditos). */
export async function sendRegaloActivadoEmail(params: {
  ownerEmail: string;
  codigo: string;
  correoDestino: string;
  creditos: number;
  /** "Tarjeta de regalo · Plan Starter · Física" o "Cupón de créditos gratis". */
  detalle: string;
  compradoPor?: string | null;
}): Promise<void> {
  const fecha = new Date().toLocaleString("es-CO", {
    dateStyle: "full",
    timeStyle: "short",
    timeZone: "America/Bogota",
  });
  const html = `
    <div style="font-family: sans-serif;">
      <p style="font-size:18px;font-weight:800;color:#063009;margin:0 0 20px;">🎁 Activaron un código de regalo</p>
      <p><strong>Código:</strong> ${escapeHtml(params.codigo)}</p>
      <p><strong>Qué era:</strong> ${escapeHtml(params.detalle)}</p>
      <p><strong>Créditos entregados:</strong> ${params.creditos}</p>
      <p><strong>Lo activó:</strong> ${escapeHtml(params.correoDestino)}</p>
      ${params.compradoPor ? `<p><strong>Lo compró:</strong> ${escapeHtml(params.compradoPor)}</p>` : ""}
      <p><strong>Fecha:</strong> ${escapeHtml(fecha)}</p>
    </div>
  `;

  try {
    await sendEmail({
      to: [params.ownerEmail],
      subject: `🎁 Código activado — ${params.codigo} (${params.correoDestino})`,
      html,
    });
  } catch {
    // No bloquea el canje ya hecho — si falla, simplemente no llega.
  }
}

/** Va directo a la persona que recibe el regalo (cuando el comprador usa el
 * formulario "Enviar a un amigo" en /regalar/voucher/[codigo]) — mismo
 * código, pero con el mensaje enfocado en cómo activarlo, no en la compra. */
export async function sendGiftCodeToRecipientEmail(params: {
  destinatarioEmail: string;
  compradorNombre: string;
  planLabel: string;
  codigo: string;
  fechaCompraLabel: string;
  fechaLimiteLabel: string;
  canjearUrl: string;
}): Promise<void> {
  const html = giftEmailHtml({
    saludo: `¡${params.compradorNombre} te regaló un plan UNIQUE!`,
    codigo: params.codigo,
    planLabel: params.planLabel,
    fechaCompraLabel: params.fechaCompraLabel,
    fechaLimiteLabel: params.fechaLimiteLabel,
    ctaLabel: "Activar mi regalo",
    ctaUrl: params.canjearUrl,
    nota: "Actívalo con el correo donde quieras recibir tus créditos.",
  });

  await sendEmail({
    to: [params.destinatarioEmail],
    subject: `${params.compradorNombre} te regaló un plan UNIQUE 🎁`,
    html,
  });
}

/** Mensaje del formulario de contacto del sitio. */
export async function sendContactEmail(params: {
  ownerEmail: string;
  name: string;
  fromEmail: string;
  message: string;
}): Promise<void> {
  const html = `
    <p>Nuevo mensaje de contacto de <strong>${escapeHtml(params.name)}</strong> (${escapeHtml(params.fromEmail)}):</p>
    <p>${escapeHtml(params.message).replace(/\n/g, "<br/>")}</p>
  `;

  await sendEmail({
    to: [params.ownerEmail],
    subject: `Nuevo mensaje de contacto — ${params.name}`,
    html,
  });
}

function fechaFinLabel(fechaFin: string): string {
  return `${formatFechaLarga(fechaFin)} a las ${formatHora(fechaFin)}`;
}

/** Confirma la compra de la Prueba UNIQUE de 1 semana — recuerda, arriba
 * del botón de pago ya se le mostró lo mismo, la conversión automática al
 * Starter si no cancela. */
export async function sendTrialPurchaseEmail(params: { correo: string; fechaFin: string }): Promise<void> {
  const html = `
    <div style="font-family: sans-serif;">
      <p style="text-align:center;font-size:28px;font-weight:800;color:#063009;margin:0 0 24px;">UNIQUE</p>
      <p>¡Arrancó tu Prueba UNIQUE de 1 semana! Ya tienes 16 créditos disponibles.</p>
      <p>El <strong>${fechaFinLabel(params.fechaFin)}</strong> se activa automáticamente el plan Starter (${formatCOP(209_900)}/mes, 32 créditos), salvo que canceles antes desde "Mi suscripción".</p>
      <p>Equipo UNIQUE</p>
    </div>
  `;
  await sendEmail({ to: [params.correo], subject: "Tu Prueba UNIQUE ya está activa", html });
}

/** 48h antes de que termine la prueba — ver getPruebasParaRecordatorio en
 * pruebas.ts. */
export async function sendTrialReminderEmail(params: {
  correo: string;
  fechaFin: string;
  cancelarUrl: string;
}): Promise<void> {
  const html = `
    <div style="font-family: sans-serif;">
      <p style="text-align:center;font-size:28px;font-weight:800;color:#063009;margin:0 0 24px;">UNIQUE</p>
      <p>Tu Prueba UNIQUE termina el <strong>${fechaFinLabel(params.fechaFin)}</strong>.</p>
      <p>Si no cancelas, se activa tu plan Starter por ${formatCOP(209_900)}/mes con 32 créditos.</p>
      <p>Si no quieres continuar, cancela aquí: <a href="${params.cancelarUrl}" style="color:#ff4f3f;font-weight:700;">${params.cancelarUrl}</a></p>
      <p>Equipo UNIQUE</p>
    </div>
  `;
  await sendEmail({ to: [params.correo], subject: "Tu Prueba UNIQUE termina en 48 horas", html });
}

/** Confirma que se canceló la renovación — los créditos y el acceso se
 * mantienen hasta fechaFin, nunca se cobra el Starter después de eso. */
export async function sendTrialCancelledEmail(params: { correo: string; fechaFin: string }): Promise<void> {
  const html = `
    <div style="font-family: sans-serif;">
      <p style="text-align:center;font-size:28px;font-weight:800;color:#063009;margin:0 0 24px;">UNIQUE</p>
      <p>Cancelamos la renovación de tu Prueba UNIQUE — no te vamos a cobrar el plan Starter.</p>
      <p>Tus créditos y tu acceso siguen disponibles hasta el <strong>${fechaFinLabel(params.fechaFin)}</strong>.</p>
      <p>Si cambias de opinión, puedes reactivarla desde "Mi suscripción" mientras siga vigente.</p>
      <p>Equipo UNIQUE</p>
    </div>
  `;
  await sendEmail({ to: [params.correo], subject: "Cancelamos tu renovación de la Prueba UNIQUE", html });
}

/** Confirma que la prueba se convirtió al Starter — el recibo real lo manda
 * aparte sendInvoiceEmail (vía facturarCompra); este es el aviso de que ya
 * quedó activo. */
export async function sendTrialConvertedEmail(params: { correo: string; credits: number }): Promise<void> {
  const html = `
    <div style="font-family: sans-serif;">
      <p style="text-align:center;font-size:28px;font-weight:800;color:#063009;margin:0 0 24px;">UNIQUE</p>
      <p>Tu Prueba UNIQUE terminó y activamos tu plan Starter — ya tienes ${params.credits} créditos disponibles.</p>
      <p>Te vamos a cobrar ${formatCOP(209_900)} cada mes hasta que decidas cancelar desde "Mi suscripción".</p>
      <p>Equipo UNIQUE</p>
    </div>
  `;
  await sendEmail({ to: [params.correo], subject: "¡Bienvenido a tu plan Starter! 🎉", html });
}

/** Plantilla de "no pudimos cobrar" con el diseño de marca (fondo verde,
 * tarjeta blanca, botón coral) — la usan la renovación mensual y el cobro
 * al terminar la Prueba. */
function htmlPagoFallido(params: {
  nombre: string | null;
  titulo: string;
  mensaje: string;
  detalle: { k: string; v: string }[];
  queSigue: string;
  ctaLabel: string;
  ctaUrl: string;
}): string {
  const fila = (k: string, v: string) => `
    <tr>
      <td style="padding:10px 0;border-bottom:1px solid rgba(6,48,10,0.1);font-size:12px;font-weight:800;letter-spacing:2px;text-transform:uppercase;color:#ff4f3f;white-space:nowrap;vertical-align:top;">${escapeHtml(k)}</td>
      <td style="padding:10px 0 10px 16px;border-bottom:1px solid rgba(6,48,10,0.1);font-size:15px;font-weight:600;color:#063009;text-align:right;">${escapeHtml(v)}</td>
    </tr>`;
  const saludo = params.nombre ? `Hola, ${escapeHtml(params.nombre)}` : "Hola";
  return `
    <div style="background:#063009;padding:32px 16px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;">
      <table role="presentation" width="100%" style="max-width:520px;margin:0 auto;border-collapse:collapse;">
        <tr>
          <td style="padding:8px 24px 0;text-align:center;">
            <p style="margin:0;font-size:30px;font-weight:900;letter-spacing:-0.5px;color:#ffffff;">UNIQUE</p>
            <p style="margin:22px 0 0;font-size:12px;font-weight:800;letter-spacing:5px;text-transform:uppercase;color:#d4ff3f;">Tu plan</p>
            <p style="margin:10px 0 0;font-size:26px;font-weight:800;line-height:1.25;color:#ffffff;">${saludo}, ${escapeHtml(params.titulo)}</p>
            <p style="margin:12px 0 0;font-size:16px;line-height:1.55;color:#ffffff;opacity:0.85;">${escapeHtml(params.mensaje)}</p>
          </td>
        </tr>
        <tr>
          <td style="padding:24px 24px 0;">
            <table role="presentation" width="100%" style="border-collapse:collapse;background:#ffffff;border-radius:18px;">
              <tr>
                <td style="padding:14px 24px 6px;">
                  <table role="presentation" width="100%" style="border-collapse:collapse;">
                    ${params.detalle.map((d) => fila(d.k, d.v)).join("")}
                  </table>
                </td>
              </tr>
              <tr>
                <td style="padding:12px 24px 0;">
                  <p style="margin:0;font-size:14px;line-height:1.6;color:#063009;">${escapeHtml(params.queSigue)}</p>
                </td>
              </tr>
              <tr>
                <td style="padding:20px 24px 24px;text-align:center;">
                  <a href="${params.ctaUrl}" style="display:inline-block;background:#ff4f3f;color:#ffffff;text-decoration:none;font-size:15px;font-weight:800;padding:14px 28px;border-radius:999px;">${escapeHtml(params.ctaLabel)}</a>
                  <p style="margin:12px 0 0;font-size:12px;color:#063009;opacity:0.6;">Puedes pagar con otra tarjeta o con Nequi.</p>
                </td>
              </tr>
            </table>
          </td>
        </tr>
        <tr>
          <td style="padding:28px 32px 0;text-align:center;">
            <p style="margin:0;font-size:18px;font-weight:800;line-height:1.45;color:#ffffff;">Te esperamos de vuelta en la comunidad 💚</p>
            <p style="margin:10px 0 0;font-size:13px;line-height:1.6;color:#ffffff;opacity:0.6;">¿Tienes alguna duda? Responde este correo o escríbenos por WhatsApp.</p>
          </td>
        </tr>
        <tr>
          <td style="padding:24px 32px 8px;text-align:center;">
            <p style="margin:0;font-size:12px;color:#ffffff;opacity:0.35;">UNIQUE — Bogotá</p>
          </td>
        </tr>
      </table>
    </div>
  `;
}

/** Renovación mensual rechazada (ver api/cron/billing): la suscripción
 * queda en "Pago fallido" y el cron ya no la vuelve a cobrar, así que la
 * persona tiene que volver a comprar su plan. */
export async function sendRenovacionFallidaEmail(params: {
  correo: string;
  nombre: string | null;
  plan: string;
  valor: number;
  planesUrl: string;
}): Promise<void> {
  const html = htmlPagoFallido({
    nombre: params.nombre,
    titulo: "no pudimos renovar tu plan",
    mensaje: "Intentamos cobrar la renovación de tu plan UNIQUE, pero tu banco no aprobó el pago. No te cobramos nada.",
    detalle: [
      { k: "Plan", v: params.plan },
      { k: "Valor", v: `$${params.valor.toLocaleString("es-CO")}` },
      { k: "Estado", v: "Pago no aprobado" },
    ],
    queSigue:
      "Para seguir entrenando en todos los gimnasios, renueva tu plan con otra tarjeta o con Nequi. Toma menos de un minuto y tus créditos se activan al instante.",
    ctaLabel: "Renovar mi plan",
    ctaUrl: params.planesUrl,
  });
  await sendEmail({ to: [params.correo], subject: "No pudimos renovar tu plan UNIQUE 💚", html });
}

/** Cobro fallido al terminar la prueba — `definitivo` distingue el primer
 * intento (se reintentará en 24h) del segundo (ya no hay más intentos, la
 * cuenta se queda sin plan activo). */
export async function sendTrialPaymentFailedEmail(params: {
  correo: string;
  definitivo: boolean;
  actualizarTarjetaUrl: string;
  nombre?: string | null;
}): Promise<void> {
  const html = htmlPagoFallido({
    nombre: params.nombre ?? null,
    titulo: "no pudimos activar tu plan Starter",
    mensaje: "Tu Prueba UNIQUE terminó e intentamos cobrar tu plan Starter, pero tu banco no aprobó el pago.",
    detalle: [
      { k: "Plan", v: "Starter" },
      { k: "Estado", v: params.definitivo ? "Sin plan activo" : "Lo intentamos otra vez en 24 h" },
    ],
    queSigue: params.definitivo
      ? "Ya lo intentamos dos veces, así que tu cuenta se quedó sin plan activo por ahora. Si quieres seguir entrenando, actualiza tu medio de pago y activa tu plan."
      : "Vamos a intentarlo de nuevo en 24 horas. Si quieres evitar que falle otra vez, actualiza tu medio de pago antes.",
    ctaLabel: params.definitivo ? "Activar mi plan" : "Actualizar mi medio de pago",
    ctaUrl: params.actualizarTarjetaUrl,
  });
  await sendEmail({
    to: [params.correo],
    subject: params.definitivo ? "No pudimos activar tu plan Starter" : "No pudimos cobrar tu plan Starter",
    html,
  });
}

/** Confirmación de una experiencia Premium pagada (créditos + plata) — va a
 * la persona apenas Wompi aprueba el pago (ver experiencias-premium.ts). Los
 * detalles del día (punto de encuentro, qué llevar) se mandan después. */
export async function sendExperienciaPremiumConfirmadaEmail(params: {
  userEmail: string;
  nombre: string;
  experiencia: string;
  fechaISO: string;
  creditos: number;
  plata: number;
}): Promise<void> {
  const fecha = new Date(params.fechaISO).toLocaleString("es-CO", {
    dateStyle: "full",
    timeStyle: "short",
    timeZone: "America/Bogota",
  });
  const pagado = [
    params.creditos > 0 ? `${params.creditos} créditos` : null,
    params.plata > 0 ? `$${params.plata.toLocaleString("es-CO")}` : null,
  ]
    .filter(Boolean)
    .join(" + ");
  const html = `
    <div style="font-family: sans-serif;">
      <p style="text-align:center;font-size:28px;font-weight:800;color:#063009;margin:0 0 24px;">UNIQUE</p>
      <p style="font-size:18px;font-weight:800;color:#ff4f3f;margin:0 0 20px;">¡TU CUPO ESTÁ CONFIRMADO!</p>
      <p>¡Hola, ${escapeHtml(params.nombre)}!</p>
      <p>Ya eres parte de <strong>${escapeHtml(params.experiencia)}</strong>, el <strong>${escapeHtml(fecha)}</strong>.</p>
      <p><strong>Pagaste:</strong> ${escapeHtml(pagado)}</p>
      <p>Unos días antes te escribimos a este correo con todos los detalles: punto de encuentro, hora exacta y qué llevar.</p>
      <p>Si te sale algo, puedes cancelar desde la app hasta 5 días antes y te devolvemos todo.</p>
      <p>¡Nos vemos allá!<br>Equipo UNIQUE</p>
    </div>
  `;
  await sendEmail({
    to: [params.userEmail],
    subject: `Cupo confirmado — ${params.experiencia}`,
    html,
  });
}
