// T-037 · R2. Escaneo estático de las migraciones (sin Postgres).
// Supabase no permite "set medicos.*" en la cabecera de una función; el origen de la bitácora se
// fija con set_config(..., true) y cada salida de la función debe restaurar el valor anterior.
// No es un parser de SQL: cubre la forma en que se escriben las funciones de este repositorio.
// El comportamiento real lo prueban las pruebas de tests/db.
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

// MEDICOS_MIGRATIONS_DIR permite probar la prueba contra una copia alterada (mutación).
const MIGRATIONS_DIR =
  process.env.MEDICOS_MIGRATIONS_DIR ?? resolve(__dirname, "../../supabase/migrations");

type SqlFunction = { where: string; name: string; header: string; body: string };

const HEADER_SET = /\bset\s+"?medicos"?\s*\./i;
const SETS_ORIGIN = /set_config\s*\(\s*'medicos\.access_origin'\s*,\s*'[^']*'\s*,\s*true\s*\)/i;
const RESTORES = /set_config\s*\(\s*'medicos\.access_origin'\s*,\s*v_prev_origin\s*,\s*true\s*\)/i;
const CAPTURES =
  /\bv_prev_origin\s+text\s*:=\s*current_setting\s*\(\s*'medicos\.access_origin'\s*,\s*true\s*\)/i;

/** Quita comentarios sin tocar las cadenas. Con maskStrings, además vacía las cadenas. */
function clean(sql: string, maskStrings = false): string {
  return sql.replace(/'(?:[^']|'')*'|--[^\n]*|\/\*[\s\S]*?\*\//g, (m) => {
    if (!m.startsWith("'")) return m.replace(/[^\n]/g, " ");
    return maskStrings ? `'${" ".repeat(m.length - 2)}'` : m;
  });
}

function functionsIn(file: string, raw: string): SqlFunction[] {
  const sql = clean(raw);
  const starts = [...sql.matchAll(/\bcreate\s+(?:or\s+replace\s+)?function\s+([\w."]+)/gi)];
  return starts.map((start) => {
    const rest = sql.slice(start.index);
    const where = `${file}: ${start[1]}`;
    const open = /\bas\s+(\$\w*\$)/i.exec(rest);
    if (!open) throw new Error(`${where}: no se encontró el cuerpo "as $$" de la función`);
    const bodyStart = open.index + open[0].length;
    const bodyEnd = rest.indexOf(open[1], bodyStart);
    if (bodyEnd < 0) throw new Error(`${where}: el cuerpo de la función no se cierra`);
    // La cláusula SET también es válida después del cuerpo, antes del ";".
    const tail = rest.slice(bodyEnd + open[1].length).split(";")[0];
    return {
      where,
      name: start[1].replace(/"/g, "").replace(/^public\./, ""),
      header: `${rest.slice(0, open.index)} ${tail}`,
      body: rest.slice(bodyStart, bodyEnd),
    };
  });
}

/** Sentencias separadas por ";" (los ";" dentro de cadenas no cuentan). */
function statements(body: string): { text: string; code: string }[] {
  const masked = clean(body, true);
  let from = 0;
  return masked.split(";").map((code) => {
    const text = body.slice(from, from + code.length);
    from += code.length + 1;
    return { text, code: code.trim() };
  });
}

/** Salidas del cuerpo que no restauran el origen anterior. */
function unrestoredExits(body: string): string[] {
  const problems: string[] = [];
  const list = statements(body).filter((s) => s.code !== "");
  const restoredAt = (i: number) => i >= 0 && RESTORES.test(list[i].text);

  // 1. Cada "return" que sale de la función ("return query/next" no sale, solo agrega filas).
  list.forEach((s, i) => {
    if (!/\breturn\b(?!\s+(query|next)\b)/i.test(s.code)) return;
    if (!RESTORES.test(s.text) && !restoredAt(i - 1)) {
      problems.push(`"${s.text.trim().replace(/\s+/g, " ")}" sale sin restaurar en la sentencia anterior`);
    }
  });

  // 2. Final del cuerpo (salida implícita, p. ej. funciones que terminan con "return query").
  const handlers = /\bexception\s+when\b[\s\S]*?(?=\bend\s*;)/gi;
  const main = statements(clean(body).replace(handlers, "")).filter(
    (s) => s.code !== "" && !/^end$/i.test(s.code),
  );
  const last = main.length - 1;
  const lastCode = main[last]?.code ?? "";
  const restored = (i: number) => i >= 0 && RESTORES.test(main[i].text);
  const endsWithReturn = /\breturn\b(?!\s+(query|next)\b)/i.test(lastCode); // ya revisado en 1
  const endsRestored =
    restored(last) || (/\breturn\s+query\b/i.test(lastCode) && restored(last - 1));
  if (!endsWithReturn && !endsRestored) {
    problems.push("el final del cuerpo se alcanza sin restaurar el origen anterior");
  }
  return problems;
}

const files = readdirSync(MIGRATIONS_DIR)
  .filter((f) => f.endsWith(".sql"))
  .sort();
const sources = files.map((file) => ({ file, sql: readFileSync(join(MIGRATIONS_DIR, file), "utf8") }));
const functions = sources.flatMap(({ file, sql }) => functionsIn(file, sql));
const originSetters = functions.filter((f) => SETS_ORIGIN.test(f.body));

describe("migraciones: origen de la bitácora (medicos.access_origin)", () => {
  it("el escaneo encuentra las funciones que fijan el origen", () => {
    expect(files.length, `No hay migraciones en ${MIGRATIONS_DIR}`).toBeGreaterThan(0);
    expect([...new Set(originSetters.map((f) => f.name))].sort()).toEqual(
      expect.arrayContaining([
        "book_appointment",
        "cancel_booking",
        "create_patient",
        "load_sample_data",
        "load_sample_patients",
        "privacy_consent_revoke",
      ]),
    );
  });

  it("ninguna cabecera de función usa SET con un parámetro medicos.*", () => {
    const bad = functions.filter((f) => HEADER_SET.test(clean(f.header, true))).map((f) => f.where);
    expect(
      bad,
      `Supabase no permite "set medicos.*" en la función; usa set_config(..., true) en el cuerpo. Revisa: ${bad.join(", ")}`,
    ).toEqual([]);
  });

  it("ningún ALTER (función, rol o base) fija un parámetro medicos.*", () => {
    const bad = sources
      .filter(({ sql }) => /\balter\s+(function|role|database)\b[^;]*?\bset\s+"?medicos"?\s*\./i.test(clean(sql, true)))
      .map(({ file }) => file);
    expect(bad, `Hay un ALTER ... SET medicos.* en: ${bad.join(", ")}`).toEqual([]);
  });

  it("quien fija el origen guarda el valor anterior en v_prev_origin dentro de declare", () => {
    const bad = originSetters
      .filter((f) => {
        const declare = /\bdeclare\b([\s\S]*?)\bbegin\b/i.exec(f.body)?.[1] ?? "";
        return !CAPTURES.test(declare);
      })
      .map((f) => f.where);
    expect(
      bad,
      `Falta "v_prev_origin text := current_setting('medicos.access_origin', true)" en declare: ${bad.join(", ")}`,
    ).toEqual([]);
  });

  it("quien fija el origen lo restaura antes de cada salida", () => {
    const bad = originSetters.flatMap((f) => unrestoredExits(f.body).map((p) => `${f.where}: ${p}`));
    expect(
      bad,
      `Falta "perform set_config('medicos.access_origin', v_prev_origin, true)":\n${bad.join("\n")}`,
    ).toEqual([]);
  });
});
