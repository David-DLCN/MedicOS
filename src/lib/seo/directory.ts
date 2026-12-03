/** Directory filter links, shared by the landing, the directory, the footer and the sitemap. */
export function directoryPath(filters: { specialty?: string; city?: string }) {
  const params = new URLSearchParams();
  if (filters.specialty) params.set("especialidad", filters.specialty);
  if (filters.city) params.set("ciudad", filters.city);
  const query = params.toString();
  return query ? `/medicos?${query}` : "/medicos";
}

/** "Cardiología en Monterrey, N.L.", "Médicos en Chihuahua, CHIH", "Pediatría". */
export function directoryTitle(filters: { specialty?: string; city?: string }) {
  if (filters.specialty && filters.city) return `${filters.specialty} en ${filters.city}`;
  if (filters.specialty) return filters.specialty;
  if (filters.city) return `Médicos en ${filters.city}`;
  return "Buscar médico";
}
