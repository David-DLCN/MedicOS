"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Info, UserPlus } from "lucide-react";
import { Button, ButtonLink } from "@/components/ui/button";
import { PhoneInput } from "@/components/ui/phone-input";
import type { PersonField } from "@/lib/domain/booking-input";
import { MAX_DUPLICATE_CANDIDATES } from "@/lib/domain/patient-input";
import type { TimeZone } from "@/lib/domain/time-zones";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { createPatientAction, type NewPatientFormState } from "./actions";

const inputClass =
  "mt-1 h-11 w-full rounded-lg border bg-surface px-3 text-sm focus:border-primary focus:outline-2 focus:outline-primary/20";

const DEMO_MESSAGE = "Es una demostración: la ficha no se guardó.";

/** The query returns at most MAX_DUPLICATE_CANDIDATES: at the limit there may be more. */
function duplicatesTitle(count: number): string {
  const match = "con este celular y fecha de nacimiento";
  if (count >= MAX_DUPLICATE_CANDIDATES)
    return `Hay al menos ${MAX_DUPLICATE_CANDIDATES} fichas ${match}. Se muestran las más recientes.`;
  return `Ya hay ${count} ${count === 1 ? "ficha" : "fichas"} ${match}.`;
}

function FormField({
  id,
  label,
  optional,
  error,
  hint,
  children,
}: {
  id: string;
  label: string;
  optional?: boolean;
  error?: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-medium">
        {label}
        {optional ? (
          <span className="font-normal text-subtle"> (opcional)</span>
        ) : null}
      </label>
      {children}
      {error ? (
        <p id={`${id}-error`} className="mt-1 text-xs text-danger">
          {error}
        </p>
      ) : hint ? (
        <p id={`${id}-hint`} className="mt-1 text-xs text-subtle">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

/** Manual patient creation (T-032). The record is created without privacy consent. */
export function NewPatientForm({
  timeZone,
  today,
}: {
  timeZone: TimeZone;
  today: string;
}) {
  const [state, action, pending] = useActionState<
    NewPatientFormState,
    FormData
  >(createPatientAction, {});
  const [dismissed, setDismissed] = useState<NewPatientFormState | null>(null);
  const fields = state.fields ?? {};
  const values: Partial<Record<PersonField, string>> = state.values ?? {};
  const duplicates =
    state.duplicates && dismissed !== state ? state.duplicates : [];
  const noticeRef = useRef<HTMLDivElement>(null);
  const firstRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (duplicates.length > 0) noticeRef.current?.focus();
  }, [state]); // eslint-disable-line react-hooks/exhaustive-deps

  const describe = (field: PersonField) =>
    fields[field] ? `${field}-error` : undefined;

  return (
    <form action={action} noValidate className="max-w-xl space-y-5">
      {state.error ? (
        <p
          role="alert"
          className="rounded-lg border border-danger bg-danger-soft px-3 py-2 text-sm text-danger"
        >
          {state.error}
        </p>
      ) : null}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <FormField id="firstName" label="Nombre" error={fields.firstName}>
          <input
            ref={firstRef}
            id="firstName"
            name="firstName"
            type="text"
            autoComplete="off"
            required
            defaultValue={values.firstName ?? ""}
            aria-invalid={fields.firstName ? true : undefined}
            aria-describedby={describe("firstName")}
            className={cn(
              inputClass,
              fields.firstName ? "border-danger" : "border-border",
            )}
          />
        </FormField>
        <FormField id="lastName" label="Apellidos" error={fields.lastName}>
          <input
            id="lastName"
            name="lastName"
            type="text"
            autoComplete="off"
            required
            defaultValue={values.lastName ?? ""}
            aria-invalid={fields.lastName ? true : undefined}
            aria-describedby={describe("lastName")}
            className={cn(
              inputClass,
              fields.lastName ? "border-danger" : "border-border",
            )}
          />
        </FormField>
      </div>

      <FormField
        id="birthDate"
        label="Fecha de nacimiento"
        error={fields.birthDate}
      >
        <input
          id="birthDate"
          name="birthDate"
          type="date"
          required
          max={today}
          defaultValue={values.birthDate ?? ""}
          aria-invalid={fields.birthDate ? true : undefined}
          aria-describedby={describe("birthDate")}
          className={cn(
            inputClass,
            "sm:max-w-56",
            fields.birthDate ? "border-danger" : "border-border",
          )}
        />
      </FormField>

      <FormField id="phone" label="Celular" error={fields.phone}>
        <PhoneInput
          id="phone"
          name="phone"
          required
          defaultValue={values.phone ?? ""}
          invalid={!!fields.phone}
          describedBy={fields.phone ? "phone-error" : undefined}
        />
      </FormField>

      <FormField
        id="email"
        label="Correo electrónico"
        optional
        error={fields.email}
      >
        <input
          id="email"
          name="email"
          type="email"
          autoComplete="off"
          defaultValue={values.email ?? ""}
          aria-invalid={fields.email ? true : undefined}
          aria-describedby={describe("email")}
          className={cn(
            inputClass,
            fields.email ? "border-danger" : "border-border",
          )}
        />
      </FormField>

      {duplicates.length > 0 ? (
        <div
          ref={noticeRef}
          tabIndex={-1}
          role="region"
          aria-label="Posible ficha repetida"
          className="rounded-lg border border-info-border bg-info-soft p-4 text-info focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
        >
          <p
            id="duplicate-title"
            className="flex items-start gap-2 text-sm font-medium"
          >
            <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
            {duplicatesTitle(duplicates.length)}
          </p>
          <ul className="mt-2 space-y-1 pl-6 text-sm">
            {duplicates.map((candidate) => (
              <li key={candidate.id}>
                <Link
                  href={`/patients/${candidate.id}`}
                  className="font-medium underline"
                >
                  {candidate.firstName} {candidate.lastName}
                </Link>
                <span className="text-muted">
                  {" "}
                  · creada el{" "}
                  {formatDate(candidate.createdAt, "medium", timeZone)}
                </span>
              </li>
            ))}
          </ul>
          <p className="mt-2 pl-6 text-sm text-muted">
            Si es otra persona, puedes crear la ficha de todos modos.
          </p>
          {duplicates.map((candidate) => (
            <input
              key={candidate.id}
              type="hidden"
              name="acknowledged"
              value={candidate.id}
            />
          ))}
          <div className="mt-3 pl-6">
            <Button
              type="button"
              variant="ghost"
              className="min-h-11"
              onClick={() => {
                setDismissed(state);
                firstRef.current?.focus();
              }}
            >
              Revisar datos
            </Button>
          </div>
        </div>
      ) : null}

      {state.demo ? (
        <p
          role="status"
          className="flex items-start gap-2 rounded-lg border border-info-border bg-info-soft px-3 py-2 text-sm text-info"
        >
          <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
          {DEMO_MESSAGE}
        </p>
      ) : null}

      <p className="text-sm text-muted">
        La ficha se crea{" "}
        <strong className="font-semibold text-foreground">
          sin consentimiento de privacidad registrado
        </strong>
        .
      </p>

      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" disabled={pending} className="min-h-11">
          <UserPlus className="size-4" aria-hidden />
          {duplicates.length > 0 ? "Crear de todos modos" : "Crear ficha"}
        </Button>
        <ButtonLink href="/patients" variant="ghost" className="min-h-11">
          Cancelar
        </ButtonLink>
      </div>
    </form>
  );
}
