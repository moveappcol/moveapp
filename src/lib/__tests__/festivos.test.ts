import { describe, expect, it } from "vitest";
import { esFestivo, festivosDelAnio, siguienteFestivo } from "../festivos";
import { claseAbiertaEnFecha, moverAlSiguienteFestivo } from "../classes";

describe("festivos de Colombia", () => {
  it("2026 tiene los 18 festivos oficiales", () => {
    expect([...festivosDelAnio(2026)].sort()).toEqual([
      "2026-01-01", "2026-01-12", "2026-03-23", "2026-04-02", "2026-04-03",
      "2026-05-01", "2026-05-18", "2026-06-08", "2026-06-15", "2026-06-29",
      "2026-07-20", "2026-08-07", "2026-08-17", "2026-10-12", "2026-11-02",
      "2026-11-16", "2026-12-08", "2026-12-25",
    ]);
  });

  it("2027 mueve los trasladables al lunes y calcula Semana Santa", () => {
    const f = festivosDelAnio(2027);
    expect(f.size).toBe(18);
    expect(f.has("2027-01-11")).toBe(true); // Reyes (6 ene, miércoles)
    expect(f.has("2027-03-25")).toBe(true); // Jueves Santo (Pascua 28 mar)
    expect(f.has("2027-03-26")).toBe(true); // Viernes Santo
    expect(f.has("2027-05-10")).toBe(true); // Ascensión
  });

  it("esFestivo y siguienteFestivo", () => {
    expect(esFestivo("2026-12-08")).toBe(true);
    expect(esFestivo("2026-12-09")).toBe(false);
    expect(siguienteFestivo("2026-12-08")).toBe("2026-12-25");
    expect(siguienteFestivo("2026-12-25")).toBe("2027-01-01");
  });
});

describe("clases en festivos", () => {
  const festivo = "2026-12-08T13:00:00.000Z"; // 8 dic, 8:00 a.m. Bogotá
  const normal = "2026-12-09T13:00:00.000Z";

  it("horario normal: festivo como cualquier día", () => {
    expect(claseAbiertaEnFecha({ fecha: festivo, soloFestivos: false }, "normal")).toBe(true);
    expect(claseAbiertaEnFecha({ fecha: festivo, soloFestivos: false })).toBe(true);
  });

  it("horario especial: solo las clases de festivo", () => {
    expect(claseAbiertaEnFecha({ fecha: festivo, soloFestivos: false }, "especial")).toBe(false);
    expect(claseAbiertaEnFecha({ fecha: festivo, soloFestivos: true }, "especial")).toBe(true);
    expect(claseAbiertaEnFecha({ fecha: normal, soloFestivos: false }, "especial")).toBe(true);
  });

  it("cerrado: nada ese día", () => {
    expect(claseAbiertaEnFecha({ fecha: festivo, soloFestivos: false }, "cerrado")).toBe(false);
    expect(claseAbiertaEnFecha({ fecha: festivo, soloFestivos: true }, "cerrado")).toBe(false);
  });

  it("una clase de festivo nunca sale un día normal", () => {
    expect(claseAbiertaEnFecha({ fecha: normal, soloFestivos: true }, "especial")).toBe(false);
  });

  it("al renovar, la clase de festivo salta al siguiente festivo a la misma hora", () => {
    expect(moverAlSiguienteFestivo(festivo, "2026-12-09")).toBe("2026-12-25T13:00:00.000Z");
    // 7:00 p.m. Bogotá es el día siguiente en UTC — sigue siendo la misma hora local
    expect(moverAlSiguienteFestivo("2026-12-09T00:00:00.000Z", "2026-12-09")).toBe("2026-12-26T00:00:00.000Z");
  });
});
