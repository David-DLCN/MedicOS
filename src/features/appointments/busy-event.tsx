import { CalendarX2, MapPin } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import type { CalendarEvent } from "@/lib/domain/types";
import type { TimeZone } from "@/lib/domain/time-zones";
import { formatTime } from "@/lib/format";
import { cn } from "@/lib/utils";

/** An imported calendar event: busy time, not an appointment (no patient, no payment). */
export function BusyEventRow({ event, timeZone }: { event: CalendarEvent; timeZone: TimeZone }) {
  return (
    <div className="-mx-5 flex items-center gap-4 px-5 py-3.5">
      <div className="w-14 shrink-0">
        {event.allDay ? (
          <p className="text-xs font-semibold text-muted">Todo el día</p>
        ) : (
          <>
            <p className="tabular text-sm font-semibold text-muted">{formatTime(event.startsAt, timeZone)}</p>
            <p className="tabular text-xs text-subtle">{formatTime(event.endsAt, timeZone)}</p>
          </>
        )}
      </div>
      <span aria-hidden className="w-1 self-stretch rounded-full border-l-2 border-dashed border-border-strong" />
      <span className="hidden size-8 shrink-0 items-center justify-center rounded-full bg-surface-muted text-subtle sm:inline-flex">
        <CalendarX2 className="size-4" aria-hidden />
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium text-muted">{event.title}</p>
        <p className="flex items-center gap-1 truncate text-xs text-subtle">
          {event.location ? (
            <>
              <MapPin className="size-3.5 shrink-0" aria-hidden /> {event.location} ·{" "}
            </>
          ) : null}
          Calendario importado
        </p>
      </div>
      <Badge tone="neutral" className="shrink-0">
        Ocupado
      </Badge>
    </div>
  );
}

/** Compact version for the week columns. */
export function BusyEventChip({ event, timeZone }: { event: CalendarEvent; timeZone: TimeZone }) {
  return (
    <div
      title={`${event.title} · tiempo ocupado (calendario importado)`}
      className={cn("rounded-md border border-dashed border-border-strong bg-surface-muted px-2 py-1.5")}
    >
      <p className="tabular text-[11px] font-medium text-subtle">
        {event.allDay ? "Todo el día" : `${formatTime(event.startsAt, timeZone)}–${formatTime(event.endsAt, timeZone)}`}
      </p>
      <p className="truncate text-xs font-medium text-muted">{event.title}</p>
    </div>
  );
}
