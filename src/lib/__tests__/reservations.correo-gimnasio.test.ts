import { describe, it, expect, vi, beforeEach } from "vitest";
import { fakeTable, fakeBase } from "./airtable-mock";

vi.mock("@/lib/airtable", () => ({
  getAirtableBase: vi.fn(),
  escapeFormulaValue: (v: string) => v,
}));
vi.mock("@/lib/gyms", () => ({
  getGymById: vi.fn().mockResolvedValue({ id: "gym1", name: "Lucky Girl Pilates", genero: "mixto", bookingCutoffMinutes: 60 }),
  getGymBillingInfo: vi.fn(),
  getGyms: vi.fn(),
  canAccessGymByGenero: () => true,
  esGimnasioDeExperiencias: () => false,
  DEFAULT_BOOKING_CUTOFF_MINUTES: 60,
  reservationsAreOpen: () => true,
  reservationsOpenLabel: () => "",
}));
vi.mock("@/lib/users", () => ({
  getUserCreditsByEmail: vi.fn().mockResolvedValue({ recordId: "u1", credits: 20, cedula: "123", genero: null }),
  deductCredits: vi.fn().mockResolvedValue(12),
  addCredits: vi.fn(),
}));
vi.mock("@/lib/pruebas", () => ({ getPruebaActivaByEmail: vi.fn().mockResolvedValue(null) }));
vi.mock("@/lib/classes", () => ({
  getClaseById: vi.fn().mockResolvedValue({ id: "clase1", name: "Reformer", credits: 8 }),
  precioEfectivo: vi.fn(),
  invalidateClasesCupos: vi.fn(),
  getAllClasesDeTodosLosGimnasios: vi.fn(),
}));
vi.mock("@/lib/email", () => ({
  sendLowRatingAlertEmail: vi.fn(),
  sendNewReservationEmail: vi.fn().mockResolvedValue(undefined),
  sendNuevaReservaGimnasioEmail: vi.fn().mockResolvedValue(undefined),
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
import { sendNuevaReservaGimnasioEmail } from "@/lib/email";
import { createReservation } from "@/lib/reservations";

const params = {
  userEmail: "ana@test.com",
  userName: "Ana",
  claseId: "clase1",
  gimnasioId: "gym1",
  claseCredits: 8,
  fechaISO: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString(),
  molestias: "Rodilla derecha",
};

describe("createReservation — correo al gimnasio por cada reserva", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (getAirtableBase as unknown as ReturnType<typeof vi.fn>).mockReturnValue(fakeBase({ Reservas: fakeTable([]) }));
  });

  it("le manda el correo al gimnasio que tiene la casilla marcada", async () => {
    (getGymBillingInfo as ReturnType<typeof vi.fn>).mockResolvedValue({
      name: "Lucky Girl Pilates",
      email: "lgirlpilates@hotmail.com",
      correoPorCadaReserva: true,
    });

    const result = await createReservation(params);

    expect(result.ok).toBe(true);
    expect(sendNuevaReservaGimnasioEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        gymEmail: "lgirlpilates@hotmail.com",
        userName: "Ana",
        clase: "Reformer",
        molestias: "Rodilla derecha",
      })
    );
  });

  it("no le manda nada a un gimnasio sin la casilla", async () => {
    (getGymBillingInfo as ReturnType<typeof vi.fn>).mockResolvedValue({
      name: "Otro gimnasio",
      email: "otro@test.com",
      correoPorCadaReserva: false,
    });

    await createReservation(params);

    expect(sendNuevaReservaGimnasioEmail).not.toHaveBeenCalled();
  });
});
