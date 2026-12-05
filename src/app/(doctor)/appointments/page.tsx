import type { Metadata } from "next";
import { CalendarX2 } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Card, CardContent } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { AgendaSummary } from "@/features/appointments/agenda-summary";
import { CalendarImport } from "@/features/calendar-import/calendar-import";
import { IS_LIVE } from "@/lib/config";
import { AgendaToolbar } from "@/features/appointments/agenda-toolbar";
import { AppointmentList } from "@/features/appointments/appointment-list";
import { getAgendaData, type AgendaView } from "@/features/appointments/get-appointments-data";
import { WeekView } from "@/features/appointments/week-view";
import { getNow, getPracticeContext } from "@/lib/data/repository";
import { addDays, parseISODate, startOfDay } from "@/lib/domain/dates";
import { capitalize, formatDate } from "@/lib/format";

export const metadata: Metadata = { title: "Citas" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

function first(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

export default async function AppointmentsPage({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const { clinic } = await getPracticeContext();
  const timeZone = clinic.timeZone;
  const today = startOfDay(getNow(), timeZone);
  const anchor = parseISODate(first(params.date), timeZone) ?? today;
  const view: AgendaView = first(params.view) === "week" ? "week" : "day";

  const { now, from, days, summary } = await getAgendaData(anchor, view);

  const label =
    view === "week"
      ? `${formatDate(from, "short", timeZone)} – ${formatDate(addDays(from, 6, timeZone), "medium", timeZone)}`
      : capitalize(formatDate(anchor, "long", timeZone));

  return (
    <>
      <PageHeader title="Citas" description="Tu agenda de consultas y el estado de cada cita." />

      <div className="space-y-4">
        <AgendaToolbar anchor={anchor} view={view} today={today} label={label} timeZone={timeZone} />
        <CalendarImport live={IS_LIVE} timeZone={timeZone} />
        <AgendaSummary summary={summary} />

        {view === "week" ? (
          <WeekView days={days} timeZone={timeZone} />
        ) : days[0]!.rows.length === 0 && days[0]!.events.length === 0 ? (
          <EmptyState
            icon={CalendarX2}
            title="No hay citas este día"
            description="Cambia de fecha o consulta la vista semanal para ver tu agenda."
          />
        ) : (
          <Card>
            <CardContent className="py-1">
              <AppointmentList rows={days[0]!.rows} events={days[0]!.events} now={now} timeZone={timeZone} />
            </CardContent>
          </Card>
        )}
      </div>
    </>
  );
}
