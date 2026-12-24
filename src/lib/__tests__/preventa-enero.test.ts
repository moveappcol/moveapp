import { describe, it, expect } from "vitest";
import { validarInicioProgramado, hoyBogota } from "@/lib/preventa-enero";

const DIC = new Date("2026-12-24T15:00:00Z");

describe("preventa de enero", () => {
  it("sin fecha, el plan empieza hoy", () => {
    expect(validarInicioProgramado(undefined, DIC)).toEqual({ ok: true });
    expect(validarInicioProgramado("", DIC)).toEqual({ ok: true });
  });

  it("acepta cualquier día de enero 2027", () => {
    expect(validarInicioProgramado("2027-01-01", DIC)).toEqual({ ok: true, inicio: "2027-01-01" });
    expect(validarInicioProgramado("2027-01-31", DIC)).toEqual({ ok: true, inicio: "2027-01-31" });
  });

  it("rechaza fechas fuera de enero o mal escritas", () => {
    expect(validarInicioProgramado("2027-02-01", DIC).ok).toBe(false);
    expect(validarInicioProgramado("2026-12-30", DIC).ok).toBe(false);
    expect(validarInicioProgramado("15 de enero", DIC).ok).toBe(false);
    expect(validarInicioProgramado(20270115, DIC).ok).toBe(false);
  });

  it("se cierra al empezar el 1 de enero en Bogotá", () => {
    expect(validarInicioProgramado("2027-01-15", new Date("2027-01-01T04:59:00Z")).ok).toBe(true);
    expect(validarInicioProgramado("2027-01-15", new Date("2027-01-01T05:00:00Z")).ok).toBe(false);
  });

  it("hoyBogota usa UTC-5", () => {
    expect(hoyBogota(new Date("2027-01-15T04:59:00Z"))).toBe("2027-01-14");
    expect(hoyBogota(new Date("2027-01-15T05:00:00Z"))).toBe("2027-01-15");
  });
});
