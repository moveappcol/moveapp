import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/wompi", () => ({
  chargeWithPaymentSource: vi.fn(),
  crearTransaccionNequi: vi.fn(),
  fetchFreshAcceptanceTokens: vi.fn().mockResolvedValue({ acceptanceToken: "acc", personalAuthToken: "per" }),
}));
vi.mock("@/lib/pagos", () => ({
  createPendingPago: vi.fn().mockResolvedValue("pago1"),
  updatePagoEstado: vi.fn(),
  updatePagoFactura: vi.fn(),
  claimPagoAprobado: vi.fn().mockResolvedValue(true),
  reserveNextFacturaNumero: vi.fn().mockResolvedValue(1),
  reserveNextNotaCreditoNumero: vi.fn().mockResolvedValue(1),
}));
vi.mock("@/lib/users", () => ({ addCreditsByEmail: vi.fn(), deductCreditsByEmail: vi.fn(), getUserCreditsByEmail: vi.fn() }));
vi.mock("@/lib/dataico", () => ({
  createElectronicInvoice: vi.fn().mockResolvedValue({ ok: true, pdfUrl: "http://x", cufe: "c" }),
  createCreditNote: vi.fn(),
  extractInvoiceUuidFromPdfUrl: vi.fn(),
}));
vi.mock("@/lib/email", () => ({ sendOpsAlertEmail: vi.fn(), sendInvoiceEmail: vi.fn(), sendGiftPurchaseEmail: vi.fn() }));
vi.mock("@/lib/referidos", () => ({ procesarReferido: vi.fn() }));
vi.mock("@/lib/regalos", () => ({ crearRegalo: vi.fn() }));
vi.mock("@/lib/pruebas", () => ({ crearPrueba: vi.fn() }));
vi.mock("@/lib/subscriptions", () => ({ upsertSubscription: vi.fn(), trackPruebaSubscription: vi.fn() }));
vi.mock("@/lib/creditos-prueba", () => ({ creditosQuedanDePrueba: vi.fn() }));

import { crearTransaccionNequi } from "@/lib/wompi";
import { createPendingPago, updatePagoEstado } from "@/lib/pagos";
import { addCreditsByEmail } from "@/lib/users";
import { cobrarCreditosSueltosConNequi } from "@/lib/billing";

const base = { correo: "julio@test.com", cantidad: 5, ownerRef: "user_1" };

describe("cobrarCreditosSueltosConNequi — pago único, sin vincular la cuenta", () => {
  beforeEach(() => vi.clearAllMocks());

  it("manda el cobro a Nequi y deja el pago Pendiente con su referencia para consultarlo", async () => {
    vi.mocked(crearTransaccionNequi).mockResolvedValue({ id: "tx1", status: "PENDING", reference: "r", amountInCents: 4000000 });

    const r = await cobrarCreditosSueltosConNequi({ ...base, telefono: "324 236 2692" });

    expect(r.ok).toBe(false);
    expect(r.ok === false && r.pending && r.reference).toBeTruthy();
    expect(vi.mocked(crearTransaccionNequi).mock.calls[0][0]).toMatchObject({ telefono: "3242362692", acceptanceToken: "acc" });
    expect(createPendingPago).toHaveBeenCalledWith(expect.objectContaining({ tipo: "suelto", creditos: 5 }));
    expect(updatePagoEstado).toHaveBeenCalledWith("pago1", "Pendiente", "tx1");
    expect(addCreditsByEmail).not.toHaveBeenCalled(); // los acredita el webhook al aprobarse
  });

  it("si Wompi rechaza el envío, el pago queda Rechazado y se muestra el motivo", async () => {
    vi.mocked(crearTransaccionNequi).mockRejectedValue(new Error("Nequi: Ese cliente no existe"));

    const r = await cobrarCreditosSueltosConNequi({ ...base, telefono: "3000000000" });

    expect(r).toMatchObject({ ok: false, error: "Nequi: Ese cliente no existe" });
    expect(updatePagoEstado).toHaveBeenCalledWith("pago1", "Rechazado", "");
  });

  it("un celular que no tiene 10 dígitos no crea pago ni cobra", async () => {
    const r = await cobrarCreditosSueltosConNequi({ ...base, telefono: "12345" });

    expect(r.ok).toBe(false);
    expect(createPendingPago).not.toHaveBeenCalled();
    expect(crearTransaccionNequi).not.toHaveBeenCalled();
  });
});
