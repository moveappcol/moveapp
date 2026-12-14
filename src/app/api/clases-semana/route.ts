import { NextResponse } from "next/server";
import { auth, currentUser } from "@clerk/nextjs/server";
import { getGyms, filterGymsByGenero } from "@/lib/gyms";
import { getUserCreditsByEmail } from "@/lib/users";
import { getAllClasesDeTodosLosGimnasios } from "@/lib/classes";
import { getActiveReservationClaseIds } from "@/lib/reservations";
import { claseYaPaso } from "@/lib/dias";

/** Clases de los próximos días para la pestaña "Por día" del inicio. Antes
 * venían dentro del HTML del inicio (~940 KB) aunque casi nadie abre esa
 * pestaña; ahora se piden solo al tocarla. */
const DIAS = 8;

export async function GET() {
  const { gyms: todos } = await getGyms();
  let genero: string | null = null;
  let reservedClaseIds: string[] = [];
  const { userId } = await auth();
  if (userId) {
    const email = (await currentUser())?.primaryEmailAddress?.emailAddress;
    if (email) {
      genero = (await getUserCreditsByEmail(email))?.genero ?? null;
      reservedClaseIds = [...(await getActiveReservationClaseIds(email))];
    }
  }
  const ids = new Set(filterGymsByGenero(todos, genero).map((g) => g.id));
  const hasta = Date.now() + DIAS * 24 * 60 * 60 * 1000;
  const classes = (await getAllClasesDeTodosLosGimnasios()).filter(
    (c) => c.gimnasioId && ids.has(c.gimnasioId) && c.fecha && !claseYaPaso(c.fecha) && new Date(c.fecha).getTime() < hasta
  );
  return NextResponse.json({ classes, reservedClaseIds });
}
