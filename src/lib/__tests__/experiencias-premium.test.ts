import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/subscriptions", () => ({ getSubscriptionByEmail: vi.fn() }));
vi.mock("@/lib/users", () => ({ getUserCreditsByEmail: vi.fn(), deductCredits: vi.fn(), addCredits: vi.fn() }));
vi.mock("@/lib/airtable", () => ({ getAirtableBase: vi.fn(), escapeFormulaValue: (s: string) => s }));
vi.mock("@/lib/classes", () => ({ getClaseById: vi.fn(), invalidateClasesCupos: vi.fn() }));
vi.mock("@/lib/gyms", () => ({ getGymBillingInfo: vi.fn() }));
vi.mock("@/lib/pagos", () => ({}));
vi.mock("@/lib/wompi", () => ({}));
vi.mock("@/lib/billing", () => ({}));
vi.mock("@/lib/email", () => ({}));

import { cotizarPremium, plataAPagar } from "@/lib/experiencias-premium";
import { getSubscriptionByEmail } from "@/lib/subscriptions";
import { getUserCreditsByEmail } from "@/lib/users";
import type { Clase } from "@/lib/classes";

const clase = {
  premium: true,
  precioComunidad: 199_900,
  precioPublico: 224_900,
  maxCreditosPremium: 7,
} as Clase;

describe("experiencias Premium", () => {
  beforeEach(() => vi.clearAllMocks());

  it("sin sesión: precio público y sin créditos", async () => {
    const c = await cotizarPremium(clase, null);
    expect(c).toMatchObject({ esComunidad: false, maxCreditos: 0 });
    expect(plataAPagar(c!, 0)).toBe(224_900);
  });

  it("con plan activo: precio comunidad y hasta 7 créditos", async () => {
    vi.mocked(getSubscriptionByEmail).mockResolvedValue({ estado: "Activa" } as never);
    vi.mocked(getUserCreditsByEmail).mockResolvedValue({ credits: 30 } as never);
    const c = await cotizarPremium(clase, "a@b.co");
    expect(c).toMatchObject({ esComunidad: true, maxCreditos: 7 });
    expect(plataAPagar(c!, 7)).toBe(143_900);
  });

  it("no deja usar más créditos de los que tiene", async () => {
    vi.mocked(getSubscriptionByEmail).mockResolvedValue({ estado: "Activa" } as never);
    vi.mocked(getUserCreditsByEmail).mockResolvedValue({ credits: 3 } as never);
    expect((await cotizarPremium(clase, "a@b.co"))?.maxCreditos).toBe(3);
  });

  it("la Prueba UNIQUE paga precio público", async () => {
    vi.mocked(getSubscriptionByEmail).mockResolvedValue({ estado: "Prueba" } as never);
    const c = await cotizarPremium(clase, "a@b.co");
    expect(c).toMatchObject({ esComunidad: false, maxCreditos: 0 });
  });

  it("los créditos nunca pagan más de la mitad", async () => {
    vi.mocked(getSubscriptionByEmail).mockResolvedValue({ estado: "Activa" } as never);
    vi.mocked(getUserCreditsByEmail).mockResolvedValue({ credits: 100 } as never);
    const c = await cotizarPremium({ ...clase, maxCreditosPremium: 40 } as Clase, "a@b.co");
    expect(c?.maxCreditos).toBe(12); // 199.900 / 2 / 8.000
  });
});
