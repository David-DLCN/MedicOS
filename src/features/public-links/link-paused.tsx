import { Clock } from "lucide-react";

/** Notice for a public link that got too many visits in a short time. Shows no appointment or patient data. */
export function LinkPaused() {
  return (
    <div className="mx-auto max-w-xl">
      <div role="status" className="flex items-start gap-3 rounded-lg bg-info-soft p-4 text-info">
        <Clock className="mt-1 size-6 shrink-0" aria-hidden />
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Este enlace está pausado</h1>
          <p className="mt-1 text-sm">
            Recibió demasiadas visitas en poco tiempo. Por seguridad lo pausamos unos minutos; intenta de nuevo más
            tarde.
          </p>
        </div>
      </div>
    </div>
  );
}
