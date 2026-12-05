import type { ActivityKind } from "@/lib/domain/activity";

type RawParams = Record<string, string | string[] | undefined>;

export interface ActivityParams {
  kind: ActivityKind;
  patientId?: string;
  before?: string;
}

const KIND_FROM_URL: Record<string, ActivityKind> = { lecturas: "views", cambios: "changes" };
const KIND_TO_URL: Partial<Record<ActivityKind, string>> = { views: "lecturas", changes: "cambios" };

const MAX_BIGINT = BigInt("9223372036854775807");
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Whether a patient id has the shape the active data source uses (uuid in Supabase). */
export function isValidPatientId(id: string, demo: boolean) {
  return demo ? /^[A-Za-z0-9_-]{1,64}$/.test(id) : UUID.test(id);
}

function first(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

/** Parse and validate the URL search params of the activity log. */
export function parseActivityParams(raw: RawParams): ActivityParams {
  const kind = KIND_FROM_URL[first(raw.tipo) ?? ""] ?? "all";
  const patient = first(raw.paciente);
  const before = first(raw.antes);
  return {
    kind,
    patientId: patient && /^[A-Za-z0-9_-]{1,64}$/.test(patient) ? patient : undefined,
    before: before && /^\d{1,19}$/.test(before) && BigInt(before) <= MAX_BIGINT ? before : undefined,
  };
}

/** Build an activity URL, keeping current params and dropping defaults. */
export function activityHref(current: ActivityParams, changes: Partial<ActivityParams> = {}) {
  const next = { ...current, before: undefined, ...changes };
  const search = new URLSearchParams();
  const kind = KIND_TO_URL[next.kind];
  if (kind) search.set("tipo", kind);
  if (next.patientId) search.set("paciente", next.patientId);
  if (next.before) search.set("antes", next.before);
  const qs = search.toString();
  return qs ? `/settings/activity?${qs}` : "/settings/activity";
}

export const KIND_LABEL: Record<ActivityKind, string> = {
  all: "Todo",
  views: "Lecturas",
  changes: "Cambios",
};
