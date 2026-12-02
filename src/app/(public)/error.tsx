"use client";

import { useEffect } from "react";
import { WifiOff } from "lucide-react";
import { Button } from "@/components/ui/button";

/** Shown to patients when a public page cannot load (e.g. the database is unreachable). */
export default function PublicError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error("[public] page error:", error);
  }, [error]);

  return (
    <div className="mx-auto flex max-w-md flex-col items-center py-16 text-center">
      <WifiOff className="size-8 text-subtle" aria-hidden />
      <h1 className="mt-4 text-xl font-semibold tracking-tight">No pudimos cargar esta página</h1>
      <p className="mt-2 text-sm text-muted">
        Hubo un problema de conexión. Revisa tu internet e inténtalo de nuevo en unos segundos.
      </p>
      <Button type="button" onClick={reset} className="mt-6">
        Intentar de nuevo
      </Button>
    </div>
  );
}
