import Link from "next/link";
import { ArrowRight, MapPin, Video } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { buttonClasses } from "@/components/ui/button";
import type { PublicDoctorSummary } from "@/lib/domain/booking";
import { formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";

/** A doctor in the directory and on the landing page. The whole card opens their page. */
export function DoctorCard({ doctor }: { doctor: PublicDoctorSummary }) {
  return (
    <article className="group relative flex h-full flex-col rounded-xl border border-border bg-surface p-5 shadow-sm transition-[border-color,box-shadow] hover:border-primary-border hover:shadow-md focus-within:border-primary">
      <div className="flex items-start gap-3">
        <Avatar name={doctor.fullName} size="md" />
        <div className="min-w-0">
          <h3 className="font-medium">
            <Link
              href={`/medicos/${doctor.slug}`}
              className="outline-none after:absolute after:inset-0 after:rounded-xl group-hover:text-primary"
            >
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
              Desde <span className="tabular font-semibold text-foreground">{formatMoney(doctor.minPrice)}</span>
            </>
          ) : null}
        </p>
        {/* Looks like a button; the whole card is the link. */}
        <span
          aria-hidden
          className={cn(
            buttonClasses({ variant: "soft", className: "h-10" }),
            "group-hover:bg-primary group-hover:text-primary-foreground",
          )}
        >
          Ver horarios <ArrowRight className="size-4" />
        </span>
      </div>
    </article>
  );
}
