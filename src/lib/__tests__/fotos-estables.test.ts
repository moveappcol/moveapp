import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/gyms", () => ({ getGymById: vi.fn() }));

import { getGymById } from "@/lib/gyms";
import { gymConFotosEstables } from "@/lib/fotos-estables";
import { GET } from "@/app/api/fotos/gimnasio/[gymId]/[fotoId]/[tamano]/route";

const gym = {
  id: "recGym",
  name: "Lucky Girl",
  photoUrl: "https://airtable/vence/principal-large",
  photoDetailUrls: ["https://airtable/vence/d1-large"],
  photoDetailFullUrls: ["https://airtable/vence/d1-full"],
  fotos: {
    principal: { id: "attP", large: "https://airtable/vence/principal-large", full: "https://airtable/vence/principal-full" },
    detalle: [{ id: "attD1", large: "https://airtable/vence/d1-large", full: "https://airtable/vence/d1-full" }],
  },
};

const params = (gymId: string, fotoId: string, tamano: string) => ({ params: Promise.resolve({ gymId, fotoId, tamano }) });

describe("fotos de gimnasios con dirección fija", () => {
  beforeEach(() => vi.clearAllMocks());

  it("la app recibe direcciones fijas del servidor, sin el campo interno de fotos", () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const r = gymConFotosEstables(gym as any);
    expect(r.photoUrl).toMatch(/\/api\/fotos\/gimnasio\/recGym\/attP\/large$/);
    expect(r.photoDetailUrls[0]).toMatch(/\/api\/fotos\/gimnasio\/recGym\/attD1\/large$/);
    expect(r.photoDetailFullUrls[0]).toMatch(/\/api\/fotos\/gimnasio\/recGym\/attD1\/full$/);
    expect("fotos" in r).toBe(false);
  });

  it("devuelve la imagen vigente de Airtable con caché larga, y la segunda vez no vuelve a Airtable", async () => {
    (getGymById as ReturnType<typeof vi.fn>).mockResolvedValue(gym);
    const fetchMock = vi.fn().mockResolvedValue(new Response(new Uint8Array([1, 2, 3]), { headers: { "content-type": "image/jpeg" } }));
    vi.stubGlobal("fetch", fetchMock);

    const r1 = await GET(new Request("http://x"), params("recGym", "attD1", "large"));
    expect(r1.status).toBe(200);
    expect(r1.headers.get("cache-control")).toContain("immutable");
    expect(r1.headers.get("content-type")).toBe("image/jpeg");
    expect(fetchMock).toHaveBeenCalledWith("https://airtable/vence/d1-large");

    const r2 = await GET(new Request("http://x"), params("recGym", "attD1", "large"));
    expect(r2.status).toBe(200);
    expect(new Uint8Array(await r2.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("da 404 si la foto ya no es de ese gimnasio o el tamaño no existe", async () => {
    (getGymById as ReturnType<typeof vi.fn>).mockResolvedValue(gym);
    expect((await GET(new Request("http://x"), params("recGym", "attOtra", "large"))).status).toBe(404);
    expect((await GET(new Request("http://x"), params("recGym", "attP", "enorme"))).status).toBe(404);
  });
});
