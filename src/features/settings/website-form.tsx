"use client";

import { useActionState, useEffect, useRef, useState, useTransition } from "react";
import { CheckCircle2, ExternalLink, Pencil } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button, buttonClasses } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { CopyLinkButton } from "@/components/ui/copy-link-button";
import { submitWithoutReset } from "@/components/ui/submit-without-reset";
import { HORIZON_OPTIONS, NOTICE_OPTIONS, WEEKDAYS, type DoctorWebsite } from "@/lib/domain/booking";
import { cn } from "@/lib/utils";
import type { FormState } from "./actions";
import { saveWebsite, setWebsitePublished } from "./website-actions";

const inputClass =
  "h-10 w-full rounded-lg border border-border bg-surface px-3 text-sm focus:border-primary focus:outline-2 focus:outline-primary/20 disabled:cursor-default disabled:bg-surface-muted disabled:text-foreground";

/** Published / not published, with the public link and the switch. */
export function PublishCard({
  website,
  ready,
  editable,
}: {
  website: DoctorWebsite;
  /** Has opening hours and at least one active consultation. */
  ready: { hours: boolean; consultations: boolean };
  editable: boolean;
}) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const path = `/medicos/${website.slug}`;

  const toggle = () =>
    startTransition(async () => {
      const result = await setWebsitePublished(!website.published);
      setError(result.error ?? null);
    });

  return (
    <Card>
      <CardHeader
        title="Tu página"
        description="Tu sitio para que los pacientes te encuentren y agenden solos, sin llamarte."
        action={
          <Badge tone={website.published ? "primary" : "outline"} dot>
            {website.published ? "Publicada" : "Sin publicar"}
          </Badge>
        }
      />
      <CardContent className="space-y-4">
        <p className="rounded-lg bg-surface-muted px-3 py-2 text-sm font-medium break-all">{path}</p>
        <div className="flex flex-wrap gap-2">
          <a href={path} target="_blank" rel="noreferrer" className={buttonClasses({ variant: "secondary", size: "sm" })}>
            <ExternalLink className="size-4" aria-hidden /> {website.published ? "Ver mi página" : "Vista previa"}
          </a>
          {website.published ? <CopyLinkButton path={path} label="Copiar enlace" /> : null}
        </div>

        {!website.published ? (
          <ul className="space-y-1 text-sm">
            <li className={ready.consultations ? "text-primary" : "text-muted"}>
              {ready.consultations ? "✓" : "○"} Al menos una consulta activa
            </li>
            <li className={ready.hours ? "text-primary" : "text-muted"}>
              {ready.hours ? "✓" : "○"} Horario de atención
            </li>
          </ul>
        ) : (
          <p className="text-sm text-muted">
            Las citas que agenden tus pacientes llegan a tu agenda como «Reserva online».
          </p>
        )}

        {error ? (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        ) : null}

        <Button
          type="button"
          variant={website.published ? "secondary" : "primary"}
          onClick={toggle}
          disabled={!editable || pending || (!website.published && !(ready.hours && ready.consultations))}
          className="w-full"
        >
          {pending ? "Un momento…" : website.published ? "Dejar de publicar" : "Publicar mi página"}
        </Button>
      </CardContent>
    </Card>
  );
}

function DayRow({
  day,
  ranges,
  locked,
  error,
}: {
  day: (typeof WEEKDAYS)[number];
  ranges: [string, string][];
  locked: boolean;
  error?: string;
}) {
  const [open, setOpen] = useState(ranges.length > 0);
  const [values, setValues] = useState({
    from1: ranges[0]?.[0] ?? "09:00",
    to1: ranges[0]?.[1] ?? "14:00",
    from2: ranges[1]?.[0] ?? "",
    to2: ranges[1]?.[1] ?? "",
  });
  const input = (name: keyof typeof values, label: string) => (
    <input
      type="time"
      step={900}
      aria-label={`${day.label}: ${label}`}
      name={`${name}-${day.key}`}
      value={values[name]}
      onChange={(event) => setValues((v) => ({ ...v, [name]: event.target.value }))}
      disabled={locked}
      className={cn(inputClass, "tabular w-[7.5rem] px-2")}
    />
  );

  return (
    <div className="py-2.5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <label className="flex w-28 items-center gap-2 text-sm font-medium">
          <input
            type="checkbox"
            name={`open-${day.key}`}
            checked={open}
            onChange={(event) => setOpen(event.target.checked)}
            disabled={locked}
            className="size-4 accent-primary"
          />
          {day.label}
        </label>
        {open ? (
          <div className="flex flex-wrap items-center gap-2 text-sm text-muted">
            {input("from1", "abre")} – {input("to1", "cierra")}
            <span className="px-1">y</span>
            {input("from2", "abre por la tarde")} – {input("to2", "cierra por la tarde")}
          </div>
        ) : (
          <span className="text-sm text-subtle">Cerrado</span>
        )}
      </div>
      {error ? <p className="mt-1 text-xs text-danger">{error}</p> : null}
    </div>
  );
}

