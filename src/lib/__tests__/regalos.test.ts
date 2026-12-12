import { describe, it, expect, vi, beforeEach } from "vitest";
import { fakeRecord, fakeTable, fakeBase } from "./airtable-mock";

vi.mock("@/lib/airtable", () => ({
  getAirtableBase: vi.fn(),
  escapeFormulaValue: (v: string) => v,
}));
vi.mock("@/lib/users", () => ({ addCreditsByEmail: vi.fn() }));
vi.mock("@/lib/cupones", () => ({
  validateCoupon: vi.fn(),
  redeemFreeCouponForEmail: vi.fn(),
}));
vi.mock("@/lib/email", () => ({ sendRegaloActivadoEmail: vi.fn() }));
vi.mock("@/lib/subscriptions", () => ({
  getSubscriptionByEmail: vi.fn(),
  upsertSubscription: vi.fn(),
}));

import { getAirtableBase } from "@/lib/airtable";
import { getSubscriptionByEmail, upsertSubscription } from "@/lib/subscriptions";
import { validateCoupon, redeemFreeCouponForEmail } from "@/lib/cupones";
import { sendRegaloActivadoEmail } from "@/lib/email";
import { canjearRegalo, findRegaloByCodigo } from "@/lib/regalos";

function regaloRecord() {
  const hoy = new Date().toISOString().slice(0, 10);
  const limite = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  return fakeRecord("reg1", {
    Codigo: "ABCD-1234",
    Plan: "plan-starter",
    CompradoPorCorreo: "ana@test.com",
    CompradoPorNombre: "Ana",
    PagoId: "pago1",
    FechaCompra: hoy,
    FechaLimite: limite,
    Estado: "Sin activar",
  });
}

describe("canjearRegalo — visibilidad en Suscripciones", () => {
  beforeEach(() => vi.clearAllMocks());

  it("un regalo de plan pagado queda en Suscripciones como Cancelada si no tenía plan real", async () => {
    (getAirtableBase as unknown as ReturnType<typeof vi.fn>).mockReturnValue(
      fakeBase({ Regalosnavidad: fakeTable([regaloRecord()]) })
    );
    (getSubscriptionByEmail as ReturnType<typeof vi.fn>).mockResolvedValue(null);

    const result = await canjearRegalo("ABCD-1234", "pepe@test.com");

    expect(result.ok).toBe(true);
    expect(upsertSubscription).toHaveBeenCalledWith(
      expect.objectContaining({ correo: "pepe@test.com", plan: "plan-starter", estado: "Cancelada" })
    );
  });

  it("no toca Suscripciones si la persona ya tiene un plan real Activa (no la cancela sin querer)", async () => {
    (getAirtableBase as unknown as ReturnType<typeof vi.fn>).mockReturnValue(
      fakeBase({ Regalosnavidad: fakeTable([regaloRecord()]) })
    );
    (getSubscriptionByEmail as ReturnType<typeof vi.fn>).mockResolvedValue({
      estado: "Activa",
      plan: "plan-balance",
    });

    const result = await canjearRegalo("ABCD-1234", "pepe@test.com");

    expect(result.ok).toBe(true);
    expect(upsertSubscription).not.toHaveBeenCalled();
  });

  it("un cupón de créditos gratis (no pagado) nunca toca Suscripciones", async () => {
    (getAirtableBase as unknown as ReturnType<typeof vi.fn>).mockReturnValue(
      fakeBase({ Regalosnavidad: fakeTable([]) })
    );
    (validateCoupon as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: true,
      cupon: { recordId: "c1", codigo: "REGALO8", tipo: "Créditos gratis", creditos: 8 },
    });
    (redeemFreeCouponForEmail as ReturnType<typeof vi.fn>).mockResolvedValue({ ok: true, credits: 8 });

    const result = await canjearRegalo("REGALO8", "pepe@test.com");

    expect(result.ok).toBe(true);
    expect(upsertSubscription).not.toHaveBeenCalled();
    expect(getSubscriptionByEmail).not.toHaveBeenCalled();
  });
});

