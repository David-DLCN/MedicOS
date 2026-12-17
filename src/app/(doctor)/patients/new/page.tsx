import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Card, CardContent } from "@/components/ui/card";
import { NewPatientForm } from "@/features/patients/new-patient-form";
import { getNow, getPracticeContext } from "@/lib/data/repository";

export const metadata: Metadata = { title: "Nuevo paciente" };

export default async function NewPatientPage() {
  const context = await getPracticeContext();
  const today = getNow().toISOString().slice(0, 10);

  return (
    <>
      <Link href="/patients" className="mb-4 inline-flex min-h-11 items-center gap-1.5 text-sm text-muted hover:text-foreground">
        <ArrowLeft className="size-4" aria-hidden /> Pacientes
      </Link>
      <PageHeader title="Nuevo paciente" description="Captura los datos básicos. Podrás completar la ficha después." />
      <Card>
        <CardContent className="pt-5">
          <NewPatientForm timeZone={context.clinic.timeZone} today={today} />
        </CardContent>
      </Card>
    </>
  );
}
