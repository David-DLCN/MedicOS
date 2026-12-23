"use client";

import { useActionState, useState } from "react";
import { Info } from "lucide-react";
import { Button } from "@/components/ui/button";
import { submitWithoutReset } from "@/components/ui/submit-without-reset";
import { revokePrivacyConsent, type ConsentActionState } from "./actions";

/** "Registrar revocación" with a required confirmation (ADR 006 §4, T-031). Only a record: nothing is deleted. */
export function RevokeConsentForm({ patientId }: { patientId: string }) {
  const [state, action, pending] = useActionState<ConsentActionState, FormData>(revokePrivacyConsent, {});
  const [open, setOpen] = useState(false);

  return (
    <div className="mt-4 border-t border-border pt-3">
      {state.ok ? (
        <p role="status" className="text-sm font-medium">
          Revocación registrada.
        </p>
      ) : open ? (
        <form action={action} onSubmit={submitWithoutReset(action)} className="space-y-3">
          <input type="hidden" name="patientId" value={patientId} />
          <p id={`revoke-help-${patientId}`} className="text-sm text-muted">
            Se <strong className="font-semibold text-foreground">registra</strong> que el paciente revocó su consentimiento.
            No se borra nada y <strong className="font-semibold text-foreground">no se puede deshacer</strong> desde el panel por
            ahora.
          </p>
          <label className="flex min-h-11 items-start gap-2 text-sm">
            <input
              type="checkbox"
              name="confirmed"
              required
              aria-describedby={`revoke-help-${patientId}`}
              className="mt-0.5 size-5 shrink-0 accent-primary"
            />
            <span>Confirmo que el paciente lo pidió.</span>
          </label>
          {state.error ? (
            <p role="alert" className="flex items-start gap-2 text-sm text-danger">
              <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
              {state.error}
            </p>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" variant="secondary" disabled={pending} className="min-h-11">
              Registrar revocación
            </Button>
            <Button type="button" variant="ghost" onClick={() => setOpen(false)} className="min-h-11">
              Cancelar
            </Button>
          </div>
        </form>
      ) : (
        <Button type="button" variant="secondary" onClick={() => setOpen(true)} className="min-h-11">
          Registrar revocación
        </Button>
      )}
    </div>
  );
}
