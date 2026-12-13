import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { formatDate } from "@/lib/format";
import { currentConsent, noticeVersionLabel, sortConsents, type PrivacyConsent } from "@/lib/domain/privacy";
import type { TimeZone } from "@/lib/domain/time-zones";
import { CONSENT_CHANNEL, CONSENT_EVENT, CONSENT_VERIFICATION } from "./consent-labels";

const RECENT = 5;

function ConsentLine({ consent, timeZone }: { consent: PrivacyConsent; timeZone: TimeZone }) {
  return (
    <li className="text-sm">
      <span className="font-medium">{CONSENT_EVENT[consent.event]}</span> el aviso{" "}
      <span className="font-medium">{noticeVersionLabel(consent.noticeVersion)}</span>
      <span className="block text-xs text-muted">
        {formatDate(consent.occurredAt, "medium", timeZone)} · {CONSENT_CHANNEL[consent.channel]} ·{" "}
        {CONSENT_VERIFICATION[consent.verification]}
      </span>
    </li>
  );
}

export function PrivacyConsentsCard({
  consents,
  timeZone,
}: {
  consents: readonly PrivacyConsent[];
  timeZone: TimeZone;
}) {
  const current = currentConsent(consents);
  const history = sortConsents(consents);
  const recent = history.slice(0, RECENT);
  const older = history.slice(RECENT);

  return (
    <Card>
      <CardHeader title="Privacidad" />
      <CardContent>
        {current ? (
          <p className="text-sm">
            Aceptó el aviso <span className="font-semibold">{noticeVersionLabel(current.noticeVersion)}</span> el{" "}
            <span className="font-semibold">{formatDate(current.occurredAt, "medium", timeZone)}</span> ·{" "}
            {CONSENT_CHANNEL[current.channel]} · {CONSENT_VERIFICATION[current.verification]}
          </p>
        ) : (
          <p className="text-sm text-muted">Sin consentimiento registrado.</p>
        )}

        {history.length > 0 ? (
          <div className="mt-4 border-t border-border pt-3">
            <h3 className="text-xs font-medium text-muted">Historial</h3>
            <ul className="mt-2 space-y-3">
              {recent.map((consent) => (
                <ConsentLine key={consent.id} consent={consent} timeZone={timeZone} />
              ))}
            </ul>
            {older.length > 0 ? (
              <details className="group mt-2">
                <summary className="inline-flex min-h-10 cursor-pointer items-center text-sm font-medium text-primary hover:underline">
                  <span className="group-open:hidden">Ver todos ({history.length})</span>
                  <span className="hidden group-open:inline">Ver menos</span>
                </summary>
                <ul className="mt-1 space-y-3">
                  {older.map((consent) => (
                    <ConsentLine key={consent.id} consent={consent} timeZone={timeZone} />
                  ))}
                </ul>
              </details>
            ) : null}
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}
