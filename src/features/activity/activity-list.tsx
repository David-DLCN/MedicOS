import Link from "next/link";
import { Eye, FilePlus2, Pencil, Trash2, type LucideIcon } from "lucide-react";
import type { ActivityAction, ActivityDayGroup, ActivityEntry } from "@/lib/domain/activity";
import { capitalize, formatCalendarDate, formatTime } from "@/lib/format";
import type { TimeZone } from "@/lib/domain/time-zones";
import { describeActivity } from "./labels";

// Neutral color for every action: deleting is not a problem, so no red.
const ACTION_ICON: Record<ActivityAction, LucideIcon> = {
  view: Eye,
  create: FilePlus2,
  update: Pencil,
  delete: Trash2,
};

function PatientLink({ entry }: { entry: ActivityEntry }) {
  if (!entry.patientId) return null;
  if (!entry.patientName) return <span className="text-muted">Paciente eliminado</span>;
  return (
    <Link href={`/patients/${entry.patientId}`} prefetch={false} className="font-semibold text-primary hover:underline">
      {entry.patientName}
    </Link>
  );
}

function ActivityRow({ entry, timeZone }: { entry: ActivityEntry; timeZone: TimeZone }) {
  const Icon = ACTION_ICON[entry.action];
  return (
    <li className="flex items-start gap-3 px-4 py-3 sm:px-5">
      <Icon className="mt-0.5 size-4 shrink-0 text-muted" aria-hidden />
      <div className="min-w-0 flex-1 text-sm">
        <p>{describeActivity(entry)}</p>
        <p className="mt-0.5">
          <PatientLink entry={entry} />
        </p>
      </div>
      <time dateTime={entry.occurredAt} className="tabular shrink-0 text-sm text-muted">
        {formatTime(entry.occurredAt, timeZone)}
      </time>
    </li>
  );
}

/** Read-only list grouped by day in the clinic's time zone. */
export function ActivityList({ groups, timeZone }: { groups: ActivityDayGroup[]; timeZone: TimeZone }) {
  return (
    <div className="space-y-6">
      {groups.map((group) => (
        <section key={group.day} aria-labelledby={`day-${group.day}`}>
          <h2 id={`day-${group.day}`} className="mb-2 text-sm font-semibold">
            {capitalize(formatCalendarDate(group.day))}
          </h2>
          <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-surface">
            {group.entries.map((entry) => (
              <ActivityRow key={entry.id} entry={entry} timeZone={timeZone} />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
