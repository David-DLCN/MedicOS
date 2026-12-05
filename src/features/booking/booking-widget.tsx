"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, Video } from "lucide-react";
import { buttonClasses } from "@/components/ui/button";
import { availableDays } from "@/lib/domain/availability";
import type { BusyInterval, PublicConsultationType, WeeklySchedule } from "@/lib/domain/booking";
import { localHour } from "@/lib/domain/dates";
import { type TimeZone } from "@/lib/domain/time-zones";
import { TimeZoneNote } from "@/components/ui/time-zone-note";
import { capitalize, formatDate, formatMoney, formatTime } from "@/lib/format";
import { cn } from "@/lib/utils";

const DAYS_PER_PAGE = 7;

/**
 * Three steps on one screen: consultation → day → time. The chosen time is
 * passed to the booking form; the database checks it again when booking.
 */
export function BookingWidget({
  slug,
  types,
  schedule,
  noticeMinutes,
  horizonDays,
  busy,
  now: nowIso,
  initialTypeId,
  bookable,
  timeZone,
}: {
  slug: string;
  types: PublicConsultationType[];
  schedule: WeeklySchedule;
  noticeMinutes: number;
  horizonDays: number;
  busy: BusyInterval[];
  now: string;
  initialTypeId?: string;
  /** False on the doctor's own preview of an unpublished page. */
  bookable: boolean;
  /** The clinic's time zone: every time shown here is on its clock. */
  timeZone: TimeZone;
}) {
  const now = useMemo(() => new Date(nowIso), [nowIso]);
  const [typeId, setTypeId] = useState(
    types.some((t) => t.id === initialTypeId) ? initialTypeId! : (types[0]?.id ?? ""),
  );
  const type = types.find((t) => t.id === typeId);

  const days = useMemo(
    () =>
      type
        ? availableDays({
            schedule,
            durationMinutes: type.durationMinutes,
            busy,
            now,
            noticeMinutes,
            horizonDays,
            from: now,
            days: horizonDays + 1,
            timeZone,
          })
        : [],
    [type, schedule, busy, now, noticeMinutes, horizonDays, timeZone],
  );
  const firstOpen = Math.max(
    0,
    days.findIndex((day) => day.slots.length > 0),
  );
  const [selected, setSelected] = useState<{ typeId: string; day: number } | null>(null);
  const dayIndex = selected?.typeId === typeId ? selected.day : firstOpen;
  const [page, setPage] = useState<{ typeId: string; page: number } | null>(null);
  const pageIndex = page?.typeId === typeId ? page.page : Math.floor(firstOpen / DAYS_PER_PAGE);
  const [slot, setSlot] = useState<string | null>(null);

  const pageDays = days.slice(pageIndex * DAYS_PER_PAGE, (pageIndex + 1) * DAYS_PER_PAGE);
  const day = days[dayIndex];
  const morning = day?.slots.filter((s) => localHour(s, timeZone) < 14) ?? [];
  const afternoon = day?.slots.filter((s) => localHour(s, timeZone) >= 14) ?? [];
  const anyOpen = days.some((d) => d.slots.length > 0);
  const chosen = slot && day?.slots.some((s) => s.toISOString() === slot) ? slot : null;

  if (types.length === 0) {
    return <p className="text-sm text-muted">Este médico todavía no ofrece consultas en línea.</p>;
  }

  const chooseType = (id: string) => {
    setTypeId(id);
    setSlot(null);
  };

  return (
    <div className="space-y-6">
      <fieldset>
        <legend className="text-sm font-semibold">1. ¿Qué consulta necesitas?</legend>
        <div className="mt-2 space-y-2">
          {types.map((t) => (
            <label
              key={t.id}
              className={cn(
                "flex cursor-pointer items-center gap-3 rounded-lg border p-3 transition-colors",
                t.id === typeId ? "border-primary bg-primary-soft" : "border-border hover:bg-surface-muted",
              )}
            >
              <input
                type="radio"
                name="type"
                value={t.id}
                checked={t.id === typeId}
                onChange={() => chooseType(t.id)}
                className="size-4 accent-primary"
              />
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-medium">{t.name}</span>
                <span className="flex items-center gap-1 text-xs text-muted">
                  {t.modality === "video" ? (
                    <>
                      <Video className="size-3.5" aria-hidden /> Videollamada
                    </>
                  ) : (
                    "En consultorio"
                  )}{" "}
                  · {t.durationMinutes} min
                </span>
              </span>
              <span className="tabular text-sm font-semibold">{formatMoney(t.price)}</span>
            </label>
          ))}
        </div>
      </fieldset>

      <div>
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-semibold">2. Elige el día</h3>
          <div className="flex gap-1">
            <button
              type="button"
              aria-label="Semana anterior"
              disabled={pageIndex === 0}
              onClick={() => setPage({ typeId, page: pageIndex - 1 })}
              className={buttonClasses({ variant: "ghost", size: "sm", className: "size-10 px-0" })}
            >
              <ChevronLeft className="size-4" aria-hidden />
            </button>
            <button
              type="button"
              aria-label="Semana siguiente"
              disabled={(pageIndex + 1) * DAYS_PER_PAGE >= days.length}
              onClick={() => setPage({ typeId, page: pageIndex + 1 })}
              className={buttonClasses({ variant: "ghost", size: "sm", className: "size-10 px-0" })}
            >
              <ChevronRight className="size-4" aria-hidden />
            </button>
          </div>
        </div>
        <div className="mt-2 grid grid-cols-7 gap-1.5">
          {pageDays.map((d, i) => {
            const index = pageIndex * DAYS_PER_PAGE + i;
            const open = d.slots.length > 0;
            const active = index === dayIndex;
            return (
              <button
                key={d.isoDate}
                type="button"
                disabled={!open}
                aria-pressed={active}
                aria-label={`${capitalize(formatDate(d.date, "long", timeZone))}: ${
                  open ? `${d.slots.length} horarios` : "sin horarios"
                }`}
                onClick={() => {
                  setSelected({ typeId, day: index });
                  setSlot(null);
                }}
                className={cn(
                  "flex flex-col items-center rounded-lg border px-1 py-2 text-center transition-colors",
                  active
                    ? "border-primary bg-primary text-primary-foreground"
                    : open
                      ? "border-border hover:border-primary"
                      : "border-transparent text-subtle",
                )}
              >
                <span className="text-xs">{formatDate(d.date, "weekday", timeZone).replace(".", "")}</span>
                <span className="tabular text-base font-semibold">{formatDate(d.date, "day", timeZone)}</span>
                <span className="text-xs">{formatDate(d.date, "month", timeZone).replace(".", "")}</span>
              </button>
            );
          })}
        </div>
        <TimeZoneNote timeZone={timeZone} plural />
        {!anyOpen ? (
          <p className="mt-3 text-sm text-muted">
            No hay horarios libres en los próximos {horizonDays} días para esta consulta. Prueba con otra o llama al
            consultorio.
          </p>
        ) : null}
      </div>

      {day && day.slots.length > 0 ? (
        <div>
          <h3 className="text-sm font-semibold">3. Elige la hora</h3>
          <p className="text-xs text-muted">{capitalize(formatDate(day.date, "long", timeZone))}</p>
          {[
            ["Mañana", morning],
            ["Tarde", afternoon],
          ].map(([label, list]) =>
            (list as Date[]).length > 0 ? (
              <div key={label as string} className="mt-3">
                <p className="mb-1.5 text-xs font-medium text-subtle">{label as string}</p>
                <div className="grid grid-cols-4 gap-1.5 sm:grid-cols-6">
                  {(list as Date[]).map((s) => {
                    const iso = s.toISOString();
                    return (
                      <button
                        key={iso}
                        type="button"
                        aria-pressed={chosen === iso}
                        onClick={() => setSlot(iso)}
                        className={cn(
                          "tabular h-10 rounded-lg border text-sm font-medium transition-colors",
                          chosen === iso
                            ? "border-primary bg-primary text-primary-foreground"
                            : "border-border hover:border-primary",
                        )}
                      >
                        {formatTime(s, timeZone)}
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : null,
          )}
        </div>
      ) : null}

      {chosen && type ? (
        bookable ? (
          <Link
            href={`/medicos/${slug}/agendar?tipo=${encodeURIComponent(type.id)}&inicio=${encodeURIComponent(chosen)}`}
            className={buttonClasses({ className: "h-11 w-full text-base" })}
          >
            Continuar · {formatTime(chosen, timeZone)}
          </Link>
        ) : (
          <p className="rounded-lg bg-info-soft px-3 py-2 text-sm text-info">
            Vista previa: los pacientes podrán reservar cuando publiques tu página.
          </p>
        )
      ) : null}
    </div>
  );
}