describe("findRegaloByCodigo — el guion es opcional", () => {
  it("busca sin guion, sin espacios y en mayúsculas", async () => {
    const tabla = fakeTable([regaloRecord()]);
    (getAirtableBase as unknown as ReturnType<typeof vi.fn>).mockReturnValue(fakeBase({ Regalosnavidad: tabla }));
    for (const escrito of ["ABCD-1234", "abcd1234", " abcd 1234 "]) {
      tabla.select.mockClear();
      expect(await findRegaloByCodigo(escrito)).not.toBeNull();
      expect(tabla.select.mock.calls[0][0].filterByFormula).toBe(
        'SUBSTITUTE(SUBSTITUTE(UPPER({Codigo}), "-", ""), " ", "") = "ABCD1234"'
      );
    }
  });

  it("un código vacío no busca nada", async () => {
    const tabla = fakeTable([regaloRecord()]);
    (getAirtableBase as unknown as ReturnType<typeof vi.fn>).mockReturnValue(fakeBase({ Regalosnavidad: tabla }));
    expect(await findRegaloByCodigo(" - ")).toBeNull();
    expect(tabla.select).not.toHaveBeenCalled();
  });
});

describe("canjearRegalo — un código de descuento escrito en 'Canjear un regalo'", () => {
  beforeEach(() => vi.clearAllMocks());

  it("explica que es un descuento para planes en vez de 'No encontramos ese código'", async () => {
    (getAirtableBase as unknown as ReturnType<typeof vi.fn>).mockReturnValue(fakeBase({ Regalosnavidad: fakeTable([]) }));
    (validateCoupon as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: true,
      cupon: { tipo: "Descuento", descuentoPorcentaje: 10, codigo: "95XH3PU8" },
    });

    const r = await canjearRegalo("95XH3PU8", "pepe@test.com");

    expect(r.ok).toBe(false);
    expect(r.ok === false && r.descuento).toBe(10);
    expect(r.ok === false && r.error).toContain("Código de descuento");
    expect(redeemFreeCouponForEmail).not.toHaveBeenCalled();
  });
});

describe("canjearRegalo — aviso a gerencia", () => {
  beforeEach(() => vi.clearAllMocks());

  it("avisa a gerencia cuando se activa una tarjeta de regalo", async () => {
    (getAirtableBase as unknown as ReturnType<typeof vi.fn>).mockReturnValue(
      fakeBase({ Regalosnavidad: fakeTable([regaloRecord()]) })
    );
    (getSubscriptionByEmail as ReturnType<typeof vi.fn>).mockResolvedValue(null);

    await canjearRegalo("ABCD-1234", "pepe@test.com");

    expect(sendRegaloActivadoEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        ownerEmail: "gerencia@uniqueappcol.com",
        codigo: "ABCD-1234",
        correoDestino: "pepe@test.com",
        compradoPor: "Ana · ana@test.com",
      })
    );
  });

  it("avisa a gerencia cuando se canjea un cupón de créditos gratis, y no si el canje falla", async () => {
    (getAirtableBase as unknown as ReturnType<typeof vi.fn>).mockReturnValue(
      fakeBase({ Regalosnavidad: fakeTable([]) })
    );
    (validateCoupon as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: true,
      cupon: { codigo: "UBFY-UGU9", tipo: "Créditos gratis", creditos: 16 },
    });
    (redeemFreeCouponForEmail as ReturnType<typeof vi.fn>).mockResolvedValueOnce({ ok: true, credits: 16 });

    await canjearRegalo("UBFY-UGU9", "pepe@test.com");
    expect(sendRegaloActivadoEmail).toHaveBeenCalledWith(
      expect.objectContaining({ codigo: "UBFY-UGU9", creditos: 16, detalle: "Cupón de créditos gratis" })
    );

    vi.mocked(sendRegaloActivadoEmail).mockClear();
    (redeemFreeCouponForEmail as ReturnType<typeof vi.fn>).mockResolvedValueOnce({ ok: false, error: "x" });
    await canjearRegalo("UBFY-UGU9", "pepe@test.com");
    expect(sendRegaloActivadoEmail).not.toHaveBeenCalled();
  });
});
