import type { ConsentChannel, ConsentEvent, ConsentVerification } from "@/lib/domain/privacy";

export const CONSENT_CHANNEL: Record<ConsentChannel, string> = {
  online_booking: "Reserva en línea",
  in_clinic: "En consultorio",
};

export const CONSENT_VERIFICATION: Record<ConsentVerification, string> = {
  unverified: "Sin verificar",
  verified: "Verificado",
};

export const CONSENT_EVENT: Record<ConsentEvent, string> = {
  granted: "Aceptó",
  revoked: "Revocó",
};
