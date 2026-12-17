/**
 * Juego de casos compartido de datos de la persona (nombres, celulares y correos). Lo usan las pruebas
 * de la reserva pública (`book_appointment`), del alta manual (`create_patient`, `person_input_error`)
 * y del dominio, para que las reglas de SQL y de TypeScript no se separen. Solo datos ficticios.
 */

/** [entrada, guardado tras normalizar]. */
export const nombresValidos: [string, string][] = [
  ["María José", "María José"],
  ["O'Connor", "O'Connor"],
  ["O’Connor", "O’Connor"],
  ["De la Garza-Ruiz", "De la Garza-Ruiz"],
  ["Ma. Guadalupe", "Ma. Guadalupe"],
  ["Núñez", "Núñez"],
  ["  Ana   Sofía ", "Ana Sofía"],
  ["José", "José"], // e + acento combinado se guarda como una sola letra (NFC)
  ["x".repeat(80), "x".repeat(80)],
  ["Ab", "Ab"],
];

export const nombresInvalidos = ["Ana2", "<b>Ana", "ana@x", "a/b", "Ana\nLópez", "A", "x".repeat(81), "   ", "", "-Ana", ".Ana", "'Ana", "李雷", "Ana😀", "Ana\tLópez", "Ana_López", "Ana×"];

/** Celulares en formato E.164, como llegan a SQL. */
export const celularesValidos = ["+528112345678", "+526641234567", "+521234567890"];
export const celularesInvalidos = ["+520123456789", "+521111111111", "+52812345678", "+5281123456789", "8112345678", "+51811234567", "", "+52 8112345678", "+52811234567a"];

export const correosValidos = ["ana@example.com", "a.b+c_d%e-f@mail.example.mx", `${"a".repeat(64)}@example.com`, ""];
export const correosInvalidos = [
  `${"a".repeat(65)}@example.com`,
  "ana@example",
  "ana @example.com",
  "ana@@example.com",
  "@example.com",
  "ana@example..com",
  `${"a".repeat(64)}@${"b".repeat(60)}.${"b".repeat(60)}.${"b".repeat(60)}.${"b".repeat(60)}.com`, // más de 254
  "ana@exa mple.com",
  "ana@exámple.com",
];
