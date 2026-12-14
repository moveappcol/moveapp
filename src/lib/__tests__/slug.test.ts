import { describe, it, expect } from "vitest";
import { gymSlug, gymPath } from "@/lib/slug";

describe("dirección legible de cada gimnasio", () => {
  it("quita mayúsculas, tildes, espacios de más y símbolos", () => {
    expect(gymSlug("LUCKY GIRL PILATES")).toBe("lucky-girl-pilates");
    expect(gymSlug("BALANCE & BODY LAB ")).toBe("balance-y-body-lab");
    expect(gymSlug("CXM: cross40 x Momba")).toBe("cxm-cross40-x-momba");
    expect(gymSlug("RING  SEDE CALLE 91 ")).toBe("ring-sede-calle-91");
    expect(gymSlug("Árbol Ñandú")).toBe("arbol-nandu");
  });

  it("si el nombre no deja nada, usa el id", () => {
    expect(gymPath({ id: "recABC", name: "!!!" })).toBe("/gimnasios/recABC");
  });
});
