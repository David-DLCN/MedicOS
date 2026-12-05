"use client";

import { useActionState, useState, useTransition } from "react";
import { CalendarPlus, CheckCircle2, Upload, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import type { TimeZone } from "@/lib/domain/time-zones";
import { formatDate, formatNumber } from "@/lib/format";
import { importIcs, removeImportedEvents, type ImportState } from "./actions";

const SOURCES = [
  { name: "Google Calendar", how: "Configuración → Importar y exportar → Exportar (descarga un .zip con tus .ics)." },
  { name: "Outlook", how: "Calendario → Compartir → Publicar o «Guardar calendario» como .ics." },
  { name: "Apple Calendar", how: "Selecciona el calendario → Archivo → Exportar → Exportar…" },
];

/** Button + panel to import busy time from another calendar (.ics). */
export function CalendarImport({ live, timeZone }: { live: boolean; timeZone: TimeZone }) {
  const [open, setOpen] = useState(false);
  const [state, action, pending] = useActionState<ImportState, FormData>(importIcs, {});
  const [fileName, setFileName] = useState("");
  const [removing, startRemoving] = useTransition();
  const [removed, setRemoved] = useState<string | null>(null);

  if (!open) {
    return (
      <Button type="button" variant="secondary" onClick={() => setOpen(true)}>
        <CalendarPlus className="size-4" aria-hidden /> Importar calendario (.ics)
      </Button>
    );
  }

  return (
    <Card>
      <CardHeader
        title="Importar calendario"
        description="Trae tus cirugías, guardias o congresos de otro calendario. Se verán en tu agenda como tiempo ocupado; no crean citas ni cobros."
        action={
          <button
            type="button"
            onClick={() => setOpen(false)}
            aria-label="Cerrar"
            className="rounded-md p-1.5 text-muted hover:bg-surface-muted"
          >
            <X className="size-4" aria-hidden />
          </button>
        }
      />
      <CardContent className="space-y-4">
        <form action={action} className="flex flex-col gap-3 sm:flex-row sm:items-center">
          <label className="flex flex-1 cursor-pointer items-center gap-3 rounded-lg border border-dashed border-border-strong px-4 py-3 text-sm hover:bg-surface-muted">
            <Upload className="size-4 shrink-0 text-muted" aria-hidden />
            <span className="truncate">{fileName || "Elige tu archivo .ics (máximo 2 MB)"}</span>
            <input
              type="file"
              name="file"
              accept=".ics,.ical,text/calendar"
              className="sr-only"
              onChange={(event) => setFileName(event.target.files?.[0]?.name ?? "")}
            />
          </label>
          <Button type="submit" disabled={pending || !fileName}>
            {pending ? "Importando…" : "Importar"}
          </Button>
        </form>

        {state.error ? (
          <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
            {state.error}
          </p>
        ) : null}
        {state.ok ? (
          <div role="status" className="rounded-lg bg-primary-soft px-3 py-2 text-sm text-primary">
            <p className="flex items-center gap-1.5 font-medium">
              <CheckCircle2 className="size-4" aria-hidden />
              {state.demo
                ? `Archivo válido: ${formatNumber(state.found ?? 0)} eventos. En la demo no se guardan; entra con tu cuenta para importarlos.`
                : `${formatNumber(state.imported ?? 0)} eventos nuevos en tu agenda (${formatNumber(state.found ?? 0)} encontrados; los repetidos de importaciones anteriores se omiten).`}
            </p>
            {state.first && state.last ? (
              <p className="mt-0.5 text-xs">
                Del {formatDate(state.first, "medium", timeZone)} al {formatDate(state.last, "medium", timeZone)}.
                {state.outsideWindow ? ` ${formatNumber(state.outsideWindow)} fuera del periodo (último mes a próximos 12 meses).` : ""}
                {state.truncated ? " Se alcanzó el máximo de 3 000 eventos." : ""}
              </p>
            ) : null}
          </div>
        ) : null}

        <details className="text-sm">
          <summary className="cursor-pointer text-muted hover:text-foreground">¿Cómo obtengo mi archivo .ics?</summary>
          <ul className="mt-2 space-y-1.5">
            {SOURCES.map((source) => (
              <li key={source.name}>
                <span className="font-medium">{source.name}:</span> <span className="text-muted">{source.how}</span>
              </li>
            ))}
          </ul>
        </details>

        {live ? (
          <div className="flex items-center justify-between gap-3 border-t border-border pt-3 text-xs text-muted">
            <span>{removed ?? "Puedes volver a importar el mismo archivo: no se duplican eventos."}</span>
            <button
              type="button"
              disabled={removing}
              onClick={() => {
                if (!window.confirm("¿Quitar de tu agenda todos los eventos importados? Tus citas no se tocan.")) return;
                startRemoving(async () => {
                  const result = await removeImportedEvents();
                  setRemoved(result.error ?? "Eventos importados quitados de tu agenda.");
                });
              }}
              className="shrink-0 font-medium text-danger hover:underline"
            >
              Quitar eventos importados
            </button>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}
