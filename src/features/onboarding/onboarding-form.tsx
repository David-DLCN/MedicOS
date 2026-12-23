"use client";

import { useActionState, useState } from "react";
import { Button } from "@/components/ui/button";
import { submitWithoutReset } from "@/components/ui/submit-without-reset";
import { Combobox } from "@/components/ui/combobox";
import { PhoneInput } from "@/components/ui/phone-input";
import { MX_CITY_OPTIONS } from "@/lib/catalogs/mx-locations";
import { SPECIALTY_OPTIONS } from "@/lib/catalogs/medical-specialties";
import { createPractice, type OnboardingState } from "./actions";

const inputClass =
  "mt-1 h-10 w-full rounded-lg border bg-surface px-3 text-sm focus:border-primary focus:outline-2 focus:outline-primary/20";

function FieldError({ message }: { message?: string }) {
  return message ? <span className="mt-1 block text-xs font-normal text-danger">{message}</span> : null;
}

export function OnboardingForm() {
  const [state, action, pending] = useActionState<OnboardingState, FormData>(createPractice, {});
  const errors = state.fields ?? {};
  // Controlled fields: React resets uncontrolled ones after the action, and the
  // doctor must not lose what they typed when something needs fixing.
  const [title, setTitle] = useState("Dr.");
  const [fullName, setFullName] = useState("");
  const [clinicName, setClinicName] = useState("");
  return (
    <form action={action} onSubmit={submitWithoutReset(action)} className="space-y-4" noValidate>
      <div className="grid grid-cols-[6rem_1fr] gap-3">
        <label className="block text-sm font-medium">
          Título
          <select
            name="title"
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            className={`${inputClass} border-border`}
          >
            <option>Dr.</option>
            <option>Dra.</option>
          </select>
        </label>
        <label className="block text-sm font-medium">
          Nombre completo
          <input
            name="fullName"
            value={fullName}
            onChange={(event) => setFullName(event.target.value)}
            required
            autoComplete="name"
            className={`${inputClass} ${errors.fullName ? "border-danger" : "border-border"}`}
          />
          <FieldError message={errors.fullName} />
        </label>
      </div>
      <div className="block text-sm font-medium">
        <span id="specialty-label">Especialidad</span>
        <Combobox
          name="specialty"
          options={SPECIALTY_OPTIONS}
          placeholder="Escribe para buscar: pediatría, cardiología…"
          aria-label="Especialidad"
          invalid={Boolean(errors.specialty)}
          required
        />
        <FieldError message={errors.specialty} />
      </div>
      <div className="block text-sm font-medium">
        Teléfono del consultorio
        <PhoneInput name="phone" invalid={Boolean(errors.phone)} required />
        <FieldError message={errors.phone} />
      </div>
      <label className="block text-sm font-medium">
        Nombre del consultorio
        <input
          name="clinicName"
          value={clinicName}
          onChange={(event) => setClinicName(event.target.value)}
          required
          placeholder="Consultorio Médico Herrera"
          className={`${inputClass} ${errors.clinicName ? "border-danger" : "border-border"}`}
        />
        <FieldError message={errors.clinicName} />
      </label>
      <div className="block text-sm font-medium">
        Ciudad
        <Combobox
          name="city"
          options={MX_CITY_OPTIONS}
          placeholder="Escribe tu ciudad: Monterrey, Saltillo…"
          aria-label="Ciudad"
          invalid={Boolean(errors.city)}
          required
        />
        <FieldError message={errors.city} />
      </div>
      {state.error ? (
        <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
          {state.error}
        </p>
      ) : null}
      <Button type="submit" disabled={pending} className="h-10 w-full">
        {pending ? "Creando tu consultorio…" : "Crear mi consultorio"}
      </Button>
      <p className="text-center text-xs text-subtle">
        Empezarás con 4 tipos de consulta de ejemplo; podrás editarlos en Ajustes.
      </p>
    </form>
  );
}
