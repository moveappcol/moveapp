import { describe, it, expect } from "vitest";
import { cierreEnFecha, cierresDeGimnasio, diaDeRegreso, claseEnCierre } from "@/lib/cierres";

describe("cierres de gimnasios por vacaciones", () => {
  const balance = cierresDeGimnasio("recVPaMkTEId9LW8X");
  const lucky = cierresDeGimnasio("recrom0vViErPkLSV");

  it("Balance & Body Lab cierra del 20 de diciembre al 5 de enero, las dos fechas incluidas", () => {
    expect(cierreEnFecha(balance, "2026-12-19")).toBeNull();
    expect(cierreEnFecha(balance, "2026-12-20")).not.toBeNull();
    expect(cierreEnFecha(balance, "2027-01-05")).not.toBeNull();
    expect(cierreEnFecha(balance, "2027-01-06")).toBeNull();
  });

  it("Lucky Girl Pilates cierra del 22 de diciembre al 6 de enero", () => {
    expect(cierreEnFecha(lucky, "2026-12-21")).toBeNull();
    expect(cierreEnFecha(lucky, "2026-12-22")).not.toBeNull();
    expect(cierreEnFecha(lucky, "2027-01-06")).not.toBeNull();
    expect(cierreEnFecha(lucky, "2027-01-07")).toBeNull();
  });

  it("vuelve a abrir el día siguiente al último día cerrado, cruzando de año", () => {
    expect(diaDeRegreso(balance[0])).toBe("2027-01-06");
    expect(diaDeRegreso({ desde: "2026-12-20", hasta: "2026-12-31" })).toBe("2027-01-01");
  });

  it("un gimnasio sin cierres nunca está cerrado", () => {
    expect(cierreEnFecha(cierresDeGimnasio("recOtro"), "2026-12-25")).toBeNull();
  });
});

describe("CXM fin de año 2026", () => {
  const cxm = "recfAOY4fBpgFAzZZ";
  it("el 24 solo hay clases antes de las 11 a. m.", () => {
    expect(claseEnCierre(cxm, "2026-12-24T09:00:00-05:00")).toBe(false);
    expect(claseEnCierre(cxm, "2026-12-24T10:30:00-05:00")).toBe(false);
    expect(claseEnCierre(cxm, "2026-12-24T11:00:00-05:00")).toBe(true);
    expect(claseEnCierre(cxm, "2026-12-24T18:00:00-05:00")).toBe(true);
  });
  it("cierra el 25 y del 31 al 4 de enero", () => {
    expect(claseEnCierre(cxm, "2026-12-25T07:00:00-05:00")).toBe(true);
    expect(claseEnCierre(cxm, "2026-12-26T07:00:00-05:00")).toBe(false);
    expect(claseEnCierre(cxm, "2026-12-30T19:00:00-05:00")).toBe(false);
    expect(claseEnCierre(cxm, "2026-12-31T06:00:00-05:00")).toBe(true);
    expect(claseEnCierre(cxm, "2027-01-04T19:00:00-05:00")).toBe(true);
    expect(claseEnCierre(cxm, "2027-01-05T06:00:00-05:00")).toBe(false);
  });
  it("no afecta a otros gimnasios", () => {
    expect(claseEnCierre("recOtro", "2026-12-24T18:00:00-05:00")).toBe(false);
  });
});

describe("TerraOm horario reducido 28 dic - 3 ene", () => {
  const terra = "recxUEFr7x45si19t";
  it("lun a mié solo 9 a. m. y 6 p. m.", () => {
    expect(claseEnCierre(terra, "2026-12-28T09:00:00-05:00")).toBe(false);
    expect(claseEnCierre(terra, "2026-12-28T18:00:00-05:00")).toBe(false);
    expect(claseEnCierre(terra, "2026-12-28T19:15:00-05:00")).toBe(true);
    expect(claseEnCierre(terra, "2026-12-30T06:30:00-05:00")).toBe(true);
  });
  it("sáb y dom solo 9 a. m.; 31 y 1 cerrado", () => {
    expect(claseEnCierre(terra, "2027-01-02T09:00:00-05:00")).toBe(false);
    expect(claseEnCierre(terra, "2027-01-02T10:30:00-05:00")).toBe(true);
    expect(claseEnCierre(terra, "2027-01-03T09:30:00-05:00")).toBe(true);
    expect(claseEnCierre(terra, "2026-12-31T09:00:00-05:00")).toBe(true);
  });
  it("la semana siguiente vuelve a lo normal", () => {
    expect(claseEnCierre(terra, "2027-01-04T19:15:00-05:00")).toBe(false);
  });
});

describe("Blackbox 24-27 dic", () => {
  const bb = "recx8zqLABKDMZ4oG";
  it("el 24 solo 6, 7 y 8 a. m.", () => {
    expect(claseEnCierre(bb, "2026-12-24T05:00:00-05:00")).toBe(true);
    expect(claseEnCierre(bb, "2026-12-24T06:00:00-05:00")).toBe(false);
    expect(claseEnCierre(bb, "2026-12-24T08:00:00-05:00")).toBe(false);
    expect(claseEnCierre(bb, "2026-12-24T09:00:00-05:00")).toBe(true);
    expect(claseEnCierre(bb, "2026-12-24T17:30:00-05:00")).toBe(true);
  });
  it("25 y 27 cerrado, 26 abre", () => {
    expect(claseEnCierre(bb, "2026-12-25T07:00:00-05:00")).toBe(true);
    expect(claseEnCierre(bb, "2026-12-26T09:00:00-05:00")).toBe(false);
    expect(claseEnCierre(bb, "2026-12-27T09:00:00-05:00")).toBe(true);
  });
});
