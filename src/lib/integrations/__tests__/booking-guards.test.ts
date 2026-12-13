import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { getBookingGuards } from "../booking-guards";

describe("getBookingGuards (no-op adapters)", () => {
  it("lets every visitor pass the human check, with or without an answer", async () => {
    const { humanCheck } = getBookingGuards();
    expect(humanCheck.provider).toBe("none");
    expect(humanCheck.formField).toBeNull();
    expect(await humanCheck.verify(null)).toEqual({ ok: true });
    expect(await humanCheck.verify("anything")).toEqual({ ok: true });
  });

  it("does not require phone verification", async () => {
    const { phoneVerifier } = getBookingGuards();
    expect(phoneVerifier.provider).toBe("none");
    expect(await phoneVerifier.start({ bookingToken: "t", phone: "+525512345678" })).toEqual({
      status: "not_required",
    });
  });
});
