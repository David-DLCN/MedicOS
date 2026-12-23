"use client";

import { useActionState, useEffect, useState, useTransition } from "react";
import { Pencil, Plus, Video } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { submitWithoutReset } from "@/components/ui/submit-without-reset";
import { MODALITY_LABEL } from "@/features/appointments/labels";
import type { ConsultationType } from "@/lib/domain/types";
import { formatAmount, formatMoney, formatNumber, formatShare } from "@/lib/format";
import { cn } from "@/lib/utils";
import { saveConsultationType, setConsultationTypeActive, type FormState } from "./actions";

export interface ConsultationTypeRow {
  type: ConsultationType;
  completed: number;
  revenue: number;
  share: number;
}

const inputClass =
  "mt-1 h-9 w-full rounded-lg border bg-surface px-3 text-sm focus:border-primary focus:outline-2 focus:outline-primary/20";

/** Inline form to create or edit one consultation type / procedure. */
function TypeForm({ type, onDone }: { type?: ConsultationType; onDone: () => void }) {
  const [state, action, pending] = useActionState<FormState, FormData>(saveConsultationType, {});
  const errors = state.fields ?? {};
  const [name, setName] = useState(type?.name ?? "");
  const [duration, setDuration] = useState(String(type?.durationMinutes ?? 30));
  const [price, setPrice] = useState(type ? String(type.price.amount / 100) : "");
  const [modality, setModality] = useState<string>(type?.modality ?? "in_person");

  useEffect(() => {
    if (state.ok) onDone();
  }, [state.ok, onDone]);

  return (
    <form action={action} onSubmit={submitWithoutReset(action)} noValidate className="grid grid-cols-1 gap-3 rounded-lg bg-surface-muted p-4 sm:grid-cols-6">
      {type ? <input type="hidden" name="id" value={type.id} /> : null}
      <label className="text-sm font-medium sm:col-span-3">
        Nombre
        <input
          name="name"
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder="Consulta de seguimiento, Infiltración…"
          className={cn(inputClass, errors.name ? "border-danger" : "border-border")}
        />
        {errors.name ? <span className="mt-1 block text-xs font-normal text-danger">{errors.name}</span> : null}
      </label>
      <label className="text-sm font-medium sm:col-span-1">
        Minutos
        <input
          name="durationMinutes"
          type="number"
          min={5}
          max={480}
          step={5}
          value={duration}
          onChange={(event) => setDuration(event.target.value)}
          className={cn(inputClass, errors.durationMinutes ? "border-danger" : "border-border")}
        />
        {errors.durationMinutes ? (
          <span className="mt-1 block text-xs font-normal text-danger">{errors.durationMinutes}</span>
        ) : null}
      </label>
      <label className="text-sm font-medium sm:col-span-2">
        Precio (MXN)
        <div className="relative">
          <span className="pointer-events-none absolute top-1/2 left-3 mt-0.5 -translate-y-1/2 text-sm text-muted">$</span>
          <input
            name="price"
            inputMode="decimal"
            value={price}
            onChange={(event) => setPrice(event.target.value)}
            placeholder="900"
            className={cn(inputClass, "pl-7", errors.price ? "border-danger" : "border-border")}
          />
        </div>
        {errors.price ? <span className="mt-1 block text-xs font-normal text-danger">{errors.price}</span> : null}
      </label>
      <label className="text-sm font-medium sm:col-span-3">
        Modalidad
        <select
          name="modality"
          value={modality}
          onChange={(event) => setModality(event.target.value)}
          className={cn(inputClass, "border-border")}
        >
          <option value="in_person">Presencial</option>
          <option value="video">Videollamada</option>
        </select>
      </label>
      <div className="flex items-end justify-end gap-2 sm:col-span-3">
        {state.error && !state.fields ? <p className="mr-auto text-sm text-danger">{state.error}</p> : null}
        <Button type="button" variant="ghost" size="sm" onClick={onDone}>
          Cancelar
        </Button>
        <Button type="submit" size="sm" disabled={pending}>
          {pending ? "Guardando…" : "Guardar"}
        </Button>
      </div>
    </form>
  );
}

export function ConsultationTypesEditor({
  rows,
  editable,
  windowDays,
}: {
  rows: ConsultationTypeRow[];
  editable: boolean;
  windowDays: number;
}) {
  const [editing, setEditing] = useState<string | "new" | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const close = () => setEditing(null);

  const toggle = (type: ConsultationType) =>
    startTransition(async () => {
      const result = await setConsultationTypeActive(type.id, type.active === false);
      setMessage(result.error ?? null);
    });

  const sorted = [...rows].sort(
    (a, b) => Number(a.type.active === false) - Number(b.type.active === false) || b.revenue - a.revenue,
  );

  return (
    <div className="space-y-3">
      <ul className="divide-y divide-border">
        {sorted.map(({ type, completed, revenue, share }) => {
          const inactive = type.active === false;
          return (
            <li key={type.id} className="py-3">
              {editing === type.id ? (
                <TypeForm type={type} onDone={close} />
              ) : (
                <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                  <div className="min-w-0 flex-1">
                    <p className={cn("flex items-center gap-2 font-medium", inactive && "text-muted")}>
                      {type.name}
                      {inactive ? <Badge tone="neutral">Desactivada</Badge> : null}
                    </p>
                    <p className="flex items-center gap-1 text-xs text-muted">
                      {type.modality === "video" ? <Video className="size-3.5" aria-hidden /> : null}
                      {MODALITY_LABEL[type.modality]} · {type.durationMinutes} min ·{" "}
                      {formatNumber(completed)} realizadas en {windowDays} días · {formatAmount(revenue)} (
                      {formatShare(share)})
                    </p>
                  </div>
                  <p className="tabular text-base font-semibold">{formatMoney(type.price)}</p>
                  {editable ? (
                    <div className="flex gap-1">
                      <Button type="button" variant="ghost" size="sm" onClick={() => setEditing(type.id)}>
                        <Pencil className="size-3.5" aria-hidden /> Editar
                      </Button>
                      <Button type="button" variant="ghost" size="sm" disabled={pending} onClick={() => toggle(type)}>
                        {inactive ? "Reactivar" : "Desactivar"}
                      </Button>
                    </div>
                  ) : null}
                </div>
              )}
            </li>
          );
        })}
      </ul>

      {message ? (
        <p role="alert" className="text-sm text-danger">
          {message}
        </p>
      ) : null}

      {editable ? (
        editing === "new" ? (
          <TypeForm onDone={close} />
        ) : (
          <Button type="button" variant="secondary" onClick={() => setEditing("new")}>
            <Plus className="size-4" aria-hidden /> Agregar consulta o procedimiento
          </Button>
        )
      ) : null}
    </div>
  );
}
