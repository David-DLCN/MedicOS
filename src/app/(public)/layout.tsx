import Link from "next/link";
import { Logo } from "@/components/layout/logo";
import { buttonClasses } from "@/components/ui/button";
import { IS_DEMO_DATA } from "@/lib/config";
import { listPublicDoctors } from "@/lib/data/repository";
import { directoryPath } from "@/lib/seo/directory";

const footerLink = "block py-1.5 text-muted hover:text-foreground hover:underline";

function FooterColumn({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div>
      <h2 className="font-medium">{title}</h2>
      <ul className="mt-2">{children}</ul>
    </div>
  );
}

/** Patient portal (mint palette): landing, directory, doctor pages, booking and the booking link. */
export default async function PublicLayout({ children }: { children: React.ReactNode }) {
  // The footer links are a bonus: if the database is unreachable, the page still renders.
  const doctors = await listPublicDoctors().catch(() => []);
  const specialties = [...new Set(doctors.map((d) => d.specialty))].sort((a, b) => a.localeCompare(b, "es"));
  const cities = [...new Set(doctors.map((d) => d.city))].sort((a, b) => a.localeCompare(b, "es"));

  return (
    <div data-palette="patient" className="flex min-h-dvh flex-col bg-background">
      <header className="sticky top-0 z-20 border-b border-border bg-surface/95 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-4">
          <Link href="/" aria-label="MedicOS: inicio" className="flex h-10 items-center">
            <Logo />
          </Link>
          <nav aria-label="Principal" className="flex items-center gap-1 text-sm sm:gap-2">
            {IS_DEMO_DATA ? <span className="mr-2 hidden text-xs text-subtle md:inline">Demostración</span> : null}
            <Link
              href="/#medicos"
              className={buttonClasses({ variant: "ghost", className: "hidden h-10 sm:inline-flex" })}
            >
              Para médicos
            </Link>
            <Link
              href="/login"
              className={buttonClasses({ variant: "ghost", className: "hidden h-10 sm:inline-flex" })}
            >
              Entrar
            </Link>
            <Link href="/medicos" className={buttonClasses({ className: "h-10" })}>
              Buscar médico
            </Link>
          </nav>
        </div>
      </header>

      <div className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:py-8">{children}</div>

      <footer className="border-t border-border bg-surface">
        <div className="mx-auto grid max-w-6xl gap-8 px-4 py-10 text-sm sm:grid-cols-2 lg:grid-cols-[1.4fr_1fr_1fr_1fr]">
          <div>
            <Logo />
            <p className="mt-2 max-w-xs text-muted">Agenda médica en línea para el norte de México.</p>
          </div>
          {specialties.length > 0 ? (
            <nav aria-label="Especialidades">
              <FooterColumn title="Especialidades">
                {specialties.map((name) => (
                  <li key={name}>
                    <Link href={directoryPath({ specialty: name })} className={footerLink}>
                      {name}
                    </Link>
                  </li>
                ))}
              </FooterColumn>
            </nav>
          ) : null}
          {cities.length > 0 ? (
            <nav aria-label="Ciudades">
              <FooterColumn title="Ciudades">
                {cities.map((city) => (
                  <li key={city}>
                    <Link href={directoryPath({ city })} className={footerLink}>
                      Médicos en {city}
                    </Link>
                  </li>
                ))}
              </FooterColumn>
            </nav>
          ) : null}
          <nav aria-label="MedicOS">
            <FooterColumn title="MedicOS">
              <li>
                <Link href="/medicos" className={footerLink}>
                  Buscar médico
                </Link>
              </li>
              <li>
                <Link href="/#medicos" className={footerLink}>
                  Para médicos
                </Link>
              </li>
              <li>
                <Link href="/login" className={footerLink}>
                  Entrar
                </Link>
              </li>
              <li>
                <Link href="/privacidad" className={footerLink}>
                  Aviso de privacidad
                </Link>
              </li>
            </FooterColumn>
          </nav>
        </div>
      </footer>
    </div>
  );
}
