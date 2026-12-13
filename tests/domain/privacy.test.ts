import { describe, expect, it } from "vitest";
import {
  currentConsent,
  noticeVersionLabel,
  sortConsents,
  type PrivacyConsent,
} from "@/lib/domain/privacy";

function consent(id: string, occurredAt: string, event: PrivacyConsent["event"]): PrivacyConsent {
  return {
    id,
    patientId: "p1",
    appointmentId: null,
    event,
    occurredAt,
    noticeVersion: "legacy",
    channel: "online_booking",
    verification: "unverified",
  };
}

describe("sortConsents", () => {
  it("orders newest first and breaks ties by id desc without mutating", () => {
    const input = [
      consent("a", "2026-01-01T00:00:00Z", "granted"),
      consent("c", "2026-02-01T00:00:00Z", "granted"),
      consent("b", "2026-02-01T00:00:00Z", "revoked"),
    ];
    expect(sortConsents(input).map((e) => e.id)).toEqual(["c", "b", "a"]);
    expect(input.map((e) => e.id)).toEqual(["a", "c", "b"]);
  });
});

describe("currentConsent", () => {
  it("is null when empty or the latest is revoked", () => {
    expect(currentConsent([])).toBeNull();
    expect(currentConsent([consent("a", "2026-01-01T00:00:00Z", "revoked")])).toBeNull();
    expect(
      currentConsent([
        consent("a", "2026-01-01T00:00:00Z", "granted"),
        consent("b", "2026-02-01T00:00:00Z", "revoked"),
      ]),
    ).toBeNull();
  });
  it("returns the granted event after a revocation", () => {
    const granted = consent("c", "2026-03-01T00:00:00Z", "granted");
    expect(currentConsent([consent("b", "2026-02-01T00:00:00Z", "revoked"), granted])).toBe(granted);
  });
  it("breaks a date tie by id", () => {
    const t = "2026-02-01T00:00:00Z";
    expect(currentConsent([consent("1", t, "revoked"), consent("2", t, "granted")])?.id).toBe("2");
    expect(currentConsent([consent("1", t, "granted"), consent("2", t, "revoked")])).toBeNull();
  });
});

describe("noticeVersionLabel", () => {
  it("labels months, legacy, revisions and unknown formats", () => {
    expect(noticeVersionLabel("2026-12")).toBe("diciembre de 2026");
    expect(noticeVersionLabel("2027-03")).toBe("marzo de 2027");
    expect(noticeVersionLabel("legacy")).toBe("anterior a diciembre de 2026");
    expect(noticeVersionLabel("2026-12-2")).toBe("diciembre de 2026 (revisión 2)");
    expect(noticeVersionLabel("2026-13")).toBe("2026-13");
    expect(noticeVersionLabel("otra cosa")).toBe("otra cosa");
  });
});
