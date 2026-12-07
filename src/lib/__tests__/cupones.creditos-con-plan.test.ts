import { beforeEach, describe, expect, it, vi } from "vitest";

const select = vi.fn();
vi.mock("../airtable", () => ({
  getAirtableBase: () => () => ({ select }),
  escapeFormulaValue: (v: string) => v,
}));
vi.mock("../users", () => ({ addCreditsByEmail: vi.fn() }));
const getSubscriptionByEmail = vi.fn();
vi.mock("../subscriptions", () => ({ getSubscriptionByEmail: (c: string) => getSubscriptionByEmail(c) }));

import { cuponParaCompraDePlan } from "../cupones";

function cupon(fields: Record<string, unknown>) {
  const all = { Codigo: "COUNTRY", Activo: ["true"], "Usos actuales ": 2, ...fields };
  select.mockReturnValue({ all: async () => [{ id: "recCOUNTRY", get: (k: string) => (all as Record<string, unknown>)[k] }] });
}

describe("cupón \"Créditos con plan\" (COUNTRY)", () => {
  beforeEach(() => vi.clearAllMocks());

  it("da los créditos extra en el primer plan, sin descuento", async () => {
    cupon({ Tipo: ["Créditos con plan"], Créditos: 5 });
    getSubscriptionByEmail.mockResolvedValue(null);
    const r = await cuponParaCompraDePlan("country", "nueva@correo.com");
    expect(r).toEqual({ ok: true, cupon: { creditosExtra: 5, recordId: "recCOUNTRY", usosActuales: 2 } });
  });

  it("no sirve si la persona ya tuvo un plan", async () => {
    cupon({ Tipo: ["Créditos con plan"], Créditos: 5 });
    getSubscriptionByEmail.mockResolvedValue({ estado: "Cancelada" });
    const r = await cuponParaCompraDePlan("COUNTRY", "vieja@correo.com");
    expect(r).toEqual({ ok: false, error: "Ese código es solo para tu primer plan en UNIQUE." });
  });

  it("un cupón de descuento sigue dando su porcentaje", async () => {
    cupon({ Tipo: ["Descuento"], Descuento: 10 });
    const r = await cuponParaCompraDePlan("BONO", "x@correo.com");
    expect(r.ok && r.cupon.descuento).toBe(0.1);
    expect(r.ok && r.cupon.creditosExtra).toBeUndefined();
  });
});
