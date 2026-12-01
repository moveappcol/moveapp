import { describe, it, expect, vi, beforeEach } from "vitest";
import { fakeRecord, fakeTable, fakeBase } from "./airtable-mock";

vi.mock("@/lib/airtable", () => ({
  getAirtableBase: vi.fn(),
  escapeFormulaValue: (v: string) => v,
}));
vi.mock("@/lib/users", () => ({
  getUserCreditsByEmail: vi.fn(),
  setCreditsByEmail: vi.fn(),
  deductCreditsByEmail: vi.fn(),
}));
vi.mock("@/lib/classes", () => ({
  getClaseByIdBasic: vi.fn(),
  precioEfectivo: (clase: { credits: number }) => clase.credits,
}));
vi.mock("@/lib/subscriptions", () => ({
  getPlanesTerminadosSinVencer: vi.fn(),
  marcarCreditosVencidos: vi.fn(),
}));

import { getAirtableBase } from "@/lib/airtable";
import { getUserCreditsByEmail, setCreditsByEmail, deductCreditsByEmail } from "@/lib/users";
import { getClaseByIdBasic } from "@/lib/classes";
import { getPlanesTerminadosSinVencer, marcarCreditosVencidos } from "@/lib/subscriptions";
import {
  acreditarRenovacion,
  creditosQueSeConservan,
  inicioDelCiclo,
  vencerCreditosDePlanesTerminados,
} from "@/lib/renovacion-creditos";

function setBase(pagos: ReturnType<typeof fakeRecord>[], referidos: ReturnType<typeof fakeRecord>[] = []) {
  (getAirtableBase as unknown as ReturnType<typeof vi.fn>).mockReturnValue(
    fakeBase({ Pagos: fakeTable(pagos), Referidos: fakeTable(referidos) })
  );
}

describe("renovación de plan — los créditos del plan no se acumulan", () => {
  beforeEach(() => vi.clearAllMocks());

  it("reinicia el saldo a los créditos del plan cuando no compró nada aparte", async () => {
    setBase([]);
    (getUserCreditsByEmail as ReturnType<typeof vi.fn>).mockResolvedValue({ credits: 49 });

    await acreditarRenovacion({ correo: "ana@test.com", creditosPlan: 32, proximoCobro: "2026-12-27" });

    expect(setCreditsByEmail).toHaveBeenCalledWith("ana@test.com", 32);
  });

  it("conserva los adicionales o sueltos comprados en el ciclo que no alcanzó a usar", async () => {
    setBase([fakeRecord("p1", { Creditos: 5 }), fakeRecord("p2", { Creditos: 3 })]);
    (getUserCreditsByEmail as ReturnType<typeof vi.fn>).mockResolvedValue({ credits: 20 });

    await acreditarRenovacion({ correo: "ana@test.com", creditosPlan: 32, proximoCobro: "2026-12-27" });

    expect(setCreditsByEmail).toHaveBeenCalledWith("ana@test.com", 40);
  });

  it("nunca conserva más de lo que hay en el saldo (se gastan primero los del plan)", async () => {
    setBase([fakeRecord("p1", { Creditos: 10 })]);

    expect(await creditosQueSeConservan("ana@test.com", 4, "2026-11-27")).toBe(4);
  });

  it("conserva los créditos de referido sin reclamar, como referente o como referido", async () => {
    setBase(
      [],
      [
        fakeRecord("r1", { ReferenteCorreo: "ana@test.com", CreditosOtorgados: 5 }),
        fakeRecord("r2", { ReferenteCorreo: "influencer@test.com", CreditosOtorgados: 5, CreditosOtorgadosReferido: 5 }),
      ]
    );

    expect(await creditosQueSeConservan("ana@test.com", 30, "2026-11-27")).toBe(10);
  });

  it("el ciclo empieza un mes antes del cobro", () => {
    expect(inicioDelCiclo("2026-12-27").slice(0, 10)).toBe("2026-11-27");
  });
});

describe("plan que termina sin renovarse — vencen los créditos del plan que sobraron", () => {
  beforeEach(() => vi.clearAllMocks());

  const terminado = {
    id: "sub1",
    correo: "nury@test.com",
    plan: "plan-starter",
    estado: "Pago fallido",
    proximoCobro: "2026-11-28",
    creditosVencidos: false,
  };

  function setReservas(reservas: ReturnType<typeof fakeRecord>[]) {
    (getAirtableBase as unknown as ReturnType<typeof vi.fn>).mockReturnValue(
      fakeBase({ Reservas: fakeTable(reservas) })
    );
  }

  it("quita lo que no usó de los 32 del Starter", async () => {
    setReservas([fakeRecord("r1", { Clase: ["c1"] })]);
    (getClaseByIdBasic as ReturnType<typeof vi.fn>).mockResolvedValue({ credits: 8 });
    (getPlanesTerminadosSinVencer as ReturnType<typeof vi.fn>).mockResolvedValue([terminado]);

    const { procesados } = await vencerCreditosDePlanesTerminados();

    expect(procesados).toBe(1);
    expect(marcarCreditosVencidos).toHaveBeenCalledWith("sub1");
    expect(deductCreditsByEmail).toHaveBeenCalledWith("nury@test.com", 24);
  });

  it("no quita nada si usó todo el plan", async () => {
    setReservas([fakeRecord("r1", { Clase: ["c1"] }), fakeRecord("r2", { Clase: ["c2"] })]);
    (getClaseByIdBasic as ReturnType<typeof vi.fn>).mockResolvedValue({ credits: 16 });
    (getPlanesTerminadosSinVencer as ReturnType<typeof vi.fn>).mockResolvedValue([terminado]);

    await vencerCreditosDePlanesTerminados();

    expect(marcarCreditosVencidos).toHaveBeenCalledWith("sub1");
    expect(deductCreditsByEmail).not.toHaveBeenCalled();
  });

  it("si no puede marcar la suscripción, no quita créditos (así nunca los quita dos veces)", async () => {
    setReservas([]);
    (getPlanesTerminadosSinVencer as ReturnType<typeof vi.fn>).mockResolvedValue([terminado]);
    (marcarCreditosVencidos as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error("Unknown field name"));

    const { procesados, fallos } = await vencerCreditosDePlanesTerminados();

    expect(procesados).toBe(0);
    expect(fallos).toHaveLength(1);
    expect(deductCreditsByEmail).not.toHaveBeenCalled();
  });
});
