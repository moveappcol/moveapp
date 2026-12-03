import { describe, it, expect, vi, beforeEach } from "vitest";
import { fakeBase, fakeTable, type FakeTable } from "./airtable-mock";

vi.mock("@/lib/airtable", () => ({ getAirtableBase: vi.fn(), escapeFormulaValue: (v: string) => v }));

import { getAirtableBase } from "@/lib/airtable";
import {
  agregarOcurrenciaALiquidacion,
  buildOcurrenciaCounts,
  claseKeyForLiquidacion,
  type LiquidacionRecord,
} from "@/lib/liquidaciones";

const FECHA = "2026-12-04T14:00:00.000Z";
const KEY = claseKeyForLiquidacion("Entrenamiento Forza", FECHA);
const CEROS = JSON.stringify({ reservasConfirmadas: 0, creditosTotales: 0, reservasTipoA: 0, reservasTipoB: 0, totalTipoA: 0, totalTipoB: 0, totalAPagar: 0 });
const OTRA = `[[Otra (6:00 a. m.)@2026-12-04T11:00:00.000Z]]\n${CEROS}\nOtra`;

function fila(detalle: string): LiquidacionRecord {
  return {
    id: "recLiq", gimnasio: "Taller Forza", fechaDePago: "2026-12-13", detalle,
    reservasConfirmadas: 0, creditosTotales: 0, reservasTipoA: 0, reservasTipoB: 0,
    totalTipoA: 0, totalTipoB: 0, totalAPagar: 0,
  };
}

let tabla: FakeTable;
beforeEach(() => {
  tabla = fakeTable();
  vi.mocked(getAirtableBase).mockReturnValue(fakeBase({ Liquidacion: tabla }) as never);
});

const agregar = (reservas: { estado: string; userName: string }[], existentes: LiquidacionRecord[]) =>
  agregarOcurrenciaALiquidacion({
    gimnasio: "Taller Forza",
    claseKey: KEY,
    claseFechaISO: FECHA,
    fechaDePago: "2026-12-13",
    counts: buildOcurrenciaCounts(reservas, 4, "A", 38000),
    liquidacionesExistentes: existentes,
  });

describe("agregarOcurrenciaALiquidacion — no llenar el Detalle de clases vacías", () => {
  it("una clase sin reservas no crea fila ni escribe nada", async () => {
    const r = await agregar([], []);
    expect(r.yaIncluida).toBe(true);
    expect(tabla.create).not.toHaveBeenCalled();
    expect(tabla.update).not.toHaveBeenCalled();
  });

  it("una clase sin reservas no se suma a la fila existente del gimnasio", async () => {
    const existentes = [fila(OTRA)];
    const r = await agregar([], existentes);
    expect(r.yaIncluida).toBe(true);
    expect(tabla.find).not.toHaveBeenCalled();
    expect(tabla.update).not.toHaveBeenCalled();
  });

  it("si alguien reserva después, la siguiente corrida sí la suma", async () => {
    const existentes = [fila(OTRA)];
    const r = await agregar([{ estado: "Reservado", userName: "Ana" }], existentes);
    expect(r.yaIncluida).toBe(false);
    expect(tabla.update).toHaveBeenCalledTimes(1);
    const campos = tabla.update.mock.calls[0][0][0].fields;
    expect(campos["Reservas confirmadas"]).toBe(1);
    expect(campos["Total a pagar "]).toBe(Math.round(38000 * 0.4));
  });
});

describe("agregarOcurrenciaALiquidacion — no reescribir lo que no cambió", () => {
  it("una ocurrencia ya guardada igual no vuelve a leer ni escribir Airtable", async () => {
    const existentes: LiquidacionRecord[] = [];
    await agregar([{ estado: "Reservado", userName: "Ana" }], existentes); // crea la fila
    tabla.create.mockClear();

    const r = await agregar([{ estado: "Reservado", userName: "Ana" }], existentes);
    expect(r.yaIncluida).toBe(true);
    expect(tabla.find).not.toHaveBeenCalled();
    expect(tabla.update).not.toHaveBeenCalled();
    expect(tabla.create).not.toHaveBeenCalled();
  });

  it("si cambió (una cancelación), sí la actualiza aunque quede en 0", async () => {
    const existentes: LiquidacionRecord[] = [];
    await agregar([{ estado: "Reservado", userName: "Ana" }], existentes);
    tabla.find.mockImplementation(async () => ({ id: existentes[0].id, get: (f: string) => (f === "Detalle" ? existentes[0].detalle : f === "Gimnasio" ? "Taller Forza" : f === "Fecha de pago" ? "2026-12-13" : 0) }));

    await agregar([{ estado: "Cancelado on time", userName: "Ana" }], existentes);
    expect(tabla.update).toHaveBeenCalledTimes(1);
    expect(tabla.update.mock.calls[0][0][0].fields["Reservas confirmadas"]).toBe(0);
  });
});
