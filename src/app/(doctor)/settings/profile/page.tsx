import type { Metadata } from "next";
import Link from "next/link";
import { MapPin, Video } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { MODALITY_LABEL } from "@/features/appointments/labels";
import { ProfileForm } from "@/features/settings/profile-form";
import { ReadOnlyNote } from "@/features/settings/read-only-note";
import { IS_LIVE } from "@/lib/config";
import { isActiveType } from "@/lib/domain/types";
import { getPracticeContext } from "@/lib/data/repository";
import { formatMoney } from "@/lib/format";

export const metadata: Metadata = { title: "Perfil · Ajustes" };

export default async function ProfileSettingsPage() {
  const { doctor, clinic, consultationTypes } = await getPracticeContext();
  const displayName = `${doctor.title} ${doctor.fullName}`;
  const offered = consultationTypes.filter(isActiveType).sort((a, b) => a.price.amount - b.price.amount);

  return (
    <>
      {IS_LIVE ? null : (
        <ReadOnlyNote>Estás en la demo: puedes ver el formulario, pero los cambios no se guardan.</ReadOnlyNote>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-5">
        <div className="lg:col-span-3">
          <ProfileForm doctor={doctor} clinic={clinic} editable={IS_LIVE} />
        </div>

        <Card className="self-start lg:col-span-2">
          <CardHeader
            title="Tu perfil público"
            description="Así te ven los pacientes en el directorio de MedicOS."
            action={
              <Link href="/settings/website" className="text-sm font-medium text-primary hover:underline">
                Página web
              </Link>
            }
          />
          <CardContent>
            <div className="rounded-xl border border-border p-5">
              <div className="flex items-center gap-3">
                <Avatar name={doctor.fullName} size="md" />
                <div className="min-w-0">
                  <p className="truncate font-semibold">{displayName}</p>
                  <p className="text-sm text-muted">{doctor.specialty}</p>
                </div>
              </div>
              <p className="mt-3 flex items-center gap-1.5 text-sm text-muted">
                <MapPin className="size-4 shrink-0" aria-hidden /> {clinic.name} · {clinic.city}
              </p>

              <h3 className="mt-5 text-xs font-medium tracking-wide text-subtle uppercase">Consultas y precios</h3>
              {offered.length === 0 ? (
                <p className="mt-2 text-sm text-muted">Aún no ofreces consultas. Agrégalas en la pestaña Consultas.</p>
              ) : (
                <ul className="mt-2 divide-y divide-border">
                  {offered.map((type) => (
                    <li key={type.id} className="flex items-center justify-between gap-3 py-2.5">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium">{type.name}</p>
                        <p className="flex items-center gap-1 text-xs text-muted">
                          {type.modality === "video" ? <Video className="size-3.5" aria-hidden /> : null}
                          {MODALITY_LABEL[type.modality]} · {type.durationMinutes} min
                        </p>
                      </div>
                      <p className="tabular shrink-0 text-sm font-semibold">{formatMoney(type.price)}</p>
                    </li>
                  ))}
                </ul>
              )}
              <p className="mt-3 text-xs text-subtle">Precio final por consulta, sin cargos ocultos.</p>
            </div>
          </CardContent>
        </Card>
      </div>
    </>
  );
}
