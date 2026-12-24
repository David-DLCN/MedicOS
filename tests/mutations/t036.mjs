// Mutaciones de T-036: cada una quita una regla de una COPIA temporal de las migraciones y
// exige que las pruebas de base fallen. El repositorio no se modifica. No corre con `npm test`.
//
// Uso: node tests/mutations/t036.mjs [id ...]   (sin ids, corre todas; necesita Postgres 16)
import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(fileURLToPath(new URL(".", import.meta.url)), "../..");
const M13 = "20261213000000_patient_insert_via_functions.sql";
const M15 = "20261215000000_sample_data_and_record_permissions.sql";

/**
 * Cambia la aparición número `nth` de `from` (contando desde `after`). Falla si no está: una
 * mutación que no altera nada no prueba nada.
 */
const swap = (from, to, { after, nth = 1 } = {}) => (sql) => {
  let at = after ? sql.indexOf(after) : 0;
  if (at < 0) throw new Error(`No se encontró el ancla: ${after}`);
  for (let i = 0; i < nth; i++) {
    at = sql.indexOf(from, i === 0 ? at : at + 1);
    if (at < 0) throw new Error(`No se encontró: ${from}`);
  }
  return sql.slice(0, at) + to + sql.slice(at + from.length);
};
const all = (...steps) => (sql) => steps.reduce((acc, step) => step(acc), sql);

const INSERT_PATIENTS = "with src as materialized (";
const clientId = (nth) =>
  swap("gen_random_uuid() as new_id,", "coalesce((to_jsonb(r) ->> 'id')::uuid, gen_random_uuid()) as new_id,", { nth });
// to_jsonb(r) solo ve las columnas declaradas: hay que declarar `id` en el arreglo correspondiente.
const declareId = (anchor, column) => swap(column, `id text, ${column}`, { after: anchor });

const restoreInsert = (table) => (sql) =>
  `${sql}\ngrant insert on public.${table} to authenticated;\n` +
  `create policy "mutacion" on public.${table} for insert to authenticated with check (doctor_id = public.current_doctor_id());\n`;
const keepInsertPrivilege = (table) => (sql) => `${sql}\ngrant insert on public.${table} to authenticated;\n`;

const RESTORE = "perform set_config('medicos.access_origin', v_prev_origin, true);";

