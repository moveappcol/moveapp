import { NextResponse } from "next/server";
import { getDatosPlanes } from "@/lib/planes-datos";

/** Datos para que la pestaña Planes de la app explique los créditos con
 * los números reales de los gimnasios (igual que /planes en la web). */
export async function GET() {
  const { minRed, maxRed, tipico, porGimnasio } = await getDatosPlanes();
  return NextResponse.json({
    minRed,
    maxRed,
    tipico,
    porGimnasio: porGimnasio.map(({ gym, min, max }) => ({
      id: gym.id,
      name: gym.name.trim(),
      activities: gym.activities.map((a) => a.trim()),
      photoUrl: gym.photoUrl ?? null,
      min,
      max,
    })),
  });
}
