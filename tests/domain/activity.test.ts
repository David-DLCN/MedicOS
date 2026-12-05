import { describe, expect, it } from "vitest";
import {
  ACCESS_LOG_RETENTION_YEARS,
  ACTIVITY_PAGE_SIZE,
  compareActivityIds,
  groupActivityByDay,
  queryActivity,
  type ActivityEntry,
} from "@/lib/domain/activity";

function linea(id: number | string, extra: Partial<ActivityEntry> = {}): ActivityEntry {
  return {
    id: String(id),
    occurredAt: "2026-06-15T18:00:00Z",
    action: "view",
    entity: "patient",
    entityId: "e1",
    patientId: "p1",
    origin: "app",
    byCurrentUser: true,
    changedFields: [],
    patientName: "Paciente Ficticio",
    ...extra,
  };
}

const ids = (page: { entries: ActivityEntry[] }) => page.entries.map((e) => e.id);

describe("constantes de la bitácora", () => {
  it("conserva 5 años y pagina de 50 en 50", () => {
    expect(ACCESS_LOG_RETENTION_YEARS).toBe(5);
    expect(ACTIVITY_PAGE_SIZE).toBe(50);
  });
});

describe("compareActivityIds", () => {
  it("compara como números, no como texto", () => {
    expect(compareActivityIds("10", "9")).toBe(1);
    expect(compareActivityIds("9", "10")).toBe(-1);
    expect(compareActivityIds("7", "7")).toBe(0);
  });

  it("soporta ids más grandes que un entero seguro de JavaScript", () => {
    expect(compareActivityIds("9007199254740993", "9007199254740992")).toBe(1);
  });
});

describe("queryActivity", () => {
  const mezcla = [
    linea(1, { action: "view" }),
    linea(2, { action: "create", entity: "appointment" }),
    linea(3, { action: "update", changedFields: ["status"] }),
    linea(4, { action: "delete" }),
    linea(5, { action: "view", patientId: "p2" }),
  ];

  it("ordena por id numérico descendente (10 antes que 9)", () => {
    const page = queryActivity([linea(9), linea(10), linea(100), linea(2)], { kind: "all", limit: 10 });
    expect(ids(page)).toEqual(["100", "10", "9", "2"]);
  });

  it("el filtro de lecturas deja solo las vistas", () => {
    expect(ids(queryActivity(mezcla, { kind: "views", limit: 10 }))).toEqual(["5", "1"]);
  });

  it("el filtro de cambios deja altas, ediciones y borrados", () => {
    expect(ids(queryActivity(mezcla, { kind: "changes", limit: 10 }))).toEqual(["4", "3", "2"]);
  });

  it("filtra por paciente y combina con el tipo", () => {
    expect(ids(queryActivity(mezcla, { kind: "all", patientId: "p2", limit: 10 }))).toEqual(["5"]);
    expect(ids(queryActivity(mezcla, { kind: "changes", patientId: "p2", limit: 10 }))).toEqual([]);
    expect(queryActivity(mezcla, { kind: "all", patientId: "no-existe", limit: 10 })).toEqual({ entries: [], nextCursor: null });
  });

  it("devuelve exactamente `limit` líneas y el cursor es el id de la última", () => {
    const todas = Array.from({ length: 120 }, (_, i) => linea(i + 1));
    const p1 = queryActivity(todas, { kind: "all", limit: 50 });
    expect(p1.entries).toHaveLength(50);
    expect(p1.entries[0].id).toBe("120");
    expect(p1.nextCursor).toBe("71");
  });

  it("recorre todas las páginas con el cursor sin repetir ni saltar líneas", () => {
    const todas = Array.from({ length: 120 }, (_, i) => linea(i + 1));
    const vistos: string[] = [];
    let before: string | undefined;
    let paginas = 0;
    do {
      const page = queryActivity(todas, { kind: "all", limit: 50, before });
      vistos.push(...ids(page));
      before = page.nextCursor ?? undefined;
      paginas++;
      if (!before) expect(page.entries).toHaveLength(20);
    } while (before);
    expect(paginas).toBe(3);
    expect(vistos).toHaveLength(120);
    expect(new Set(vistos).size).toBe(120);
  });

  it("el cursor compara ids como números", () => {
    const page = queryActivity([linea(9), linea(10), linea(11)], { kind: "all", limit: 10, before: "10" });
    expect(ids(page)).toEqual(["9"]);
  });

  it("la última página y un límite igual al total no traen cursor", () => {
    expect(queryActivity(mezcla, { kind: "all", limit: 5 }).nextCursor).toBeNull();
    expect(queryActivity(mezcla, { kind: "all", limit: 50 }).nextCursor).toBeNull();
  });

  it("un cursor en el id mínimo da una página vacía", () => {
    expect(queryActivity(mezcla, { kind: "all", limit: 10, before: "1" })).toEqual({ entries: [], nextCursor: null });
  });

  it("una lista vacía da una página vacía", () => {
    expect(queryActivity([], { kind: "all", limit: 10 })).toEqual({ entries: [], nextCursor: null });
  });

  it("un cursor no numérico o un límite menor a 1 dan una página vacía", () => {
    expect(queryActivity(mezcla, { kind: "all", limit: 10, before: "abc" }).entries).toEqual([]);
    expect(queryActivity(mezcla, { kind: "all", limit: 0 }).entries).toEqual([]);
  });

  it("omite entradas con id no numérico y no modifica la entrada", () => {
    const entrada = [linea(2), linea("x"), linea(3)];
    const copia = structuredClone(entrada);
    expect(ids(queryActivity(entrada, { kind: "all", limit: 10 }))).toEqual(["3", "2"]);
    expect(entrada).toEqual(copia);
  });
});

describe("groupActivityByDay", () => {
  it("agrupa por día del consultorio y respeta el orden recibido", () => {
    const grupos = groupActivityByDay(
      [
        linea(3, { occurredAt: "2026-06-16T15:00:00Z" }),
        linea(2, { occurredAt: "2026-06-15T20:00:00Z" }),
        linea(1, { occurredAt: "2026-06-15T16:00:00Z" }),
      ],
      "America/Monterrey",
    );
    expect(grupos.map((g) => [g.day, ids(g)])).toEqual([
      ["2026-06-16", ["3"]],
      ["2026-06-15", ["2", "1"]],
    ]);
  });

  it("usa la zona del consultorio, no UTC: 02:00Z es el día anterior en Tijuana", () => {
    const [g] = groupActivityByDay([linea(1, { occurredAt: "2026-06-16T02:00:00Z" })], "America/Tijuana");
    expect(g.day).toBe("2026-06-15");
  });

  it("en el cambio a horario de verano de Tijuana (2026-03-08) los límites del día son correctos", () => {
    const dia = (iso: string) => groupActivityByDay([linea(1, { occurredAt: iso })], "America/Tijuana")[0].day;
    expect(dia("2026-03-08T07:59:00Z")).toBe("2026-03-07");
    expect(dia("2026-03-08T08:30:00Z")).toBe("2026-03-08");
    expect(dia("2026-03-09T06:59:00Z")).toBe("2026-03-08"); // el día dura 23 horas
    expect(dia("2026-03-09T07:00:00Z")).toBe("2026-03-09");
  });

  it("una lista vacía no genera grupos", () => {
    expect(groupActivityByDay([], "America/Tijuana")).toEqual([]);
  });
});
