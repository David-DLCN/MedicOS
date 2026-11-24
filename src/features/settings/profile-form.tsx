"use client";

import { useActionState, useState } from "react";
import { CheckCircle2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Combobox } from "@/components/ui/combobox";
import { PhoneInput } from "@/components/ui/phone-input";
import { TAX_REGIME_LABEL } from "@/features/invoicing/sat-catalogs";
import { MX_CITY_OPTIONS } from "@/lib/catalogs/mx-locations";
import { SPECIALTY_OPTIONS } from "@/lib/catalogs/medical-specialties";
import type { Clinic, Doctor } from "@/lib/domain/types";
import { cn } from "@/lib/utils";
import { updateProfile, type FormState } from "./actions";

const inputClass =
  "mt-1 h-10 w-full rounded-lg border bg-surface px-3 text-sm focus:border-primary focus:outline-2 focus:outline-primary/20 disabled:bg-surface-muted disabled:text-muted";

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
      className={cn(inputClass, invalid ? "border-danger" : "border-border")}
      {...rest}
    />
  );
}

export function ProfileForm({
  doctor,
  clinic,
  editable,
}: {
  doctor: Doctor;
  clinic: Clinic;
  /** False in the demo: fields are shown but cannot be saved. */
  editable: boolean;
}) {
  const [state, action, pending] = useActionState<FormState, FormData>(updateProfile, {});
  const errors = state.fields ?? {};
  const [title, setTitle] = useState(doctor.title === "Dra." ? "Dra." : "Dr.");
  const [taxRegime, setTaxRegime] = useState(doctor.billing.taxRegime || "612");
  const disabled = !editable;

  return (
    <form action={action} noValidate className="space-y-4">
      <Card>
        <CardHeader title="Datos profesionales" />
        <CardContent>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-[6rem_1fr]">
            <Label label="Título">
              <select
                name="title"
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                disabled={disabled}
                className={cn(inputClass, "border-border")}
              >
                <option>Dr.</option>
                <option>Dra.</option>
              </select>
            </Label>
            <Label label="Nombre completo" error={errors.fullName}>
              <TextInput name="fullName" initial={doctor.fullName} invalid={!!errors.fullName} disabled={disabled} />
            </Label>
          </div>
          <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Label label="Especialidad" error={errors.specialty}>
              {disabled ? (
                <input value={doctor.specialty} disabled className={cn(inputClass, "border-border")} />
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
              <PhoneInput name="phone" defaultValue={doctor.phone} invalid={!!errors.phone} disabled={disabled} />
            </Label>
            <Label label="Correo de la cuenta" hint="Es tu usuario para entrar; se cambia desde la cuenta.">
              <input value={doctor.email} disabled className={cn(inputClass, "border-border")} />
            </Label>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader title="Consultorio" />
        <CardContent>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Label label="Nombre" error={errors.clinicName}>
              <TextInput name="clinicName" initial={clinic.name} invalid={!!errors.clinicName} disabled={disabled} />
            </Label>
            <Label label="Ciudad" error={errors.city}>
              {disabled ? (
                <input value={clinic.city} disabled className={cn(inputClass, "border-border")} />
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
              <TextInput name="legalName" initial={doctor.billing.legalName} disabled={disabled} />
            </Label>
            <Label label="RFC" error={errors.rfc}>
              <TextInput
                name="rfc"
                initial={doctor.billing.taxId}
                invalid={!!errors.rfc}
                disabled={disabled}
                maxLength={13}
                autoCapitalize="characters"
                className={cn(inputClass, "uppercase", errors.rfc ? "border-danger" : "border-border")}
              />
            </Label>
            <Label label="Régimen fiscal" error={errors.taxRegime}>
              <select
                name="taxRegime"
                value={taxRegime}
                onChange={(event) => setTaxRegime(event.target.value)}
                disabled={disabled}
                className={cn(inputClass, "border-border")}
              >
                {Object.entries(TAX_REGIME_LABEL).map(([code, label]) => (
                  <option key={code} value={code}>
                    {label}
                  </option>
                ))}
              </select>
            </Label>
            <Label label="Código postal fiscal" error={errors.postalCode}>
              <TextInput
                name="postalCode"
                initial={doctor.billing.postalCode}
                invalid={!!errors.postalCode}
                disabled={disabled}
                inputMode="numeric"
                maxLength={5}
              />
            </Label>
            <Label label="Cédula profesional" error={errors.licenseNumber} hint="7 u 8 dígitos, como aparece en la SEP.">
              <TextInput
                name="licenseNumber"
                initial={doctor.billing.licenseNumber.replace(/^DEMO-/, "")}
                invalid={!!errors.licenseNumber}
                disabled={disabled}
                inputMode="numeric"
                maxLength={8}
              />
            </Label>
            <Label label="Dirección fiscal" className="sm:col-span-2">
              <TextInput name="address" initial={doctor.billing.address} disabled={disabled} />
            </Label>
          </div>
        </CardContent>
      </Card>

      <div className="flex flex-wrap items-center justify-end gap-3">
        {state.ok ? (
          <p role="status" className="flex items-center gap-1.5 text-sm text-primary">
            <CheckCircle2 className="size-4" aria-hidden /> Cambios guardados.
          </p>
        ) : null}
        {state.error ? (
          <p role="alert" className="text-sm text-danger">
            {state.error}
          </p>
        ) : null}
        <Button type="submit" disabled={pending || disabled}>
          {pending ? "Guardando…" : "Guardar cambios"}
        </Button>
      </div>
    </form>
  );
}
