"use client";

import { TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";

/** Shown when a panel page fails, e.g. when the access log cannot be written. */
export default function DoctorError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div role="alert" className="mx-auto max-w-md py-20 text-center">
      <TriangleAlert className="mx-auto size-8 text-danger" aria-hidden />
      <h1 className="mt-4 text-lg font-semibold">No pudimos abrir esta pantalla</h1>
      <p className="mt-1 text-sm text-muted">Inténtalo de nuevo en unos segundos. Si sigue fallando, avísanos.</p>
      <Button onClick={reset} className="mt-5 h-10">
        Reintentar
      </Button>
    </div>
  );
}
