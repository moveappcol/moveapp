import { getAirtableBase, escapeFormulaValue } from "./airtable";
import { getGyms, esGimnasioDeExperiencias } from "./gyms";
import { getClaseByIdBasic, precioEfectivo } from "./classes";
import type { Prueba } from "./pruebas";

/** Cuántos de los créditos de una Prueba UNIQUE le quedan sin usar. El saldo
 * es uno solo (ver users.ts) y puede tener además créditos sueltos, regalos
 * o referidos, así que esto se calcula con las reservas hechas durante la
 * Prueba: las clases regulares gastan primero los créditos de la Prueba (son
 * los que vencen antes) y las Experiencias nunca, porque no se pueden pagar
 * con ellos (ver createReservation). No cuentan las canceladas a tiempo (se
 * devolvieron) ni las del pase gratis del Challenge (no se cobraron).
 *
 * Lo usan la reserva de Experiencias (todo el saldo por encima de esto se
 * puede usar en ellas) y el vencimiento de la Prueba, que resta solo esto y
 * no los créditos que la persona compró aparte. */
export async function creditosQuedanDePrueba(prueba: Prueba): Promise<number> {
  const base = getAirtableBase();
  const [records, { gyms }] = await Promise.all([
    base("Reservas")
      .select({
        filterByFormula: `AND(LOWER({Correo}) = LOWER("${escapeFormulaValue(prueba.correo)}"), IS_AFTER(CREATED_TIME(), DATETIME_PARSE("${escapeFormulaValue(prueba.fechaInicio)}")), IS_BEFORE(CREATED_TIME(), DATETIME_PARSE("${escapeFormulaValue(prueba.fechaFin)}")), NOT({PaseGratis}), {Estado} != "Cancelado on time")`,
        fields: ["Clase", "Gimnasios"],
      })
      .all(),
    getGyms(),
  ]);
  const gimnasiosDeExperiencias = new Set(gyms.filter((g) => esGimnasioDeExperiencias(g.name)).map((g) => g.id));
  const regulares = records.filter((r) => {
    const gimnasioId = (r.get("Gimnasios") as string[] | undefined)?.[0];
    return !gimnasioId || !gimnasiosDeExperiencias.has(gimnasioId);
  });
  const clases = await Promise.all(
    regulares.map((r) => {
      const claseId = (r.get("Clase") as string[] | undefined)?.[0];
      return claseId ? getClaseByIdBasic(claseId) : null;
    })
  );
  const gastado = clases.reduce((total, clase) => total + (clase ? precioEfectivo(clase) : 0), 0);
  return Math.max(0, prueba.creditosOtorgados - gastado);
}
