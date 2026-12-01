"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import { Button } from "@/components/ui/button";
import { PhoneInput } from "@/components/ui/phone-input";
import { cn } from "@/lib/utils";
import { bookAppointment, type BookingFormState } from "./actions";

const inputClass =
  "mt-1 h-11 w-full rounded-lg border bg-surface px-3 text-base sm:text-sm focus:border-primary focus:outline-2 focus:outline-primary/20";

function Field({
  label,
  hint,
  error,
  children,
}: {
  label: string;
  hint?: string;
  error?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="block text-sm font-medium">
      {label}
      {children}
      {error ? (
        <span className="mt-1 block text-xs font-normal text-danger">{error}</span>
      ) : hint ? (
        <span className="mt-1 block text-xs font-normal text-subtle">{hint}</span>
      ) : null}
    </div>
  );
}

/** Controlled so what the patient typed survives an error (React 19 resets forms after actions). */
function useField(initial = "") {
  const [value, setValue] = useState(initial);
  return { value, onChange: (event: React.ChangeEvent<HTMLInputElement>) => setValue(event.target.value) };
}

export function BookingForm({
  slug,
  typeId,
  startsAt,
  today,
}: {
  slug: string;
  typeId: string;
  startsAt: string;
  /** "YYYY-MM-DD", upper bound for the birth date. */
  today: string;
}) {
  const [state, action, pending] = useActionState<BookingFormState, FormData>(bookAppointment, {});
  const errors = state.fields ?? {};
  const firstName = useField();
  const lastName = useField();
  const birthDate = useField();
  const email = useField();
  const [consent, setConsent] = useState(false);

  return (
    <form action={action} noValidate className="space-y-4">
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="typeId" value={typeId} />
      <input type="hidden" name="startsAt" value={startsAt} />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label="Nombre(s)" error={errors.firstName}>
          <input
            name="firstName"
            autoComplete="given-name"
            {...firstName}
            className={cn(inputClass, errors.firstName ? "border-danger" : "border-border")}
          />
        </Field>
        <Field label="Apellidos" error={errors.lastName}>
          <input
            name="lastName"
            autoComplete="family-name"
            {...lastName}
            className={cn(inputClass, errors.lastName ? "border-danger" : "border-border")}
          />
        </Field>
        <Field label="Fecha de nacimiento" hint="De quien va a la consulta." error={errors.birthDate}>
          <input
            name="birthDate"
            type="date"
            min="1900-01-01"
            max={today}
            autoComplete="bday"
            {...birthDate}
            className={cn(inputClass, errors.birthDate ? "border-danger" : "border-border")}
          />
        </Field>
        <Field label="Celular" hint="Para confirmar y recordarte tu cita." error={errors.phone}>
          <PhoneInput name="phone" invalid={!!errors.phone} />
        </Field>
        <Field label="Correo (opcional)" error={errors.email}>
          <input
            name="email"
            type="email"
            autoComplete="email"
            {...email}
            className={cn(inputClass, errors.email ? "border-danger" : "border-border")}
          />
        </Field>
      </div>

      <div>
        <label className="flex items-start gap-3 text-sm">
          <input
            type="checkbox"
            name="consent"
            checked={consent}
            onChange={(event) => setConsent(event.target.checked)}
            className="mt-0.5 size-4 shrink-0 accent-primary"
          />
          <span>
            Acepto el{" "}
            <Link href="/privacidad" target="_blank" className="font-medium text-primary hover:underline">
              aviso de privacidad
            </Link>{" "}
            y autorizo que el médico use estos datos para atender y recordarme mi cita.
          </span>
        </label>
        {errors.consent ? <p className="mt-1 text-xs text-danger">{errors.consent}</p> : null}
      </div>

      {state.error ? (
        <div role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
          {state.error}
          {state.slotTaken ? (
            <>
              {" "}
              <Link href={`/medicos/${slug}?tipo=${encodeURIComponent(typeId)}`} className="font-medium underline">
                Elegir otro horario
              </Link>
            </>
          ) : null}
        </div>
      ) : null}

      <Button type="submit" disabled={pending} className="h-11 w-full text-base">
        {pending ? "Agendando…" : "Confirmar cita"}
      </Button>
    </form>
  );
}
