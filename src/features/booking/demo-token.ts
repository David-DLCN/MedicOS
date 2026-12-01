/**
 * Demo bookings are not stored: the booking link carries the (non-sensitive)
 * details itself, so the patient can still see the confirmation page.
 */
export interface DemoBooking {
  slug: string;
  typeId: string;
  startsAt: string;
  firstName: string;
}

const PREFIX = "demo-";

export function encodeDemoBooking(booking: DemoBooking) {
  return PREFIX + Buffer.from(JSON.stringify(booking), "utf8").toString("base64url");
}

export function decodeDemoBooking(token: string): DemoBooking | null {
  if (!token.startsWith(PREFIX)) return null;
  try {
    const value = JSON.parse(Buffer.from(token.slice(PREFIX.length), "base64url").toString("utf8"));
    if (
      typeof value?.slug !== "string" ||
      typeof value.typeId !== "string" ||
      typeof value.startsAt !== "string" ||
      Number.isNaN(Date.parse(value.startsAt)) ||
      typeof value.firstName !== "string"
    ) {
      return null;
    }
    return { slug: value.slug, typeId: value.typeId, startsAt: value.startsAt, firstName: value.firstName.slice(0, 80) };
  } catch {
    return null;
  }
}
