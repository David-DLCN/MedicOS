import Link from "next/link";
import { Logo } from "@/components/layout/logo";
import { IS_DEMO_DATA } from "@/lib/config";

/** Patient-facing pages: directory, doctor pages, booking and the booking link. Mobile first. */
export default function PublicLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col bg-background">
      <header className="border-b border-border bg-surface">
        <div className="mx-auto flex h-14 max-w-5xl items-center justify-between gap-4 px-4">
          <Link href="/" aria-label="MedicOS: inicio">
            <Logo />
          </Link>
          <nav aria-label="Principal" className="flex items-center gap-4 text-sm">
            {IS_DEMO_DATA ? (
              <span className="hidden rounded-full bg-info-soft px-2.5 py-1 text-xs font-medium text-info sm:inline">
                Demostración
              </span>
            ) : null}
            <Link href="/" className="font-medium text-muted hover:text-foreground">
              Médicos
            </Link>
            <Link href="/dashboard" className="font-medium text-primary hover:underline">
              Soy médico
            </Link>
          </nav>
        </div>
      </header>

      <div className="mx-auto w-full max-w-5xl flex-1 px-4 py-6 sm:py-8">{children}</div>

      <footer className="border-t border-border bg-surface">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3 px-4 py-5 text-xs text-muted">
          <p>MedicOS · Consultorios del norte de México</p>
          <Link href="/privacidad" className="hover:text-foreground">
            Aviso de privacidad
          </Link>
        </div>
      </footer>
    </div>
  );
}
