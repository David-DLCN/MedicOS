import type { Metadata } from "next";
import { Logo } from "@/components/layout/logo";
import { NewPasswordForm } from "@/features/auth/new-password-form";

export const metadata: Metadata = { title: "Nueva contraseña" };

/** Opened from the recovery e-mail: the link already signed the user in (the middleware enforces it). */
export default function ResetPasswordPage() {
  return (
    <div className="flex min-h-dvh items-center justify-center bg-background px-4 py-10">
      <main className="w-full max-w-sm">
        <Logo className="mb-8 justify-center" />
        <section className="rounded-xl border border-border bg-surface p-6">
          <h1 className="text-xl font-semibold tracking-tight">Crea tu contraseña nueva</h1>
          <p className="mt-1 mb-6 text-sm text-muted">La usarás la próxima vez que entres.</p>
          <NewPasswordForm />
        </section>
      </main>
    </div>
  );
}
