"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { updatePassword, type AuthState } from "./actions";

const inputClass =
  "mt-1 h-10 w-full rounded-lg border border-border bg-surface px-3 text-sm focus:border-primary focus:outline-2 focus:outline-primary/20";

export function NewPasswordForm() {
  const [state, action, pending] = useActionState<AuthState, FormData>(updatePassword, {});

  return (
    <form action={action} className="space-y-4">
      <label className="block text-sm font-medium">
        Contraseña nueva
        <input name="password" type="password" required minLength={8} autoComplete="new-password" className={inputClass} />
        <span className="mt-1 block text-xs font-normal text-subtle">Mínimo 8 caracteres.</span>
      </label>
      <label className="block text-sm font-medium">
        Repítela
        <input name="confirm" type="password" required minLength={8} autoComplete="new-password" className={inputClass} />
      </label>

      {state.error ? (
        <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
          {state.error}
        </p>
      ) : null}

      <Button type="submit" disabled={pending} className="h-10 w-full">
        {pending ? "Un momento…" : "Guardar y entrar"}
      </Button>
    </form>
  );
}
