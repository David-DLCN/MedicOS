"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useActionState, useEffect, useId, useRef, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { submitWithoutReset } from "@/components/ui/submit-without-reset";
import { PhoneInput } from "@/components/ui/phone-input";
import { cn } from "@/lib/utils";
import { bookAppointment, type BookingFormState } from "./actions";
import { BOOKING_ERRORS } from "./booking-errors";
import { BOOKING_HONEYPOT_FIELD, BOOKING_STAMP_FIELD } from "./form-fields";

const inputClass =
  "mt-1 h-11 w-full rounded-lg border bg-surface px-3 text-base sm:text-sm focus:border-primary focus:outline-2 focus:outline-primary/20";

interface FieldProps {
  id: string;
  "aria-invalid"?: true;
  "aria-describedby"?: string;
}

/** Label, control, then the error (or a hint) tied to the control for screen readers. */
function Field({
  label,
  hint,
  error,
  children,
}: {
  label: string;
  hint?: string;
  error?: string;
  children: (props: FieldProps) => React.ReactNode;
}) {
  const id = useId();
  const noteId = `${id}-note`;
  return (
    <div className="text-sm">
      <label htmlFor={id} className="block font-medium">
        {label}
      </label>
      {children({
        id,
        "aria-invalid": error ? true : undefined,
        "aria-describedby": error || hint ? noteId : undefined,
      })}
      {error ? (
        <span id={noteId} className="mt-1 block text-xs text-danger">
          {error}
        </span>
      ) : hint ? (
        <span id={noteId} className="mt-1 block text-xs text-subtle">
          {hint}
        </span>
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
  stamp,
}: {
  slug: string;
  typeId: string;
  startsAt: string;
  /** "YYYY-MM-DD", upper bound for the birth date. */
  today: string;
  /** Signed form stamp from `getBookingFormStamp` (ADR 004); fresh on every page request. */
  stamp: string;
}) {
  const router = useRouter();
  const [refreshing, startRefresh] = useTransition();
  const [state, action, pending] = useActionState<BookingFormState, FormData>(bookAppointment, {});
  const errors = state.fields ?? {};
  const firstName = useField();
  const lastName = useField();
  const birthDate = useField();
  const email = useField();
  const [consent, setConsent] = useState(false);
  const consentNote = useId();
  const formRef = useRef<HTMLFormElement>(null);

  // After a failed submit, take the patient to the first field to fix.
  useEffect(() => {
    if (!state.error) return;
    const target =
      formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]') ??
      formRef.current?.querySelector<HTMLElement>('[role="alert"]');
    target?.focus();
  }, [state]);

  return (
    <form ref={formRef} action={action} onSubmit={submitWithoutReset(action)} noValidate className="space-y-4">
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="typeId" value={typeId} />
      <input type="hidden" name="startsAt" value={startsAt} />
      <input type="hidden" name={BOOKING_STAMP_FIELD} value={stamp} />
      {/* Honeypot (ADR 004 section 4): off-screen, out of the tab order and hidden from screen readers. */}
      <div aria-hidden="true" className="pointer-events-none absolute -left-[10000px] top-auto size-px overflow-hidden">
        <input type="text" name={BOOKING_HONEYPOT_FIELD} tabIndex={-1} autoComplete="off" defaultValue="" />
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label="Nombre(s)" error={errors.firstName}>
          {(field) => (
            <input
              {...field}
              name="firstName"
              autoComplete="given-name"
              {...firstName}
              className={cn(inputClass, errors.firstName ? "border-danger" : "border-border")}
            />
          )}
        </Field>
        <Field label="Apellidos" error={errors.lastName}>
          {(field) => (
            <input
              {...field}
              name="lastName"
              autoComplete="family-name"
              {...lastName}
              className={cn(inputClass, errors.lastName ? "border-danger" : "border-border")}
            />
          )}
        </Field>
        <Field label="Fecha de nacimiento" hint="De quien va a la consulta." error={errors.birthDate}>
          {(field) => (
            <input
              {...field}
              name="birthDate"
              type="date"
              min="1900-01-01"
              max={today}
              autoComplete="bday"
              {...birthDate}
              className={cn(inputClass, errors.birthDate ? "border-danger" : "border-border")}
            />
          )}
        </Field>
        <Field label="Celular" hint="Para confirmar y recordarte tu cita." error={errors.phone}>
          {(field) => (
            <PhoneInput name="phone" id={field.id} describedBy={field["aria-describedby"]} invalid={!!errors.phone} />
          )}
        </Field>
        <Field label="Correo (opcional)" error={errors.email}>
          {(field) => (
            <input
              {...field}
              name="email"
              type="email"
              autoComplete="email"
              {...email}
              className={cn(inputClass, errors.email ? "border-danger" : "border-border")}
            />
          )}
        </Field>
      </div>

      <div>
        <label className="flex items-start gap-3 text-sm">
          <input
            type="checkbox"
            name="consent"
            checked={consent}
            onChange={(event) => setConsent(event.target.checked)}
            aria-invalid={errors.consent ? true : undefined}
            aria-describedby={errors.consent ? consentNote : undefined}
            className="mt-0.5 size-4 shrink-0 accent-primary"
          />
          <span>
            Leí el{" "}
            <Link href="/privacidad" target="_blank" className="font-medium text-primary hover:underline">
              aviso de privacidad
            </Link>{" "}
            y acepto que el médico use mis datos para agendar y recordarme mi cita, y que trate mis{" "}
            <strong className="font-semibold">datos de salud</strong> para atenderme en la consulta.
          </span>
        </label>
        {errors.consent ? (
          <p id={consentNote} className="mt-1 text-xs text-danger">
            {errors.consent}
          </p>
        ) : null}
      </div>

      {state.error ? (
        <div role="alert" tabIndex={-1} className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
          {state.error}
          {state.slotTaken ? (
            <>
              {" "}
              <Link href={`/medicos/${slug}?tipo=${encodeURIComponent(typeId)}`} className="font-medium underline">
                Elegir otro horario
              </Link>
            </>
          ) : null}
          {state.error === BOOKING_ERRORS.form_expired || state.error === BOOKING_ERRORS.notice_version_invalid ? (
            <>
              {" "}
              <button
                type="button"
                disabled={refreshing}
                onClick={() => startRefresh(() => router.refresh())}
                className="inline-flex min-h-11 items-center font-medium underline"
              >
                {refreshing ? "Actualizando…" : "Actualizar y reintentar"}
              </button>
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
