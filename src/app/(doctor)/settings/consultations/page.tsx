import type { Metadata } from "next";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { ConsultationTypesEditor } from "@/features/settings/consultation-types-editor";
import { ReadOnlyNote } from "@/features/settings/read-only-note";
import { IS_LIVE } from "@/lib/config";
import { getNow, getPracticeContext, listAppointments, listTransactions } from "@/lib/data/repository";
import { addDays, isWithin, startOfDay } from "@/lib/domain/dates";
import { indexById } from "@/lib/domain/lookup";

export const metadata: Metadata = { title: "Consultas · Ajustes" };

const WINDOW_DAYS = 90;

export default async function ConsultationSettingsPage() {
  const now = getNow();
  const { consultationTypes, clinic } = await getPracticeContext();
  const from = addDays(startOfDay(now, clinic.timeZone), -(WINDOW_DAYS - 1), clinic.timeZone);
  const [appointments, transactions] = await Promise.all([
    listAppointments(),
    listTransactions(),
  ]);

  // Usage over the last 90 days. Revenue uses the same rule as Finanzas (by the
  // date the money was received), so a prepaid future appointment counts in
  // the window it was paid and the totals match across modules.
  const appointmentsById = indexById(appointments);
  const usage = new Map(consultationTypes.map((type) => [type.id, { completed: 0, revenue: 0 }]));
  for (const apt of appointments) {
    if (apt.status === "completed" && isWithin(apt.startsAt, from, now)) {
      usage.get(apt.consultationTypeId)!.completed += 1;
    }
  }
  for (const txn of transactions) {
    const apt = appointmentsById.get(txn.appointmentId);
    if (apt && txn.status === "paid" && isWithin(txn.settledAt, from, now)) {
      usage.get(apt.consultationTypeId)!.revenue += txn.amount.amount;
    }
  }
  const totalRevenue = [...usage.values()].reduce((sum, item) => sum + item.revenue, 0);

  const rows = consultationTypes.map((type) => {
    const stats = usage.get(type.id)!;
    return { type, ...stats, share: totalRevenue === 0 ? 0 : stats.revenue / totalRevenue };
  });

  return (
    <>
      {IS_LIVE ? null : (
        <ReadOnlyNote>Estás en la demo: puedes ver tus consultas, pero los cambios no se guardan.</ReadOnlyNote>
      )}

      <Card>
        <CardHeader
          title="Consultas y procedimientos"
          description={`Lo que ofreces a tus pacientes, con su precio y su uso en los últimos ${WINDOW_DAYS} días. Desactivar una consulta la oculta de tu perfil sin borrar el historial.`}
        />
        <CardContent className="pt-1">
          <ConsultationTypesEditor rows={rows} editable={IS_LIVE} windowDays={WINDOW_DAYS} />
        </CardContent>
      </Card>
    </>
  );
}
