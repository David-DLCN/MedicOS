import { timeZoneLabel, type TimeZone } from "@/lib/domain/time-zones";

/** "Horario en hora de <ciudad>". No se muestra en la demo (zona "UTC"). */
export function TimeZoneNote({
  timeZone,
  plural = false,
  block = false,
  className = "text-xs text-muted",
}: {
  timeZone: TimeZone;
  plural?: boolean;
  block?: boolean;
  className?: string;
}) {
  if (timeZone === "UTC") return null;
  const text = `${plural ? "Horarios" : "Horario"} en ${timeZoneLabel(timeZone)}${plural ? "." : ""}`;
  return block ? <span className={`block ${className}`}>{text}</span> : <p className={`mt-2 ${className}`}>{text}</p>;
}
