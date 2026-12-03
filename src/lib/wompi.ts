import crypto from "node:crypto";
import { cached } from "./server-cache";

export const WOMPI_CHECKOUT_URL = "https://checkout.wompi.co/p/";

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Falta la variable de entorno ${name}.`);
  return value;
}

export function wompiPublicKey(): string {
  return requireEnv("NEXT_PUBLIC_WOMPI_PUBLIC_KEY");
}

function wompiIntegritySecret(): string {
  return requireEnv("WOMPI_INTEGRITY_SECRET");
}

function wompiEventsSecret(): string {
  return requireEnv("WOMPI_EVENTS_SECRET");
}

export function wompiEnvironment(): "test" | "prod" {
  return wompiPublicKey().startsWith("pub_prod_") ? "prod" : "test";
}

function wompiApiBase(): string {
  return wompiEnvironment() === "prod"
    ? "https://production.wompi.co/v1"
    : "https://sandbox.wompi.co/v1";
}

/** Firma de integridad exigida por el Web Checkout de Wompi. Debe generarse
 * en el servidor: SHA256(referencia + montoEnCentavos + moneda + secreto). */
export function buildIntegritySignature(
  reference: string,
  amountInCents: number,
  currency: string
): string {
  const raw = `${reference}${amountInCents}${currency}${wompiIntegritySecret()}`;
  return crypto.createHash("sha256").update(raw).digest("hex");
}

type WompiEventPayload = {
  event: string;
  data: { transaction: Record<string, unknown> };
  signature: { properties: string[]; checksum: string };
  timestamp: number;
};

function getByPath(obj: unknown, path: string): unknown {
  return path.split(".").reduce<unknown>((acc, key) => {
    if (acc && typeof acc === "object") return (acc as Record<string, unknown>)[key];
    return undefined;
  }, obj);
}

/** Verifica el checksum de un evento (webhook) de Wompi. Las rutas en
 * signature.properties son relativas a `data` (ej: "transaction.id"). */
export function verifyEventChecksum(payload: WompiEventPayload): boolean {
  const { properties, checksum } = payload.signature ?? {};
  if (!properties || !checksum) return false;

  const values = properties.map((path) => getByPath(payload.data, path) ?? "");
  const raw = `${values.join("")}${payload.timestamp}${wompiEventsSecret()}`;
  const expected = crypto.createHash("sha256").update(raw).digest("hex");
  return expected.toUpperCase() === checksum.toUpperCase();
}

export type WompiTransaction = {
  id: string;
  status: string;
  reference: string;
  amountInCents: number;
};

export async function fetchTransaction(id: string): Promise<WompiTransaction | null> {
  const res = await fetch(`${wompiApiBase()}/transactions/${id}`, {
    headers: { Authorization: `Bearer ${wompiPublicKey()}` },
    cache: "no-store",
  });
  if (!res.ok) return null;
  const json = await res.json();
  const tx = json.data;
  if (!tx) return null;
  return {
    id: tx.id,
    status: tx.status,
    reference: tx.reference,
    amountInCents: tx.amount_in_cents,
  };
}

function wompiPrivateKey(): string {
  return requireEnv("WOMPI_PRIVATE_KEY");
}

export type AcceptanceTokens = {
  acceptanceToken: string;
  personalAuthToken: string;
  permalinkAcceptance: string;
  permalinkPersonalAuth: string;
};

const ACCEPTANCE_TOKENS_CACHE_TTL_MS = 5 * 60 * 1000;

async function requestAcceptanceTokens(): Promise<AcceptanceTokens> {
  const res = await fetch(`${wompiApiBase()}/merchants/${wompiPublicKey()}`, {
    cache: "no-store",
  });
  if (!res.ok) throw new Error("No pudimos obtener los términos de Wompi.");
  const json = await res.json();
  const data = json.data;
  return {
    acceptanceToken: data.presigned_acceptance.acceptance_token,
    personalAuthToken: data.presigned_personal_data_auth.acceptance_token,
    permalinkAcceptance: data.presigned_acceptance.permalink,
    permalinkPersonalAuth: data.presigned_personal_data_auth.permalink,
  };
}

/** Los tokens de aceptación (términos + tratamiento de datos) que Wompi
 * exige mostrarle a la persona antes de guardar su tarjeta. Expiran a los
 * ~30 minutos — se cachean 5 minutos (bien dentro de ese margen) para no
 * pedirle a Wompi los mismos tokens en cada apertura de la pantalla de
 * pago.
 *
 * Solo para MOSTRAR los links de términos/tratamiento de datos en pantalla.
 * Nunca uses el `acceptanceToken`/`personalAuthToken` de acá para crear una
 * fuente de pago — Wompi los invalida ("ya fue usado") apenas se consumen
 * una vez, y esta copia se comparte entre todas las compras que caigan
 * dentro de la misma ventana de 5 minutos. Para eso usa
 * `fetchFreshAcceptanceTokens`. */
export async function fetchAcceptanceTokens(): Promise<AcceptanceTokens> {
  return cached("wompi:acceptanceTokens", ACCEPTANCE_TOKENS_CACHE_TTL_MS, requestAcceptanceTokens);
}

/** Igual que `fetchAcceptanceTokens`, pero sin caché — pide un par de
 * tokens nuevo cada vez. Úsalo justo antes de `createPaymentSource`: como
 * Wompi los invalida al primer uso, dos compras que compartieran el mismo
 * token cacheado se pisarían la una a la otra con "El token de aceptación
 * ya fue usado". */
export async function fetchFreshAcceptanceTokens(): Promise<AcceptanceTokens> {
  return requestAcceptanceTokens();
}

export type WompiPaymentSource = { id: number; status: string };

/** Guarda una tarjeta tokenizada — o una cuenta Nequi ya aprobada — como
 * "fuente de pago" reutilizable, para poder cobrarla luego sin que la
 * persona esté presente (suscripción). El token de Nequi empieza por
 * "nequi_" (sale de POST /tokens/nequi y la persona lo aprueba en su app de
 * Nequi); el de tarjeta, por "tok_". `cardToken` recibe cualquiera de los
 * dos: así ningún llamador tiene que cambiar para aceptar Nequi. */
export async function createPaymentSource(params: {
  cardToken: string;
  customerEmail: string;
  acceptanceToken: string;
  personalAuthToken: string;
}): Promise<WompiPaymentSource> {
  const res = await fetch(`${wompiApiBase()}/payment_sources`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${wompiPrivateKey()}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      type: esTokenNequi(params.cardToken) ? "NEQUI" : "CARD",
      token: params.cardToken,
      customer_email: params.customerEmail,
      acceptance_token: params.acceptanceToken,
      accept_personal_auth: params.personalAuthToken,
    }),
  });
  const json = await res.json();
  if (!res.ok) {
    throw new Error(
      json?.error?.messages
        ? JSON.stringify(json.error.messages)
        : esTokenNequi(params.cardToken)
          ? "No pudimos guardar tu cuenta Nequi."
          : "No pudimos guardar la tarjeta."
    );
  }
  return { id: json.data.id, status: json.data.status };
}

export function esTokenNequi(token: string): boolean {
  return token.startsWith("nequi_");
}

/** CARD o NEQUI — hace falta al cobrar: a una fuente Nequi no se le manda
 * `payment_method` (las cuotas son solo de tarjeta). Se cachea por id (el
 * tipo de una fuente de pago nunca cambia). */
async function tipoFuenteDePago(paymentSourceId: number): Promise<string> {
  return cached(`wompi:paymentSourceType:${paymentSourceId}`, 24 * 60 * 60 * 1000, async () => {
    const res = await fetch(`${wompiApiBase()}/payment_sources/${paymentSourceId}`, {
      headers: { Authorization: `Bearer ${wompiPrivateKey()}` },
    });
    const json = await res.json().catch(() => null);
    return (json?.data?.type as string | undefined) ?? "CARD";
  });
}

/** Cobra una fuente de pago guardada, server-to-server, sin que la persona
 * esté presente (renovación mensual). Requiere la llave privada — nunca
 * llamar esto desde el cliente. */
function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Cobra una fuente de pago guardada, server-to-server, sin que la persona
 * esté presente (renovación mensual). Requiere la llave privada — nunca
 * llamar esto desde el cliente. Wompi puede responder "PENDING" y resolver
 * el estado final unos segundos después, así que se hace un poll corto acá;
 * si sigue pendiente, el webhook lo termina de confirmar más tarde. */
export async function chargeWithPaymentSource(params: {
  amountInCents: number;
  customerEmail: string;
  paymentSourceId: number;
  reference: string;
}): Promise<WompiTransaction> {
  const signature = buildIntegritySignature(params.reference, params.amountInCents, "COP");
  const esNequi = (await tipoFuenteDePago(params.paymentSourceId)) === "NEQUI";
  const res = await fetch(`${wompiApiBase()}/transactions`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${wompiPrivateKey()}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      amount_in_cents: params.amountInCents,
      currency: "COP",
      customer_email: params.customerEmail,
      payment_source_id: params.paymentSourceId,
      ...(esNequi ? {} : { payment_method: { installments: 1 } }),
      reference: params.reference,
      signature,
    }),
  });
  const json = await res.json();
  if (!res.ok) {
    throw new Error(json?.error?.messages ? JSON.stringify(json.error.messages) : "No pudimos cobrar la tarjeta.");
  }
  let tx = json.data;

  for (let i = 0; i < 5 && tx.status === "PENDING"; i++) {
    await sleep(2000);
    const polled = await fetchTransaction(tx.id);
    if (polled) tx = { ...tx, status: polled.status };
  }

  return { id: tx.id, status: tx.status, reference: tx.reference, amountInCents: tx.amount_in_cents };
}

/** Pago ÚNICO con Nequi, sin vincular la cuenta: Wompi le manda a la
 * persona una notificación en su app de Nequi para aprobar este cobro
 * puntual. Vuelve casi siempre en PENDING — la aprobación llega después por
 * el webhook (transaction.updated). Es lo que usan los créditos sueltos; los
 * planes sí vinculan Nequi (createPaymentSource) porque cobran cada mes. */
export async function crearTransaccionNequi(params: {
  amountInCents: number;
  customerEmail: string;
  reference: string;
  telefono: string;
  acceptanceToken: string;
  personalAuthToken: string;
}): Promise<WompiTransaction> {
  const signature = buildIntegritySignature(params.reference, params.amountInCents, "COP");
  const res = await fetch(`${wompiApiBase()}/transactions`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${wompiPrivateKey()}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      acceptance_token: params.acceptanceToken,
      accept_personal_auth: params.personalAuthToken,
      amount_in_cents: params.amountInCents,
      currency: "COP",
      customer_email: params.customerEmail,
      reference: params.reference,
      signature,
      payment_method: { type: "NEQUI", phone_number: params.telefono },
    }),
  });
  const json = await res.json();
  if (!res.ok) {
    const motivo = json?.error?.reason ?? (json?.error?.messages ? JSON.stringify(json.error.messages) : null);
    throw new Error(motivo ? `Nequi: ${motivo}` : "No pudimos enviar el pago a tu Nequi.");
  }
  const tx = json.data;
  return { id: tx.id, status: tx.status, reference: tx.reference, amountInCents: tx.amount_in_cents };
}
