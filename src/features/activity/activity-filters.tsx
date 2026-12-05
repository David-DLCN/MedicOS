import Link from "next/link";
import type { ActivityKind } from "@/lib/domain/activity";
import { cn } from "@/lib/utils";
import { KIND_LABEL, activityHref, type ActivityParams } from "./activity-params";

/** Type filter (all / reads / changes). Plain links: shareable and no JavaScript needed. */
export function ActivityFilters({ params }: { params: ActivityParams }) {
  return (
    <nav aria-label="Filtrar actividad" className="-mx-1 mb-4 flex gap-1 overflow-x-auto px-1 pb-1">
      {(Object.keys(KIND_LABEL) as ActivityKind[]).map((kind) => {
        const active = params.kind === kind;
        return (
          <Link
            key={kind}
            href={activityHref(params, { kind })}
            aria-current={active ? "page" : undefined}
            className={cn(
              "inline-flex min-h-10 shrink-0 items-center rounded-lg px-4 text-sm font-medium transition-colors",
              "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary",
              active ? "bg-primary-soft text-primary" : "text-muted hover:bg-surface-muted hover:text-foreground",
            )}
          >
            {KIND_LABEL[kind]}
          </Link>
        );
      })}
    </nav>
  );
}
