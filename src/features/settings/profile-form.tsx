"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { CheckCircle2, Pencil } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { submitWithoutReset } from "@/components/ui/submit-without-reset";
import { Combobox } from "@/components/ui/combobox";
import { PhoneInput } from "@/components/ui/phone-input";
import { ISSUER_TAX_REGIMES, TAX_REGIME_LABEL } from "@/features/invoicing/sat-catalogs";
import { MX_CITY_OPTIONS } from "@/lib/catalogs/mx-locations";
import { SPECIALTY_OPTIONS } from "@/lib/catalogs/medical-specialties";
import { timeZoneLabel } from "@/lib/domain/time-zones";
import type { Clinic, Doctor } from "@/lib/domain/types";
import { capitalize } from "@/lib/format";
import { cn } from "@/lib/utils";
import { updateProfile, type FormState } from "./actions";

const inputClass =
  "mt-1 h-10 w-full rounded-lg border bg-surface px-3 text-sm focus:border-primary focus:outline-2 focus:outline-primary/20 disabled:cursor-default disabled:bg-surface-muted disabled:text-foreground";

function Label({
  label,
  error,
  hint,
  className,
  children,
}: {
  label: string;
  error?: string;
  hint?: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div className={cn("block text-sm font-medium", className)}>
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

/** Controlled text input so values survive the post-action form reset. */
function TextInput({
  name,
  initial,
  invalid,
  disabled,
  className,
  ...rest
}: {
  name: string;
  initial: string;
  invalid?: boolean;
  disabled?: boolean;
} & Omit<React.ComponentProps<"input">, "name" | "defaultValue" | "value">) {
  const [value, setValue] = useState(initial);
  return (
    <input
      name={name}
      value={value}
      onChange={(event) => setValue(event.target.value)}
      disabled={disabled}
      className={cn(inputClass, invalid ? "border-danger" : "border-border", className)}
      {...rest}
    />
  );
}

/** A read-only value that looks like a locked field. */
function LockedValue({ value }: { value: string }) {
  return (
    <p className={cn(inputClass, "flex items-center border-border bg-surface-muted")}>
      {value || <span className="text-subtle">Sin capturar</span>}
    </p>
  );
}

function ProfileFields({
  doctor,
  clinic,
  locked,
  onSaved,
  footer,
}: {
  doctor: Doctor;
  clinic: Clinic;
  locked: boolean;
  onSaved: () => void;
  footer: (state: FormState, pending: boolean) => React.ReactNode;
}) {
  const [state, action, pending] = useActionState<FormState, FormData>(updateProfile, {});
  const errors = state.fields ?? {};
  const [title, setTitle] = useState(doctor.title === "Dra." ? "Dra." : "Dr.");
  const savedRegimeIsValid = (ISSUER_TAX_REGIMES as readonly string[]).includes(doctor.billing.taxRegime);
  const [taxRegime, setTaxRegime] = useState(savedRegimeIsValid ? doctor.billing.taxRegime : "612");

  // Handle each successful save exactly once (the state object stays "ok" afterwards).
  const handled = useRef<FormState | null>(null);
  const onSavedRef = useRef(onSaved);
  onSavedRef.current = onSaved;
  useEffect(() => {
    if (state.ok && handled.current !== state) {
      handled.current = state;
      onSavedRef.current();
    }
  }, [state]);

  return (
    <form action={action} onSubmit={submitWithoutReset(action)} noValidate className="space-y-4">
      <Card>
        <CardHeader title="Datos profesionales" />
        <CardContent>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-[6rem_1fr]">
            <Label label="Título">
              <select
                name="title"
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                disabled={locked}
                className={cn(inputClass, "border-border")}
              >
                <option>Dr.</option>
                <option>Dra.</option>
              </select>
            </Label>
            <Label label="Nombre completo" error={errors.fullName}>
              <TextInput name="fullName" initial={doctor.fullName} invalid={!!errors.fullName} disabled={locked} />
            </Label>
          </div>
          <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Label label="Especialidad" error={errors.specialty}>
              {locked ? (
                <LockedValue value={doctor.specialty} />
              ) : (
                <Combobox
                  name="specialty"
                  options={SPECIALTY_OPTIONS}
                  defaultValue={doctor.specialty}
                  aria-label="Especialidad"
                  invalid={!!errors.specialty}
                />
              )}
            </Label>
            <Label label="Teléfono del consultorio" error={errors.phone}>
              <PhoneInput name="phone" defaultValue={doctor.phone} invalid={!!errors.phone} disabled={locked} />
            </Label>
            <Label label="Correo de la cuenta" hint="Es tu usuario para entrar.">
              <LockedValue value={doctor.email} />
            </Label>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader title="Consultorio" />
        <CardContent>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Label label="Nombre" error={errors.clinicName}>
              <TextInput name="clinicName" initial={clinic.name} invalid={!!errors.clinicName} disabled={locked} />
            </Label>
            <Label label="Ciudad" error={errors.city}>
              {locked ? (
                <LockedValue value={clinic.city} />
              ) : (
                <Combobox
                  name="city"
                  options={MX_CITY_OPTIONS}
                  defaultValue={clinic.city}
                  aria-label="Ciudad"
                  invalid={!!errors.city}
                />
              )}
            </Label>
            <Label label="Zona horaria" hint="Se asigna según tu ciudad; define los horarios de tu agenda.">
              <LockedValue value={capitalize(timeZoneLabel(clinic.timeZone))} />
            </Label>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader
          title="Datos de facturación"
          description="Aparecen en tus recibos y en las facturas CFDI que emites a tus pacientes."
        />
        <CardContent>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Label label="Nombre o razón social" hint="Tal como aparece en tu constancia de situación fiscal.">
              <TextInput name="legalName" initial={doctor.billing.legalName} disabled={locked} />
            </Label>
            <Label label="RFC" error={errors.rfc}>
              <TextInput
                name="rfc"
                initial={doctor.billing.taxId}
                invalid={!!errors.rfc}
                disabled={locked}
                maxLength={13}
                autoCapitalize="characters"
                placeholder={locked ? "" : "13 caracteres"}
                className="uppercase"
              />
            </Label>
            <Label
              label="Régimen fiscal"
              error={errors.taxRegime}
              hint={
                savedRegimeIsValid
                  ? "Como persona física que emite honorarios médicos: 612 o 626 (RESICO)."
                  : "Tu régimen guardado no es válido para honorarios médicos: elige 612 o 626 y guarda."
              }
            >
              <select
                name="taxRegime"
                value={taxRegime}
                onChange={(event) => setTaxRegime(event.target.value)}
                disabled={locked}
                className={cn(inputClass, savedRegimeIsValid ? "border-border" : "border-danger")}
              >
                {ISSUER_TAX_REGIMES.map((code) => (
                  <option key={code} value={code}>
                    {TAX_REGIME_LABEL[code]}
                  </option>
                ))}
              </select>
            </Label>
            <Label label="Código postal fiscal" error={errors.postalCode}>
              <TextInput
                name="postalCode"
                initial={doctor.billing.postalCode}
                invalid={!!errors.postalCode}
                disabled={locked}
                inputMode="numeric"
                maxLength={5}
              />
            </Label>
            <Label label="Cédula profesional" error={errors.licenseNumber} hint="7 u 8 dígitos, como aparece en la SEP.">
              <TextInput
                name="licenseNumber"
                initial={doctor.billing.licenseNumber.replace(/^DEMO-/, "")}
                invalid={!!errors.licenseNumber}
                disabled={locked}
                inputMode="numeric"
                maxLength={8}
              />
            </Label>
            <Label label="Dirección fiscal" className="sm:col-span-2">
              <TextInput name="address" initial={doctor.billing.address} disabled={locked} />
            </Label>
          </div>
        </CardContent>
      </Card>

      {footer(state, pending)}
    </form>
  );
}

/**
 * Profile is locked by default ("view" mode). "Editar" unlocks it; "Guardar
 * cambios" saves and locks it again; "Cancelar" discards what was typed.
 */
export function ProfileForm({
  doctor,
  clinic,
  editable,
}: {
  doctor: Doctor;
  clinic: Clinic;
  /** False in the demo: the profile can be viewed but never edited. */
  editable: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const [saved, setSaved] = useState(false);
  // Remounting the fields resets everything the doctor typed (Cancel) or
  // reloads the saved values (after saving).
  const [version, setVersion] = useState(0);

  const startEditing = () => {
    setSaved(false);
    setEditing(true);
  };
  const cancel = () => {
    setEditing(false);
    setVersion((v) => v + 1);
  };

  return (
    <ProfileFields
      key={version}
      doctor={doctor}
      clinic={clinic}
      locked={!editing}
      onSaved={() => {
        setEditing(false);
        setSaved(true);
      }}
      footer={(state, pending) => (
        <div className="flex flex-wrap items-center justify-end gap-3">
          {saved && !editing ? (
            <p role="status" className="mr-auto flex items-center gap-1.5 text-sm text-primary">
              <CheckCircle2 className="size-4" aria-hidden /> Cambios guardados.
            </p>
          ) : null}
          {editing && state.error ? (
            <p role="alert" className="mr-auto text-sm text-danger">
              {state.error}
            </p>
          ) : null}
          {editing ? (
            <>
              <Button type="button" variant="secondary" onClick={cancel} disabled={pending}>
                Cancelar
              </Button>
              <Button type="submit" disabled={pending}>
                {pending ? "Guardando…" : "Guardar cambios"}
              </Button>
            </>
          ) : (
            <Button type="button" onClick={startEditing} disabled={!editable}>
              <Pencil className="size-4" aria-hidden /> Editar perfil
            </Button>
          )}
        </div>
      )}
    />
  );
}
