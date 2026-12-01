"use client";

import { useActionState, useState } from "react";
import { Button } from "@/components/ui/button";
import { cancelBooking, type CancelState } from "./actions";

/** Two-step cancel so a stray tap does not cancel the appointment. */
export function CancelBooking({ token }: { token: string }) {
  const [confirming, setConfirming] = useState(false);
  const [state, action, pending] = useActionState<CancelState, FormData>(cancelBooking, {});

  if (state.message) {
    return <p className="rounded-lg bg-info-soft px-3 py-2 text-sm text-info">{state.message}</p>;
  }

  return (
    <div>
      {confirming ? (
        <form action={action} className="rounded-lg border border-border p-4">
          <input type="hidden" name="token" value={token} />
          <p className="text-sm font-medium">¿Cancelar tu cita?</p>
          <p className="mt-1 text-sm text-muted">El horario quedará libre para otro paciente.</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button type="submit" variant="secondary" disabled={pending} className="text-danger">
              {pending ? "Cancelando…" : "Sí, cancelar"}
            </Button>
            <Button type="button" variant="ghost" onClick={() => setConfirming(false)} disabled={pending}>
              No, conservarla
            </Button>
          </div>
        </form>
      ) : (
        <Button type="button" variant="ghost" onClick={() => setConfirming(true)} className="text-danger">
          Cancelar cita
        </Button>
      )}
      {state.error ? (
        <p role="alert" className="mt-2 text-sm text-danger">
          {state.error}
        </p>
      ) : null}
    </div>
  );
}
