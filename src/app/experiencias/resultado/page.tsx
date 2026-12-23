import Link from "next/link";
import { fetchTransaction } from "@/lib/wompi";
import PurchaseTracker from "@/components/analytics/purchase-tracker";

/** A donde vuelve Wompi después de pagar una experiencia Premium (Wompi le
 * agrega ?id=<transacción>). La reserva la crea el webhook, no esta página:
 * acá solo se cuenta cómo salió el pago. */
const COPY: Record<string, { title: string; body: string }> = {
  APPROVED: {
    title: "¡Tu cupo está confirmado! 🎉",
    body: "Te mandamos la confirmación a tu correo. Unos días antes te escribimos con el punto de encuentro, la hora exacta y qué llevar. La reserva ya aparece en Mis reservas.",
  },
  PENDING: {
    title: "Tu pago se está procesando",
    body: "Apenas Wompi lo apruebe confirmamos tu cupo y te llega un correo. No tienes que hacer nada más.",
  },
  DECLINED: {
    title: "El pago no se aprobó",
    body: "No se cobró nada ni se usaron tus créditos. Puedes intentarlo otra vez con otro medio de pago.",
  },
  VOIDED: {
    title: "El pago fue anulado",
    body: "No se cobró nada ni se usaron tus créditos.",
  },
  ERROR: {
    title: "Hubo un error con el pago",
    body: "No se cobró nada ni se usaron tus créditos. Intenta otra vez en unos minutos.",
  },
};

export default async function ExperienciaResultadoPage({
  searchParams,
}: {
  searchParams: Promise<{ id?: string }>;
}) {
  const { id } = await searchParams;
  const tx = id ? await fetchTransaction(id) : null;
  const esExperiencia = tx?.reference.startsWith("mv.experiencia.") ?? false;
  const copy = tx && esExperiencia ? COPY[tx.status] : null;

  return (
    <section className="mx-auto max-w-lg px-4 py-24 text-center sm:px-6">
      {tx?.status === "APPROVED" && esExperiencia && (
        <PurchaseTracker transactionId={tx.id} value={tx.amountInCents / 100} />
      )}
      <h1 className="font-heading text-2xl font-bold text-move-green">
        {copy?.title ?? "No encontramos tu pago"}
      </h1>
      <p className="mt-3 font-body text-sm text-move-green/70">
        {copy?.body ?? "Si pagaste y no te llega la confirmación en unos minutos, escríbenos a gerencia@uniqueappcol.com."}
      </p>
      <div className="mt-8 flex flex-wrap justify-center gap-3">
        <Link
          href="/mis-reservas"
          className="inline-block rounded-full bg-move-coral px-6 py-3 font-heading text-sm font-semibold text-white transition-opacity hover:opacity-90"
        >
          Ver mis reservas
        </Link>
        <Link
          href="/experiencias"
          className="inline-block rounded-full border border-move-green/20 px-6 py-3 font-heading text-sm font-semibold text-move-green"
        >
          Ver experiencias
        </Link>
      </div>
    </section>
  );
}
