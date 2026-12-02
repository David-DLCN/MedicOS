"use client";

import { useActionState, useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { requestPasswordReset, signIn, signUp, type AuthState } from "./actions";

const inputClass =
  "mt-1 h-10 w-full rounded-lg border border-border bg-surface px-3 text-sm focus:border-primary focus:outline-2 focus:outline-primary/20";

type Mode = "signin" | "signup" | "reset";

export function LoginForm({ next, initialMode = "signin" }: { next: string; initialMode?: "signin" | "signup" }) {
  const [mode, setMode] = useState<Mode>(initialMode);
  // Controlled so the e-mail survives switching modes and React 19's form reset after an action.
  const [email, setEmail] = useState("");
  const [signInState, signInAction, signingIn] = useActionState<AuthState, FormData>(signIn, {});
  const [signUpState, signUpAction, signingUp] = useActionState<AuthState, FormData>(signUp, {});
  const [resetState, resetAction, resetting] = useActionState<AuthState, FormData>(requestPasswordReset, {});
  const state = mode === "signin" ? signInState : mode === "signup" ? signUpState : resetState;
  const action = mode === "signin" ? signInAction : mode === "signup" ? signUpAction : resetAction;
  const pending = signingIn || signingUp || resetting;

  const submitLabel = pending
    ? "Un momento…"
    : mode === "signin"
      ? "Entrar"
      : mode === "signup"
        ? "Crear mi cuenta"
        : "Enviarme el enlace";

  return (
    <div>
      {mode === "reset" ? (
        <div className="mb-6">
          <h2 className="text-base font-semibold">Recupera tu contraseña</h2>
          <p className="mt-1 text-sm text-muted">Te enviaremos un enlace para crear una nueva.</p>
        </div>
      ) : (
        <div role="tablist" aria-label="Acceso" className="mb-6 grid grid-cols-2 rounded-lg bg-surface-muted p-1">
          {(
            [
              ["signin", "Iniciar sesión"],
              ["signup", "Crear cuenta"],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              role="tab"
              aria-selected={mode === value}
              onClick={() => setMode(value)}
              className={cn(
                "rounded-md py-1.5 text-sm font-medium transition-colors",
                mode === value ? "bg-surface text-foreground shadow-sm" : "text-muted hover:text-foreground",
              )}
            >
              {label}
            </button>
          ))}
        </div>
      )}

      <form key={mode} action={action} className="space-y-4">
        <input type="hidden" name="next" value={next} />
        <label className="block text-sm font-medium">
          Correo electrónico
          <input
            name="email"
            type="email"
            required
            autoComplete="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            className={inputClass}
          />
        </label>

        {mode !== "reset" ? (
          <div>
            <label className="block text-sm font-medium">
              Contraseña
              <input
                name="password"
                type="password"
                required
                minLength={mode === "signup" ? 8 : undefined}
                autoComplete={mode === "signin" ? "current-password" : "new-password"}
                className={inputClass}
              />
            </label>
            {mode === "signup" ? (
              <span className="mt-1 block text-xs text-subtle">Mínimo 8 caracteres.</span>
            ) : (
              <button
                type="button"
                onClick={() => setMode("reset")}
                className="mt-1.5 text-xs font-medium text-primary hover:underline"
              >
                ¿Olvidaste tu contraseña?
              </button>
            )}
          </div>
        ) : null}

        {state.error ? (
          <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
            {state.error}
          </p>
        ) : null}
        {state.message ? (
          <p role="status" className="rounded-lg bg-primary-soft px-3 py-2 text-sm text-primary">
            {state.message}
          </p>
        ) : null}

        <Button type="submit" disabled={pending} className="h-10 w-full">
          {submitLabel}
        </Button>

        {mode === "reset" ? (
          <button
            type="button"
            onClick={() => setMode("signin")}
            className="w-full text-center text-sm text-muted hover:text-foreground"
          >
            Volver a iniciar sesión
          </button>
        ) : null}
      </form>
    </div>
  );
}