const MUTATIONS = [
  ["M1", M13, "sin revocar insert en patients", swap("revoke insert on public.patients from public, anon, authenticated;", "")],
  ["M2", M13, "create_patient como invoker", swap("security definer", "security invoker", { after: "create or replace function public.create_patient(" })],
  ["M3", M13, "duplicados sin filtro por médico", swap("where p.doctor_id = v_doctor\n        and", "where")],
  ["M4", M13, "update de toda la tabla patients", swap("grant update (first_name, last_name, date_of_birth, email, phone) on public.patients", "grant update on public.patients")],
  ["M5", M13, "sin tope too_many_acknowledged", swap("if cardinality(v_ack) > 20 then raise exception 'too_many_acknowledged'; end if;", "")],

  ["M6a", M15, "acepta el id de ficha del cliente", all(clientId(1), declareId(INSERT_PATIENTS, "key text, first_name text"))],
  ["M6b", M15, "acepta el id de cita del cliente", all(clientId(2), swap("key text, patient_key text", "id text, key text, patient_key text", { after: "(v_patient_ids ->> r.patient_key)::uuid" }))],
  ["M6c", M15, "acepta el id de cobro del cliente", all(clientId(3), swap("key text, appointment_key text", "id text, key text, appointment_key text", { after: "ap.id as appointment_id" }))],
  ["M6d", M15, "acepta el id de factura del cliente", all(
    swap("insert into public.invoices (\n      doctor_id,", "insert into public.invoices (\n      id, doctor_id,"),
    swap("select v_doctor, tx.id,", "select coalesce(r.id::uuid, gen_random_uuid()), v_doctor, tx.id,"),
    swap("transaction_key text, folio text", "id text, transaction_key text, folio text", { after: "select coalesce(r.id::uuid" }),
  )],
  ["M7", M15, "sin sample_not_empty", swap("raise exception 'sample_not_empty';", "null;")],
  ["M8a", M15, "sin marca ficticia en el celular", swap("or coalesce(r.phone, '') !~ '^\\+52 [1-9][0-9] 0000 [0-9]{4}$'", "")],
  ["M8b", M15, "sin marca ficticia en el RFC receptor", swap("or coalesce(i.receiver_rfc, '') !~ '^DEMO?[0-9]{6}XX[0-9]$'", "")],
  ["M8c", M15, "sin dominio de ejemplo en el correo de la ficha", swap("or lower(btrim(coalesce(r.email, ''))) !~ c_email", "")],
  ["M8d", M15, "sin forma demo en el folio externo", swap("or (a.external_booking_id is not null and a.external_booking_id !~ '^DOC-[0-9]{7}$')", "")],
  ["M8e", M15, "sin dominio de ejemplo en el correo del receptor", swap("or coalesce(i.receiver_email, '') !~ c_email", "")],
  ["M9a", M15, "insert devuelto en appointments", restoreInsert("appointments")],
  ["M9b", M15, "insert devuelto en transactions", restoreInsert("transactions")],
  ["M9c", M15, "insert devuelto en invoices", restoreInsert("invoices")],
  ["M9d", M15, "solo el privilegio insert en appointments", keepInsertPrivilege("appointments")],
  ["M9e", M15, "solo el privilegio insert en transactions", keepInsertPrivilege("transactions")],
  ["M9f", M15, "solo el privilegio insert en invoices", keepInsertPrivilege("invoices")],
  ["M10a", M15, "booking_token editable", swap("reminder_confirmed_at, cancelled_at\n) on public.appointments", "reminder_confirmed_at, cancelled_at, booking_token\n) on public.appointments")],
  ["M10b", M15, "invoice_token editable", swap("grant update (amount, status, method, settled_at)", "grant update (amount, status, method, settled_at, invoice_token)")],
  ["M11", M15, "current_doctor_id con search_path = public", swap("set search_path = ''", "set search_path = public", { after: "create or replace function public.current_doctor_id()" })],
  ["M12a", M15, "load_sample_data sin restaurar el origen", swap(RESTORE, "")],
  ["M12b", M13, "create_patient sin restaurar el origen al avisar duplicado", swap(`if found then ${RESTORE} return; end if;`, "if found then return; end if;")],
  ["M12c", M13, "create_patient sin restaurar el origen al crear", swap(RESTORE, "", { after: "returning np.id, np.created_at" })],
];

const wanted = process.argv.slice(2);
const selected = wanted.length ? MUTATIONS.filter(([id]) => wanted.includes(id)) : MUTATIONS;
let failed = 0;

for (const [id, file, rule, mutate] of selected) {
  const dir = mkdtempSync(join(tmpdir(), `medicos-mut-${id}-`));
  try {
    const migrations = join(dir, "migrations");
    cpSync(join(ROOT, "supabase/migrations"), migrations, { recursive: true });
    const path = join(migrations, file);
    writeFileSync(path, mutate(readFileSync(path, "utf8")));
    const report = join(dir, "report.json");
    const run = spawnSync(
      process.execPath,
      [join(ROOT, "node_modules/vitest/vitest.mjs"), "run", "--config", "vitest.db.config.mts", "--reporter=json", `--outputFile=${report}`],
      { cwd: ROOT, encoding: "utf8", env: { ...process.env, MEDICOS_MIGRATIONS_DIR: migrations, MEDICOS_REQUIRE_DB: "1" } },
    );
    let results = [];
    try {
      results = JSON.parse(readFileSync(report, "utf8")).testResults.flatMap((f) =>
        f.assertionResults.filter((t) => t.status === "failed").map((t) => `${f.name.split("/").pop()} > ${t.fullName.trim()}`),
      );
    } catch {
      // sin informe: la base no llegó a arrancar
    }
    // Solo cuenta una prueba concreta en rojo: una migración que no aplica no mata nada.
    if (run.status !== 0 && results.length > 0) {
      console.log(`${id} detectada (${results.length} en rojo) · ${rule}\n    ${results.slice(0, 3).join("\n    ")}`);
    } else {
      failed++;
      const why = run.status === 0 ? "SOBREVIVE" : `INVÁLIDA\n${`${run.stdout}${run.stderr}`.slice(-1500)}`;
      console.log(`${id} ${why} · ${rule}`);
    }
  } catch (e) {
    failed++;
    console.log(`${id} INVÁLIDA · ${rule}: ${e.message}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
console.log(`\n${selected.length - failed}/${selected.length} mutaciones detectadas`);
process.exit(failed ? 1 : 0);
