import { beforeEach, describe, expect, it, vi } from "vitest";

const tablas: Record<string, { length: number }[] | Error> = {};
vi.mock("../airtable", () => ({
  getAirtableBase: () => (tabla: string) => ({
    select: () => ({
      all: async () => {
        const r = tablas[tabla];
        if (r instanceof Error) throw r;
        return r ?? [];
      },
    }),
  }),
  escapeFormulaValue: (v: string) => v,
}));

import { motivoParaNoCobrar } from "../antifraude";

describe("antifraude", () => {
  beforeEach(() => {
    for (const k of Object.keys(tablas)) delete tablas[k];
  });

  it("deja pagar a una cuenta normal", async () => {
    tablas.Pagos = [{ length: 0 }];
    expect(await motivoParaNoCobrar("ok@correo.com")).toBeNull();
  });

  it("frena tras 3 rechazos en la última hora", async () => {
    tablas.Pagos = [{ length: 0 }, { length: 0 }, { length: 0 }];
    expect(await motivoParaNoCobrar("tester@correo.com")).toMatch(/espera una hora/);
  });

  it("una cuenta bloqueada no puede pagar", async () => {
    tablas.usuarios = [{ length: 0 }];
    expect(await motivoParaNoCobrar("raro@correo.com")).toMatch(/en revisión/);
  });

  it("si Airtable falla, no tumba la venta", async () => {
    tablas.usuarios = new Error("Unknown field names: bloqueado");
    tablas.Pagos = new Error("timeout");
    expect(await motivoParaNoCobrar("ok@correo.com")).toBeNull();
  });
});
