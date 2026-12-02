import Link from "next/link";
import { MapPin, Video } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { buttonClasses } from "@/components/ui/button";
import type { PublicDoctorSummary } from "@/lib/domain/booking";
import { formatMoney } from "@/lib/format";

/** A doctor in the directory and on the landing page. */
export function DoctorCard({ doctor }: { doctor: PublicDoctorSummary }) {
  return (
    <article className="flex h-full flex-col rounded-xl border border-border bg-surface p-5">
      <div className="flex items-start gap-3">
        <Avatar name={doctor.fullName} size="md" />
        <div className="min-w-0">
          <h3 className="font-semibold">
            <Link href={`/medicos/${doctor.slug}`} className="hover:text-primary">
              {doctor.title} {doctor.fullName}
            </Link>
          </h3>
          <p className="text-sm text-muted">{doctor.specialty}</p>
        </div>
      </div>
      <p className="mt-3 flex items-center gap-1.5 text-sm text-muted">
        <MapPin className="size-4 shrink-0" aria-hidden /> {doctor.clinicName} · {doctor.city}
      </p>
      {doctor.bio ? <p className="mt-2 line-clamp-2 text-sm">{doctor.bio}</p> : null}
      <div className="mt-auto flex items-end justify-between gap-3 pt-4">
        <div>
          {doctor.minPrice ? (
            <p className="text-sm">
              Desde <span className="tabular font-semibold">{formatMoney(doctor.minPrice)}</span>
            </p>
          ) : null}
          {doctor.offersVideo ? (
            <p className="mt-0.5 flex items-center gap-1 text-xs text-info">
              <Video className="size-3.5" aria-hidden /> También por videollamada
            </p>
          ) : null}
        </div>
        <Link href={`/medicos/${doctor.slug}`} className={buttonClasses()}>
          Ver horarios
        </Link>
      </div>
    </article>
  );
}
