import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { formatDate } from "@/lib/format";
import {
  PRIVACY_CONSENT_RESTORE_POLICY,
  consentState,
  consentTrust,
  noticeVersionLabel,
  sortConsents,
  type PrivacyConsent,
} from "@/lib/domain/privacy";
import type { TimeZone } from "@/lib/domain/time-zones";
import { CONSENT_EVENT, CONSENT_TRUST_LABEL } from "./consent-labels";
import { RevokeConsentForm } from "./revoke-consent-form";

const RECENT = 5;

function ConsentLine({ consent, timeZone, ignored }: { consent: PrivacyConsent; timeZone: TimeZone; ignored: boolean }) {
  return (
    <li className="text-sm">
      <span className="font-medium">{CONSENT_EVENT[consent.event]}</span> el aviso{" "}
      <span className="font-medium">{noticeVersionLabel(consent.noticeVersion)}</span>
      <span className="block text-xs text-muted">
        {formatDate(consent.occurredAt, "medium", timeZone)} · {CONSENT_TRUST_LABEL[consentTrust(consent)]}
      </span>
      {ignored ? <span className="block text-xs text-muted">Sin efecto: posterior a la revocación</span> : null}
    </li>
  );
}

export function PrivacyConsentsCard({
  patientId,
  consents,
  timeZone,
}: {
  patientId: string;
  consents: readonly PrivacyConsent[];
  timeZone: TimeZone;
}) {
  const { status, deciding, ignoredAfterRevocation } = consentState(consents, PRIVACY_CONSENT_RESTORE_POLICY);
  const ignored = new Set(ignoredAfterRevocation);
  const history = sortConsents(consents);
  const recent = history.slice(0, RECENT);
  const older = history.slice(RECENT);

  return (
    <Card>
      <CardHeader title="Privacidad" />
      <CardContent>
        {deciding ? (
          <p className="text-sm">
            {status === "granted" ? "Consintió" : "Revocó"} el aviso{" "}
            <span className="font-semibold">{noticeVersionLabel(deciding.noticeVersion)}</span> el{" "}
            <span className="font-semibold">{formatDate(deciding.occurredAt, "medium", timeZone)}</span> ·{" "}
            {CONSENT_TRUST_LABEL[consentTrust(deciding)]}
          </p>
        ) : (
          <p className="text-sm text-muted">Sin consentimiento.</p>
        )}

        {history.length > 0 ? (
          <div className="mt-4 border-t border-border pt-3">
            <h3 className="text-xs font-medium text-muted">Historial</h3>
            <ul className="mt-2 space-y-3">
              {recent.map((consent) => (
                <ConsentLine key={consent.id} consent={consent} timeZone={timeZone} ignored={ignored.has(consent.id)} />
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
                    <ConsentLine key={consent.id} consent={consent} timeZone={timeZone} ignored={ignored.has(consent.id)} />
                  ))}
                </ul>
              </details>
            ) : null}
          </div>
        ) : null}
        {status !== "revoked" ? <RevokeConsentForm patientId={patientId} /> : null}
      </CardContent>
    </Card>
  );
}
