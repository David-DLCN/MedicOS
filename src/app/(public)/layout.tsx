import Link from "next/link";
import { Logo } from "@/components/layout/logo";
import { buttonClasses } from "@/components/ui/button";
import { IS_DEMO_DATA } from "@/lib/config";

/** Patient portal (mint palette): landing, directory, doctor pages, booking and the booking link. */
export default function PublicLayout({ children }: { children: React.ReactNode }) {
  return (
    <div data-palette="patient" className="flex min-h-dvh flex-col bg-background">
      <header className="sticky top-0 z-20 border-b border-border bg-surface/95 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-4">
          <Link href="/" aria-label="MedicOS: inicio">
            <Logo />
          </Link>
          <nav aria-label="Principal" className="flex items-center gap-1 text-sm sm:gap-5">
            {IS_DEMO_DATA ? (
              <span className="hidden rounded-full border border-info-border bg-info-soft px-2.5 py-1 text-xs font-medium text-info md:inline">
                Demostración
              </span>
            ) : null}
            <Link href="/#medicos" className="hidden font-medium text-muted hover:text-foreground sm:inline">
              Para médicos
            </Link>
            <Link href="/login" className="hidden font-medium text-muted hover:text-foreground sm:inline">
              Entrar
            </Link>
            <Link href="/medicos" className={buttonClasses({ className: "h-9" })}>
              Buscar médico
            </Link>
          </nav>
        </div>
      </header>

      <div className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:py-8">{children}</div>

      <footer className="border-t border-border bg-surface">
        <div className="mx-auto grid max-w-6xl gap-6 px-4 py-8 text-sm sm:grid-cols-[1fr_auto]">
          <div>
            <Logo />
            <p className="mt-2 max-w-xs text-muted">Agenda médica en línea para el norte de México.</p>
          </div>
          <nav aria-label="Pie de página" className="grid grid-cols-2 gap-x-10 gap-y-2 text-muted">
            <Link href="/medicos" className="hover:text-foreground">
              Buscar médico
            </Link>
            <Link href="/#medicos" className="hover:text-foreground">
              Para médicos
            </Link>
            <Link href="/login" className="hover:text-foreground">
              Entrar
            </Link>
            <Link href="/privacidad" className="hover:text-foreground">
              Aviso de privacidad
            </Link>
          </nav>
        </div>
      </footer>
    </div>
  );
}
