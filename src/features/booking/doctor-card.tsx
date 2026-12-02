import Link from "next/link";
import { ArrowRight, MapPin, Video } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import type { PublicDoctorSummary } from "@/lib/domain/booking";
import { formatMoney } from "@/lib/format";

/** A doctor in the directory and on the landing page. The whole card opens their page. */
export function DoctorCard({ doctor }: { doctor: PublicDoctorSummary }) {
  return (
    <article className="relative flex h-full flex-col rounded-xl border border-border bg-surface p-5 transition-colors hover:border-primary-border">
      <div className="flex items-start gap-3">
        <Avatar name={doctor.fullName} size="md" />
        <div className="min-w-0">
          <h3 className="font-medium">
            <Link href={`/medicos/${doctor.slug}`} className="after:absolute after:inset-0 after:rounded-xl">
              {doctor.title} {doctor.fullName}
            </Link>
          </h3>
          <p className="text-sm text-muted">{doctor.specialty}</p>
        </div>
      </div>
      <p className="mt-4 flex items-center gap-2 text-sm text-muted">
        <MapPin className="size-4 shrink-0" strokeWidth={1.5} aria-hidden /> {doctor.clinicName} · {doctor.city}
      </p>
      {doctor.offersVideo ? (
        <p className="mt-1 flex items-center gap-2 text-sm text-muted">
          <Video className="size-4 shrink-0" strokeWidth={1.5} aria-hidden /> También por videollamada
        </p>
      ) : null}
      {doctor.bio ? <p className="mt-4 line-clamp-2 text-sm leading-relaxed">{doctor.bio}</p> : null}
      <div className="mt-auto flex items-center justify-between gap-3 border-t border-border pt-4">
        <p className="text-sm text-muted">
          {doctor.minPrice ? (
            <>
              Desde <span className="tabular font-medium text-foreground">{formatMoney(doctor.minPrice)}</span>
            </>
          ) : null}
        </p>
        <span className="flex items-center gap-1.5 text-sm font-medium text-primary">
          Ver horarios <ArrowRight className="size-4" aria-hidden />
        </span>
      </div>
    </article>
  );
}
