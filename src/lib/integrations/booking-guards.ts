import "server-only";

/**
 * Extension point for the public booking form (ADR 004 §6): human check (captcha) and phone
 * verification. Today both are no-op adapters: no accounts, no keys, no network calls, and no
 * environment variables. Real providers (T-028, T-029) plug in behind these interfaces; the app
 * never imports a provider SDK outside its adapter.
 */

export type HumanCheckResult = { ok: true } | { ok: false; reason: "missing" | "failed" | "unavailable" };

export interface HumanCheck {
  /** "none" today; a real provider once the product owner creates the account (T-028). */
  readonly provider: "none";
  /** Form field holding the widget's answer; null when there is no widget. */
  readonly formField: string | null;
  verify(answer: string | null): Promise<HumanCheckResult>;
}

export type PhoneCheckStart =
  | { status: "not_required" }
  | { status: "code_sent"; expiresAt: string }
  | { status: "unavailable" };

export interface PhoneVerifier {
  /** "none" today; "whatsapp" with T-013 (T-029). */
  readonly provider: "none";
  start(input: { bookingToken: string; phone: string }): Promise<PhoneCheckStart>;
}

export interface BookingGuards {
  humanCheck: HumanCheck;
  phoneVerifier: PhoneVerifier;
}

/** No-op: every visitor passes. */
export const noopHumanCheck: HumanCheck = {
  provider: "none",
  formField: null,
  async verify() {
    return { ok: true };
  },
};

/** No-op: the phone is not verified; the booking proceeds as before. */
export const noopPhoneVerifier: PhoneVerifier = {
  provider: "none",
  async start() {
    return { status: "not_required" };
  },
};

/** Same adapters in demo and live mode until a provider is configured. */
export function getBookingGuards(): BookingGuards {
  return { humanCheck: noopHumanCheck, phoneVerifier: noopPhoneVerifier };
}
