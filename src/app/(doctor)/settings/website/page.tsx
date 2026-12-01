import type { Metadata } from "next";
import { ReadOnlyNote } from "@/features/settings/read-only-note";
import { PublishCard, WebsiteForm } from "@/features/settings/website-form";
import { IS_LIVE } from "@/lib/config";
import { hasOpeningHours } from "@/lib/domain/booking";
import { isActiveType } from "@/lib/domain/types";
import { getPracticeContext } from "@/lib/data/repository";

export const metadata: Metadata = { title: "Página web · Ajustes" };

export default async function WebsiteSettingsPage() {
  const { doctor, clinic, consultationTypes } = await getPracticeContext();
  const ready = {
    hours: hasOpeningHours(doctor.website.schedule),
    consultations: consultationTypes.some(isActiveType),
  };

  return (
    <>
      {IS_LIVE ? null : (
        <ReadOnlyNote>Estás en la demo: puedes ver la página pública de ejemplo, pero los cambios no se guardan.</ReadOnlyNote>
      )}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-5">
        <div className="lg:order-2 lg:col-span-2">
          <PublishCard website={doctor.website} ready={ready} editable={IS_LIVE} />
        </div>
        <div className="lg:order-1 lg:col-span-3">
          <WebsiteForm website={doctor.website} address={clinic.address} editable={IS_LIVE} />
        </div>
      </div>
    </>
  );
}
