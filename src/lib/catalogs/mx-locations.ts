/**
 * Mexican states and main cities/municipalities for location autocomplete.
 * Covers every state capital, every metropolitan area and the main cities of
 * the north (initial market). Stored as "City, State abbr." (e.g. "Monterrey, N.L.").
 * Source: INEGI state abbreviations; city list curated for MedicOS.
 */

export const MX_STATES: Record<string, string> = {
  AGS: "Aguascalientes",
  "B.C.": "Baja California",
  "B.C.S.": "Baja California Sur",
  CAMP: "Campeche",
  CHIS: "Chiapas",
  CHIH: "Chihuahua",
  CDMX: "Ciudad de México",
  COAH: "Coahuila",
  COL: "Colima",
  DGO: "Durango",
  "EDO. MÉX.": "Estado de México",
  GTO: "Guanajuato",
  GRO: "Guerrero",
  HGO: "Hidalgo",
  JAL: "Jalisco",
  MICH: "Michoacán",
  MOR: "Morelos",
  NAY: "Nayarit",
  "N.L.": "Nuevo León",
  OAX: "Oaxaca",
  PUE: "Puebla",
  QRO: "Querétaro",
  "Q. ROO": "Quintana Roo",
  "S.L.P.": "San Luis Potosí",
  SIN: "Sinaloa",
  SON: "Sonora",
  TAB: "Tabasco",
  TAMPS: "Tamaulipas",
  TLAX: "Tlaxcala",
  VER: "Veracruz",
  YUC: "Yucatán",
  ZAC: "Zacatecas",
};

const CITIES_BY_STATE: Record<keyof typeof MX_STATES, string[]> = {
  AGS: ["Aguascalientes", "Jesús María", "Calvillo"],
  "B.C.": ["Tijuana", "Mexicali", "Ensenada", "Tecate", "Playas de Rosarito", "San Quintín"],
  "B.C.S.": ["La Paz", "Los Cabos", "Comondú", "Loreto"],
  CAMP: ["Campeche", "Ciudad del Carmen", "Champotón"],
  CHIS: ["Tuxtla Gutiérrez", "Tapachula", "San Cristóbal de las Casas", "Comitán", "Palenque"],
  CHIH: ["Chihuahua", "Ciudad Juárez", "Delicias", "Cuauhtémoc", "Hidalgo del Parral", "Nuevo Casas Grandes", "Camargo"],
  CDMX: [
    "Álvaro Obregón", "Azcapotzalco", "Benito Juárez", "Coyoacán", "Cuajimalpa", "Cuauhtémoc",
    "Gustavo A. Madero", "Iztacalco", "Iztapalapa", "Magdalena Contreras", "Miguel Hidalgo",
    "Milpa Alta", "Tláhuac", "Tlalpan", "Venustiano Carranza", "Xochimilco",
  ],
  COAH: ["Saltillo", "Torreón", "Monclova", "Piedras Negras", "Ramos Arizpe", "Acuña", "Sabinas", "Matamoros", "Frontera", "San Pedro"],
  COL: ["Colima", "Manzanillo", "Villa de Álvarez", "Tecomán"],
  DGO: ["Durango", "Gómez Palacio", "Lerdo", "Santiago Papasquiaro"],
  "EDO. MÉX.": [
    "Toluca", "Metepec", "Naucalpan", "Tlalnepantla", "Ecatepec", "Nezahualcóyotl", "Atizapán de Zaragoza",
    "Cuautitlán Izcalli", "Huixquilucan", "Texcoco", "Chalco", "Ixtapaluca", "Tecámac", "Coacalco",
  ],
  GTO: ["León", "Guanajuato", "Irapuato", "Celaya", "Salamanca", "San Miguel de Allende", "Silao de la Victoria"],
  GRO: ["Chilpancingo", "Acapulco", "Iguala", "Zihuatanejo", "Taxco"],
  HGO: ["Pachuca", "Tulancingo", "Tula de Allende", "Mineral de la Reforma"],
  JAL: ["Guadalajara", "Zapopan", "Tlaquepaque", "Tonalá", "Tlajomulco de Zúñiga", "Puerto Vallarta", "Lagos de Moreno", "Tepatitlán", "Ciudad Guzmán"],
  MICH: ["Morelia", "Uruapan", "Zamora", "Lázaro Cárdenas", "Pátzcuaro"],
  MOR: ["Cuernavaca", "Jiutepec", "Cuautla", "Temixco"],
  NAY: ["Tepic", "Bahía de Banderas", "Santiago Ixcuintla"],
  "N.L.": [
    "Monterrey", "San Pedro Garza García", "San Nicolás de los Garza", "Guadalupe", "Apodaca",
    "Santa Catarina", "General Escobedo", "García", "Juárez", "Santiago", "Cadereyta Jiménez",
    "Linares", "Montemorelos", "Sabinas Hidalgo", "Pesquería", "Salinas Victoria",
  ],
  OAX: ["Oaxaca de Juárez", "Juchitán", "Salina Cruz", "Tuxtepec", "Puerto Escondido", "Huatulco"],
  PUE: ["Puebla", "San Andrés Cholula", "San Pedro Cholula", "Tehuacán", "Atlixco", "Teziutlán"],
  QRO: ["Querétaro", "Corregidora", "El Marqués", "San Juan del Río"],
  "Q. ROO": ["Chetumal", "Cancún", "Playa del Carmen", "Cozumel", "Tulum"],
  "S.L.P.": ["San Luis Potosí", "Soledad de Graciano Sánchez", "Ciudad Valles", "Matehuala", "Rioverde"],
  SIN: ["Culiacán", "Mazatlán", "Los Mochis", "Guasave", "Guamúchil"],
  SON: ["Hermosillo", "Ciudad Obregón", "Nogales", "San Luis Río Colorado", "Navojoa", "Guaymas", "Caborca", "Agua Prieta", "Puerto Peñasco"],
  TAB: ["Villahermosa", "Cárdenas", "Comalcalco", "Paraíso"],
  TAMPS: ["Ciudad Victoria", "Reynosa", "Matamoros", "Nuevo Laredo", "Tampico", "Ciudad Madero", "Altamira", "Río Bravo", "Ciudad Mante"],
  TLAX: ["Tlaxcala", "Apizaco", "Huamantla"],
  VER: ["Xalapa", "Veracruz", "Boca del Río", "Coatzacoalcos", "Córdoba", "Orizaba", "Poza Rica", "Minatitlán", "Tuxpan"],
  YUC: ["Mérida", "Valladolid", "Progreso", "Tizimín"],
  ZAC: ["Zacatecas", "Guadalupe", "Fresnillo", "Jerez"],
};

/** "Monterrey, N.L." style labels, sorted alphabetically. */
export const MX_CITY_OPTIONS: { value: string; label: string; hint: string }[] = Object.entries(CITIES_BY_STATE)
  .flatMap(([abbr, cities]) =>
    [...new Set(cities)].map((city) => ({ value: `${city}, ${abbr}`, label: `${city}, ${abbr}`, hint: MX_STATES[abbr]! })),
  )
  .sort((a, b) => a.label.localeCompare(b.label, "es"));

export function isKnownCity(value: string) {
  return MX_CITY_OPTIONS.some((option) => option.value === value);
}
