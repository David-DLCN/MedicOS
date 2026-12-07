/**
 * Reads the "rate_limited" error raised by the public link functions
 * (booking_view, self_invoice_context, cancel_booking; ADR 003). The wait in
 * seconds comes in `details`. Pure (no server-only) so it can be tested.
 */

/** Upper bound for the wait: the window is 10 minutes. */
const MAX_WAIT_SECONDS = 600;

/** Seconds to wait (1 to 600) if the error is "rate_limited"; otherwise null. */
export function rateLimitSeconds(error: { message: string; details?: string | null } | null): number | null {
  if (!error || error.message.trim() !== "rate_limited") return null;
  const seconds = Number.parseInt(String(error.details ?? "").trim(), 10);
  // Missing, non-numeric, zero or negative: still paused, wait the minimum.
  if (!Number.isFinite(seconds) || seconds < 1) return 1;
  return Math.min(seconds, MAX_WAIT_SECONDS);
}
