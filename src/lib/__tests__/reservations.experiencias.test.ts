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
import { getGymById, getGyms } from "@/lib/gyms";
import { getClaseByIdBasic } from "@/lib/classes";
import { getUserCreditsByEmail } from "@/lib/users";
import { getPruebaActivaByEmail } from "@/lib/pruebas";
import { getSubscriptionByEmail } from "@/lib/subscriptions";
import { createReservation } from "@/lib/reservations";

function fakeAccount() {
  return {
    recordId: "u1",
    credits: 20,
    cedula: "123",
    genero: null,
    pushToken: null,
    trackingConsent: true,
  };
}

function setEmptyReservasBase() {
  (getAirtableBase as unknown as ReturnType<typeof vi.fn>).mockReturnValue(
    fakeBase({ Reservas: fakeTable([]) })
  );
}

const paramsBase = {
  userEmail: "ana@test.com",
  userName: "Ana",
  claseId: "clase1",
  gimnasioId: "gym1",
  claseCredits: 5,
  fechaISO: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString(),
};

describe("createReservation — Experiencias: plan o créditos sueltos, no créditos de la Prueba", () => {
  beforeEach(() => vi.clearAllMocks());

  const gymExperiencias = { id: "gym1", name: "UNIQUE Experiencias", genero: "mixto", bookingCutoffMinutes: 60 };
  const pruebaActiva = { id: "p1", estado: "Activa", creditosOtorgados: 16, fechaInicio: "2026-11-20T00:00:00.000Z" };

  it("bloquea a quien solo tiene los créditos de la Prueba activa", async () => {
    setEmptyReservasBase();
    (getGyms as ReturnType<typeof vi.fn>).mockResolvedValue({ gyms: [gymExperiencias] });
    (getGymById as ReturnType<typeof vi.fn>).mockResolvedValue(gymExperiencias);
    // 20 de saldo, 16 de la Prueba sin usar: solo 4 son de otra fuente y la experiencia vale 5.
    (getUserCreditsByEmail as ReturnType<typeof vi.fn>).mockResolvedValue(fakeAccount());
    (getPruebaActivaByEmail as ReturnType<typeof vi.fn>).mockResolvedValue(pruebaActiva);

    const result = await createReservation(paramsBase);

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe("experiencia_requiere_plan");
  });

  it("NO bloquea a quien tiene la Prueba activa y compró créditos sueltos suficientes", async () => {
    setEmptyReservasBase();
    (getGyms as ReturnType<typeof vi.fn>).mockResolvedValue({ gyms: [gymExperiencias] });
    (getGymById as ReturnType<typeof vi.fn>).mockResolvedValue(gymExperiencias);
    // 16 de la Prueba + 9 sueltos.
    (getUserCreditsByEmail as ReturnType<typeof vi.fn>).mockResolvedValue({ ...fakeAccount(), credits: 25 });
    (getPruebaActivaByEmail as ReturnType<typeof vi.fn>).mockResolvedValue(pruebaActiva);

    const result = await createReservation(paramsBase);

    expect(result.ok).toBe(true);
  });

  it("cuenta como gastados de la Prueba los créditos de las clases regulares ya reservadas", async () => {
    // Usó 12 de la Prueba en una clase regular (queda 4) y compró 9 sueltos: saldo 13, 9 fuera de la Prueba.
    (getAirtableBase as unknown as ReturnType<typeof vi.fn>).mockReturnValue(
      fakeBase({ Reservas: fakeTable([fakeRecord("r1", { Clase: ["claseRegular"], Gimnasios: ["gymRegular"] })]) })
    );
    (getClaseByIdBasic as ReturnType<typeof vi.fn>).mockResolvedValue({ id: "claseRegular", credits: 12 });
    (getGyms as ReturnType<typeof vi.fn>).mockResolvedValue({ gyms: [gymExperiencias] });
    (getGymById as ReturnType<typeof vi.fn>).mockResolvedValue(gymExperiencias);
    (getUserCreditsByEmail as ReturnType<typeof vi.fn>).mockResolvedValue({ ...fakeAccount(), credits: 13 });
    (getPruebaActivaByEmail as ReturnType<typeof vi.fn>).mockResolvedValue(pruebaActiva);

    const result = await createReservation(paramsBase);

    expect(result.ok).toBe(true);
  });

  it("NO bloquea a quien solo tiene créditos sueltos (sin Suscripcion Activa ni Prueba)", async () => {
    setEmptyReservasBase();
    (getGymById as ReturnType<typeof vi.fn>).mockResolvedValue({
      id: "gym1",
      name: "UNIQUE Experiencias",
      genero: "mixto",
      bookingCutoffMinutes: 60,
    });
    (getUserCreditsByEmail as ReturnType<typeof vi.fn>).mockResolvedValue(fakeAccount());
    (getPruebaActivaByEmail as ReturnType<typeof vi.fn>).mockResolvedValue(null);
    (getSubscriptionByEmail as ReturnType<typeof vi.fn>).mockResolvedValue(null);

    const result = await createReservation(paramsBase);

    expect(result.ok).toBe(true);
  });

  it("NO bloquea a un suscriptor real (Suscripcion Activa) en una Experiencia", async () => {
    setEmptyReservasBase();
    (getGymById as ReturnType<typeof vi.fn>).mockResolvedValue({
      id: "gym1",
      name: "UNIQUE Experiencias",
      genero: "mixto",
      bookingCutoffMinutes: 60,
    });
    (getUserCreditsByEmail as ReturnType<typeof vi.fn>).mockResolvedValue(fakeAccount());
    (getPruebaActivaByEmail as ReturnType<typeof vi.fn>).mockResolvedValue(null);
    (getSubscriptionByEmail as ReturnType<typeof vi.fn>).mockResolvedValue({ estado: "Activa", plan: "plan-starter" });

    const result = await createReservation(paramsBase);

    expect(result.ok).toBe(true);
  });

  it("NO bloquea una clase regular (gimnasio que no es de Experiencias), aunque sea solo Prueba", async () => {
    setEmptyReservasBase();
    (getGymById as ReturnType<typeof vi.fn>).mockResolvedValue({
      id: "gym1",
      name: "Lucky Girl Pilates",
      genero: "mixto",
      bookingCutoffMinutes: 60,
    });
    (getUserCreditsByEmail as ReturnType<typeof vi.fn>).mockResolvedValue(fakeAccount());
    (getPruebaActivaByEmail as ReturnType<typeof vi.fn>).mockResolvedValue({ id: "p1", estado: "Activa" });
    (getSubscriptionByEmail as ReturnType<typeof vi.fn>).mockResolvedValue(null);

    const result = await createReservation(paramsBase);

    expect(result.ok).toBe(true);
  });
});
