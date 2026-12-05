import type { Metadata } from "next";
import { ScrollText } from "lucide-react";
import { ButtonLink } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { ActivityFilters } from "@/features/activity/activity-filters";
import { ActivityList } from "@/features/activity/activity-list";
import { activityHref, isValidPatientId, parseActivityParams } from "@/features/activity/activity-params";
import { ReadOnlyNote } from "@/features/settings/read-only-note";
import { IS_DEMO_DATA } from "@/lib/config";
import { getPatient, getPracticeContext, listActivity } from "@/lib/data/repository";
import { ACCESS_LOG_RETENTION_YEARS, ACTIVITY_PAGE_SIZE, groupActivityByDay } from "@/lib/domain/activity";
import { patientName } from "@/lib/domain/lookup";

export const metadata: Metadata = { title: "Actividad · Ajustes" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default async function ActivitySettingsPage({ searchParams }: { searchParams: SearchParams }) {
  const params = parseActivityParams(await searchParams);
  const validPatient = !params.patientId || isValidPatientId(params.patientId, IS_DEMO_DATA);
  const [{ clinic }, page, patient] = await Promise.all([
    getPracticeContext(),
    validPatient
      ? listActivity({ kind: params.kind, patientId: params.patientId, before: params.before, limit: ACTIVITY_PAGE_SIZE })
      : Promise.resolve({ entries: [], nextCursor: null }),
    params.patientId && validPatient ? getPatient(params.patientId) : Promise.resolve(null),
  ]);
  const groups = groupActivityByDay(page.entries, clinic.timeZone);

  return (
    <div className="space-y-4">
      {IS_DEMO_DATA ? (
        <ReadOnlyNote>Es una bitácora de ejemplo: tus visitas no se registran.</ReadOnlyNote>
      ) : null}

      <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-base font-semibold">
            {params.patientId ? `Actividad de ${patient ? patientName(patient) : "paciente eliminado"}` : "Actividad"}
          </h2>
          <p className="text-sm text-muted">
            Se conserva <strong className="font-semibold">{ACCESS_LOG_RETENTION_YEARS} años</strong>. Nadie puede
            editarla ni borrarla.
          </p>
        </div>
        {params.patientId ? (
          <ButtonLink href={activityHref({ kind: params.kind })} variant="secondary" className="h-10 self-start">
            Quitar filtro
          </ButtonLink>
        ) : null}
      </div>

      <ActivityFilters params={params} />

      {groups.length === 0 ? (
        <EmptyState
          icon={ScrollText}
          title="Sin actividad"
          description={params.before ? "No hay registros anteriores." : "Aún no hay registros con este filtro."}
        />
      ) : (
        <ActivityList groups={groups} timeZone={clinic.timeZone} />
      )}

      <div className="flex flex-wrap gap-2">
        {page.nextCursor ? (
          <ButtonLink
            href={activityHref(params, { before: page.nextCursor })}
            prefetch={false}
            variant="secondary"
            className="h-10"
          >
            Ver anteriores
          </ButtonLink>
        ) : null}
        {params.before ? (
          <ButtonLink href={activityHref(params)} variant="ghost" className="h-10">
            Volver a lo más reciente
          </ButtonLink>
        ) : null}
      </div>
    </div>
  );
}