function WebsiteFields({
  website,
  address,
  locked,
  onSaved,
  footer,
}: {
  website: DoctorWebsite;
  address: string;
  locked: boolean;
  onSaved: () => void;
  footer: (state: FormState, pending: boolean) => React.ReactNode;
}) {
  const [state, action, pending] = useActionState<FormState, FormData>(saveWebsite, {});
  const errors = state.fields ?? {};
  const [slug, setSlug] = useState(website.slug);
  const [bio, setBio] = useState(website.bio);
  const [clinicAddress, setClinicAddress] = useState(address);
  const [notice, setNotice] = useState(String(website.noticeMinutes));
  const [horizon, setHorizon] = useState(String(website.horizonDays));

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
        <CardHeader title="Lo que ven tus pacientes" />
        <CardContent className="space-y-4">
          <div className="text-sm font-medium">
            Dirección de tu página
            <div
              className={cn(
                "mt-1 flex h-10 items-center rounded-lg border bg-surface focus-within:border-primary has-disabled:bg-surface-muted",
                errors.slug ? "border-danger" : "border-border",
              )}
            >
              <span className="border-r border-border px-3 text-sm text-muted">/medicos/</span>
              <input
                name="slug"
                value={slug}
                onChange={(event) => setSlug(event.target.value.toLowerCase().replace(/\s+/g, "-"))}
                disabled={locked}
                aria-label="Dirección de tu página"
                className="h-full min-w-0 flex-1 rounded-r-lg bg-transparent px-3 text-sm focus:outline-none"
              />
            </div>
            <span className={cn("mt-1 block text-xs font-normal", errors.slug ? "text-danger" : "text-subtle")}>
              {errors.slug ?? "Corta y fácil de dictar, por ejemplo dra-lucia-herrera."}
            </span>
          </div>

          <label className="block text-sm font-medium">
            Sobre ti
            <textarea
              name="bio"
              value={bio}
              onChange={(event) => setBio(event.target.value)}
              disabled={locked}
              rows={4}
              maxLength={2000}
              placeholder="Tu experiencia, qué atiendes y cómo es tu consulta. En palabras sencillas."
              className={cn(inputClass, "h-auto py-2 leading-relaxed", errors.bio && "border-danger")}
            />
            <span className={cn("mt-1 block text-xs font-normal", errors.bio ? "text-danger" : "text-subtle")}>
              {errors.bio ?? `${bio.length} / 2,000`}
            </span>
          </label>

          <label className="block text-sm font-medium">
            Dirección del consultorio
            <input
              name="address"
              value={clinicAddress}
              onChange={(event) => setClinicAddress(event.target.value)}
              disabled={locked}
              placeholder="Calle, número, consultorio y colonia"
              className={cn(inputClass, "mt-1", errors.address && "border-danger")}
            />
            <span className="mt-1 block text-xs font-normal text-subtle">
              {errors.address ?? "Con ella tus pacientes abren el mapa para llegar."}
            </span>
          </label>
        </CardContent>
      </Card>

      <Card>
        <CardHeader title="Horario de atención" description="Los pacientes solo ven horarios libres dentro de él." />
        <CardContent className="divide-y divide-border py-1">
          {WEEKDAYS.map((day) => (
            <DayRow
              key={day.key}
              day={day}
              ranges={website.schedule[day.key] ?? []}
              locked={locked}
              error={errors[`day-${day.key}`]}
            />
          ))}
        </CardContent>
      </Card>

      <Card>
        <CardHeader title="Reglas de reserva" />
        <CardContent className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <label className="block text-sm font-medium">
            Anticipación mínima
            <select
              name="noticeMinutes"
              value={notice}
              onChange={(event) => setNotice(event.target.value)}
              disabled={locked}
              className={cn(inputClass, "mt-1")}
            >
              {NOTICE_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
            <span className="mt-1 block text-xs font-normal text-subtle">También es el plazo para cancelar en línea.</span>
          </label>
          <label className="block text-sm font-medium">
            Agenda abierta hasta
            <select
              name="horizonDays"
              value={horizon}
              onChange={(event) => setHorizon(event.target.value)}
              disabled={locked}
              className={cn(inputClass, "mt-1")}
            >
              {HORIZON_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </label>
        </CardContent>
      </Card>

      {footer(state, pending)}
    </form>
  );
}

/** Same view/edit pattern as the profile: locked until "Editar". */
export function WebsiteForm({
  website,
  address,
  editable,
}: {
  website: DoctorWebsite;
  address: string;
  editable: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const [saved, setSaved] = useState(false);
  const [version, setVersion] = useState(0);

  return (
    <WebsiteFields
      key={version}
      website={website}
      address={address}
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
              <Button
                type="button"
                variant="secondary"
                onClick={() => {
                  setEditing(false);
                  setVersion((v) => v + 1);
                }}
                disabled={pending}
              >
                Cancelar
              </Button>
              <Button type="submit" disabled={pending}>
                {pending ? "Guardando…" : "Guardar cambios"}
              </Button>
            </>
          ) : (
            <Button
              type="button"
              onClick={() => {
                setSaved(false);
                setEditing(true);
              }}
              disabled={!editable}
            >
              <Pencil className="size-4" aria-hidden /> Editar página
            </Button>
          )}
        </div>
      )}
    />
  );
}
