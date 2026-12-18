import type { ConsentChannel, ConsentEvent, ConsentTrust, ConsentVerification } from "@/lib/domain/privacy";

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

/** Trust level in short words (ADR 006 §1): "Sin verificar" only for online events. */
export const CONSENT_TRUST_LABEL: Record<ConsentTrust, string> = {
  0: "Previo al registro de avisos",
  1: "En línea sin verificar",
  2: "En línea verificado",
  3: "En consultorio",
};
