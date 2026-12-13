import type { ActivityAction, ActivityEntity, ActivityEntry, ActivityOrigin } from "@/lib/domain/activity";

/** Spanish column names shown in "editada: estado, horario". */
const FIELD_LABEL: Record<string, string> = {
  status: "estado",
  starts_at: "horario",
  ends_at: "horario",
  modality: "modalidad",
  notes: "notas",
  cancelled_at: "cancelación",
  privacy_consent_at: "consentimiento de privacidad",
  first_name: "nombre",
  last_name: "nombre",
  email: "correo",
  phone: "teléfono",
  date_of_birth: "fecha de nacimiento",
  amount: "importe",
  method: "método de pago",
  settled_at: "fecha de pago",
  consultation_type_id: "tipo de consulta",
};

export function changedFieldsLabel(fields: readonly string[]): string {
  const names = new Set(fields.map((field) => FIELD_LABEL[field] ?? "otros datos"));
  return [...names].join(", ");
}

const ENTITY: Record<ActivityEntity, { noun: string; feminine: boolean; opened: string }> = {
  patient: { noun: "Paciente", feminine: false, opened: "la ficha" },
  appointment: { noun: "Cita", feminine: true, opened: "el detalle de la cita" },
  transaction: { noun: "Cobro", feminine: false, opened: "el recibo" },
  invoice: { noun: "Factura", feminine: true, opened: "la factura" },
  // Never opened from the log (not a ViewableEntity); "opened" is only a type placeholder.
  consent: { noun: "Consentimiento", feminine: false, opened: "el consentimiento" },
};

const ACTION_PARTICIPLE: Record<Exclude<ActivityAction, "view">, string> = {
  create: "cread",
  update: "editad",
  delete: "eliminad",
};

const ORIGIN_SUFFIX: Record<ActivityOrigin, string> = {
  app: "",
  public_booking: " por reserva en línea",
  booking_link: " por el paciente desde su enlace",
  invoice_link: " por el paciente desde su enlace",
  system: " por el sistema",
};

/** One short sentence describing what happened. */
export function describeActivity(entry: ActivityEntry): string {
  const entity = ENTITY[entry.entity];

  if (entry.action === "view") {
    if (entry.origin === "booking_link") return "El paciente vio su cita";
    if (entry.origin === "invoice_link") return "El paciente abrió la autofactura";
    return `${entry.byCurrentUser ? "Abriste" : "Se abrió"} ${entity.opened}`;
  }

  const participle =
    entry.entity === "consent" && entry.action === "create"
      ? "registrado"
      : `${ACTION_PARTICIPLE[entry.action]}${entity.feminine ? "a" : "o"}`;
  const origin =
    entry.origin === "app" && !entry.byCurrentUser ? " por otra persona del consultorio" : ORIGIN_SUFFIX[entry.origin];
  const fields =
    entry.action === "update" && entry.changedFields.length > 0 ? `: ${changedFieldsLabel(entry.changedFields)}` : "";
  return `${entity.noun} ${participle}${origin}${fields}`;
}
