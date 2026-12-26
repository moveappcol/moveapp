import { describe, it, expect, vi, beforeEach } from "vitest";
import { fakeTable, fakeBase, fakeRecord } from "./airtable-mock";

vi.mock("@/lib/airtable", () => ({
  getAirtableBase: vi.fn(),
  escapeFormulaValue: (v: string) => v,
}));
vi.mock("@/lib/gyms", () => ({
  getGymById: vi.fn(),
  getGymBillingInfo: vi.fn(),
  getGyms: vi.fn(),
  canAccessGymByGenero: () => true,
  esGimnasioDeExperiencias: (nombre: string) => nombre.toLowerCase().includes("experiencia"),
  DEFAULT_BOOKING_CUTOFF_MINUTES: 60,
  reservationsAreOpen: () => true,
  reservationsOpenLabel: () => "",
}));
vi.mock("@/lib/users", () => ({
  getUserCreditsByEmail: vi.fn(),
  deductCredits: vi.fn().mockResolvedValue(15),
  addCredits: vi.fn(),
}));
vi.mock("@/lib/pruebas", () => ({ getPruebaActivaByEmail: vi.fn() }));
vi.mock("@/lib/subscriptions", () => ({ getSubscriptionByEmail: vi.fn() }));
vi.mock("@/lib/classes", () => ({
  getClaseById: vi.fn().mockResolvedValue(null),
  getClaseByIdBasic: vi.fn(),
  precioEfectivo: (clase: { credits: number }) => clase.credits,
  invalidateClasesCupos: vi.fn(),
  getAllClasesDeTodosLosGimnasios: vi.fn(),
}));
vi.mock("@/lib/email", () => ({
  sendLowRatingAlertEmail: vi.fn(),
  sendNewReservationEmail: vi.fn().mockResolvedValue(undefined),
  sendWaitlistPromotedEmail: vi.fn(),
  sendCancelacionConAvisoEmail: vi.fn(),
  sendCancelacionTardiaEmail: vi.fn(),
}));
vi.mock("@/lib/waitlist", () => ({
  getWaitingInOrder: vi.fn().mockResolvedValue([]),
  markWaitlistPromoted: vi.fn(),
  markWaitlistDenied: vi.fn(),
  getAllWaitingEntries: vi.fn(),
}));
vi.mock("@/lib/push", () => ({ sendPushNotification: vi.fn() }));
vi.mock("@/lib/notificaciones", () => ({ crearNotificacion: vi.fn().mockResolvedValue(undefined) }));

import { getAirtableBase } from "@/lib/airtable";
import { getGymBillingInfo } from "@/lib/gyms";
import { getClaseById } from "@/lib/classes";
import { getUserCreditsByEmail, addCredits } from "@/lib/users";
import { cancelReservation, horasParaCancelar } from "@/lib/reservations";
import { sendCancelacionConAvisoEmail, sendCancelacionTardiaEmail } from "@/lib/email";

function hoursFromNow(h: number): string {
  return new Date(Date.now() + h * 60 * 60 * 1000).toISOString();
}

function setup(gymName: string, fechaISO: string) {
  const reservas = fakeTable([]);
  reservas.find = vi.fn().mockResolvedValue(
    fakeRecord("r1", { Fecha: fechaISO, Estado: "Reservado", Clase: ["c1"], Gimnasios: ["g1"], Usuario: "Ana" })
  );
  (getAirtableBase as unknown as ReturnType<typeof vi.fn>).mockReturnValue(fakeBase({ Reservas: reservas }));
  (getClaseById as ReturnType<typeof vi.fn>).mockResolvedValue({ id: "c1", name: "Las Moyas", credits: 8 });
  (getUserCreditsByEmail as ReturnType<typeof vi.fn>).mockResolvedValue({ recordId: "u1", credits: 10 });
  (getGymBillingInfo as ReturnType<typeof vi.fn>).mockResolvedValue({ name: gymName, email: null });
  (sendCancelacionConAvisoEmail as ReturnType<typeof vi.fn>).mockResolvedValue(undefined);
  (sendCancelacionTardiaEmail as ReturnType<typeof vi.fn>).mockResolvedValue(undefined);
  return reservas;
}

describe("cancelar: experiencias hasta 3 días antes, clases hasta 24h antes", () => {
  beforeEach(() => vi.clearAllMocks());

  it("plazos: 72h en Experiencias, 24h en cualquier otro gimnasio", () => {
    expect(horasParaCancelar("Experiencias UNIQUE")).toBe(72);
    expect(horasParaCancelar("RING SEDE CALLE 91")).toBe(24);
    expect(horasParaCancelar(null)).toBe(24);
  });

  it("experiencia cancelada 4 días antes: devuelve los créditos", async () => {
    const reservas = setup("Experiencias UNIQUE", hoursFromNow(96));
    const r = await cancelReservation({ reservationId: "r1", userEmail: "ana@test.com" });
    expect(r).toMatchObject({ ok: true });
    expect(addCredits).toHaveBeenCalledWith("u1", 8);
    expect(reservas.update.mock.calls[0][0][0].fields.Estado).toBe("Cancelado on time");
  });

  it("experiencia cancelada 2 días antes: NO devuelve los créditos", async () => {
    const reservas = setup("Experiencias UNIQUE", hoursFromNow(48));
    await cancelReservation({ reservationId: "r1", userEmail: "ana@test.com" });
    expect(addCredits).not.toHaveBeenCalled();
    expect(reservas.update.mock.calls[0][0][0].fields.Estado).toBe("Cancelado");
  });

  it("clase normal cancelada 2 días antes: sí devuelve (su plazo es 24h)", async () => {
    setup("RING SEDE CALLE 91", hoursFromNow(48));
    await cancelReservation({ reservationId: "r1", userEmail: "ana@test.com" });
    expect(addCredits).toHaveBeenCalledWith("u1", 8);
  });
});
