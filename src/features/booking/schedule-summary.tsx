import { WEEKDAYS, type WeeklySchedule } from "@/lib/domain/booking";

/** "Lunes 09:00–14:00, 16:00–19:00" rows; closed days are listed as such. */
export function ScheduleSummary({ schedule }: { schedule: WeeklySchedule }) {
  return (
    <dl className="space-y-1 text-sm">
      {WEEKDAYS.map(({ key, label }) => {
        const ranges = schedule[key] ?? [];
        return (
          <div key={key} className="flex justify-between gap-4">
            <dt className="text-muted">{label}</dt>
            <dd className={ranges.length ? "tabular" : "text-subtle"}>
              {ranges.length ? ranges.map(([a, b]) => `${a}–${b}`).join(", ") : "Cerrado"}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}
