/** Dirección legible de un gimnasio a partir de su nombre ("LUCKY GIRL
 * PILATES" → "lucky-girl-pilates", "BALANCE & BODY LAB " →
 * "balance-y-body-lab"). Sirve para Google y para compartir links; la
 * página acepta tanto esto como el id de Airtable (rec…), así que los
 * links viejos siguen funcionando. Si cambia el nombre en Airtable, cambia
 * la dirección. */
export function gymSlug(nombre: string): string {
  return nombre
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/&/g, " y ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function gymPath(gym: { id: string; name: string }): string {
  return `/gimnasios/${gymSlug(gym.name) || gym.id}`;
}
