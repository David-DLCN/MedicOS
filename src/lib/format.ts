import { APP_CONFIG } from "@/lib/config";
import { intlTimeZone, type TimeZone } from "@/lib/domain/time-zones";
import type { Money } from "@/lib/domain/types";

const { locale } = APP_CONFIG;

const currencyFormatters = new Map<string, Intl.NumberFormat>();
const compactCurrencyFormatters = new Map<string, Intl.NumberFormat>();

function currencyFormatter(currency: string, compact: boolean) {
  const cache = compact ? compactCurrencyFormatters : currencyFormatters;
  let formatter = cache.get(currency);
  if (!formatter) {
    formatter = new Intl.NumberFormat(locale, {
      style: "currency",
      currency,
      ...(compact
        ? { notation: "compact", minimumFractionDigits: 0, maximumFractionDigits: 1 }
        : { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
    });
    cache.set(currency, formatter);
  }
  return formatter;
}

/** Format an amount stored in minor units (cents). */
export function formatMoney(money: Money, options: { compact?: boolean } = {}) {
  return currencyFormatter(money.currency, options.compact ?? false).format(
    money.amount / 100,
  );
}

/** Format a raw minor-unit amount in the default currency. */
export function formatAmount(amountMinor: number, options: { compact?: boolean } = {}) {
  return formatMoney({ amount: amountMinor, currency: APP_CONFIG.currency }, options);
}

const integerFormatter = new Intl.NumberFormat(locale);
export function formatNumber(value: number) {
  return integerFormatter.format(value);
}

const percentFormatter = new Intl.NumberFormat(locale, {
  style: "percent",
  maximumFractionDigits: 1,
  signDisplay: "exceptZero",
});
/** Format a ratio (0.12 → "+12 %"). */
export function formatChange(ratio: number) {
  return percentFormatter.format(ratio);
}

const shareFormatter = new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 0 });
/** Format a share of a whole (0.42 → "42 %"). */
export function formatShare(ratio: number) {
  return shareFormatter.format(ratio);
}

const dateFormats = {
  short: { day: "numeric", month: "short" },
  day: { day: "numeric" },
  medium: { day: "numeric", month: "short", year: "numeric" },
  long: { dateStyle: "full" },
  weekday: { weekday: "short" },
  month: { month: "short" },
  monthYear: { month: "long", year: "numeric" },
  time: { hour: "2-digit", minute: "2-digit", hour12: false },
} satisfies Record<string, Intl.DateTimeFormatOptions>;

export type DateFormat = keyof typeof dateFormats;

const dateFormatters = new Map<string, Intl.DateTimeFormat>();

function dateFormatter(format: DateFormat, timeZone: TimeZone) {
  const key = `${timeZone}|${format}`;
  let formatter = dateFormatters.get(key);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat(locale, { ...dateFormats[format], timeZone: intlTimeZone(timeZone) });
    dateFormatters.set(key, formatter);
  }
  return formatter;
}

/** Format an instant on the clock of `timeZone` (the clinic's zone; "UTC" in the demo). */
export function formatDate(value: string | Date, format: DateFormat, timeZone: TimeZone) {
  return dateFormatter(format, timeZone).format(typeof value === "string" ? new Date(value) : value);
}

const calendarDateFormatter = new Intl.DateTimeFormat(locale, {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});
/** Format a date-only value ("1990-05-02"), e.g. a birth date, with no time-zone shift. */
export function formatCalendarDate(isoDate: string) {
  return calendarDateFormatter.format(new Date(`${isoDate}T00:00:00Z`));
}

export function formatTime(value: string | Date, timeZone: TimeZone) {
  return formatDate(value, "time", timeZone);
}

/** Capitalise the first letter (Spanish month / weekday names are lowercase). */
export function capitalize(value: string) {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

export function initials(fullName: string) {
  return fullName
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]!.toUpperCase())
    .join("");
}

const sizeFormatter = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });
/** Human-readable file size (1 536 → "1,5 KB"). */
export function formatBytes(bytes: number) {
  if (bytes < 1024) return `${sizeFormatter.format(bytes)} B`;
  if (bytes < 1024 * 1024) return `${sizeFormatter.format(bytes / 1024)} KB`;
  return `${sizeFormatter.format(bytes / (1024 * 1024))} MB`;
}

/** "1 cobro" / "3 cobros": count with a singular or plural noun. */
export function pluralize(count: number, singular: string, plural = `${singular}s`) {
  return `${formatNumber(count)} ${count === 1 ? singular : plural}`;
}
