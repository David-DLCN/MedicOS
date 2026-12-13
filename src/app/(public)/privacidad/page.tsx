import type { Metadata } from "next";
import { ACCESS_LOG_RETENTION_YEARS } from "@/lib/domain/activity";
import { PRIVACY_CONSENT_RETENTION_YEARS, PRIVACY_NOTICE_VERSION, noticeVersionLabel } from "@/lib/domain/privacy";

export const metadata: Metadata = { title: "Aviso de privacidad" };

/*
 * Aviso de privacidad integral para pacientes que agendan en línea (LFPDPPP).
 * BORRADOR: debe revisarlo un abogado antes de recibir datos reales, y cada
 * médico debe confirmar sus datos de contacto como responsable. La versión
 * sale de PRIVACY_NOTICE_VERSION (ADR 005 §1): si cambia el texto, cambia la
 * versión (nueva fila en privacy_notice_versions y constante nueva).
 */
export default function PrivacyPage() {
  return (
    <article className="mx-auto max-w-2xl space-y-5 text-sm leading-relaxed">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">Aviso de privacidad</h1>
        <p className="mt-1 text-muted">
          Para pacientes que agendan una cita en línea.{" "}
          <strong className="font-semibold">Versión {PRIVACY_NOTICE_VERSION}</strong>, vigente desde{" "}
          {noticeVersionLabel(PRIVACY_NOTICE_VERSION)}.
        </p>
      </header>

      <section>
        <h2 className="font-semibold">¿Quién es responsable de tus datos?</h2>
        <p className="mt-1">
          El médico con quien agendas tu cita es el responsable del tratamiento de tus datos personales. Su nombre y su
          consultorio aparecen en su página y en la confirmación de tu cita. MedicOS es la plataforma que usa el médico
          para su agenda: trata tus datos solo por cuenta e instrucciones del médico, como encargado.
        </p>
      </section>

      <section>
        <h2 className="font-semibold">¿Qué datos pedimos?</h2>
        <p className="mt-1">
          Nombre, apellidos, fecha de nacimiento, número de celular y, si quieres, tu correo. Al agendar no te pedimos
          datos sobre tu salud.
        </p>
      </section>

      <section>
        <h2 className="font-semibold">¿Para qué los usamos?</h2>
        <ul className="mt-1 list-disc space-y-1 pl-5">
          <li>Agendar tu cita y apartar el horario.</li>
          <li>Confirmarla, recordártela y avisarte si hay algún cambio.</li>
          <li>Identificarte en el consultorio el día de tu consulta.</li>
          <li>
            Evitar reservas falsas o repetidas: por ejemplo, limitamos cuántas citas en línea se pueden apartar con un
            mismo celular o correo. Para esto usamos los datos que ya nos diste; no guardamos tu dirección IP.
          </li>
        </ul>
        <p className="mt-2">No usamos tus datos para publicidad ni los vendemos.</p>
      </section>

      <section>
        <h2 className="font-semibold">¿Con quién los compartimos?</h2>
        <p className="mt-1">
          Solo con el médico que elegiste. No los compartimos con otros médicos ni con terceros, salvo cuando una
          autoridad lo requiera conforme a la ley.
        </p>
      </section>

      <section>
        <h2 className="font-semibold">Datos de salud</h2>
        <p className="mt-1">
          En tu consulta, el médico registra en tu expediente datos sobre tu salud (motivo de consulta, diagnóstico,
          tratamiento). Son datos sensibles: solo los trata con tu consentimiento expreso y para atenderte. No se
          usan para ningún otro fin.
        </p>
      </section>

      <section>
        <h2 className="font-semibold">Registro de tu consentimiento</h2>
        <p className="mt-1">
          Cada vez que aceptas este aviso guardamos un registro con la fecha, la versión del aviso que aceptaste, el
          canal (por ejemplo, reserva en línea) y la cita con la que llegó. No guarda tu dirección IP ni copia tus
          datos. Se conserva <strong className="font-semibold">{PRIVACY_CONSENT_RETENTION_YEARS} años</strong>.
        </p>
        <p className="mt-2">
          Puedes revocar tu consentimiento en cualquier momento en el consultorio de tu médico. La revocación queda
          registrada y no borra los registros anteriores, que sirven como prueba de lo que aceptaste.
        </p>
      </section>

      <section>
        <h2 className="font-semibold">¿Quién ha visto tus datos?</h2>
        <p className="mt-1">
          Registramos cuándo se consultan o modifican tus datos y cuándo se usan los enlaces de tu cita o de tu
          factura. El registro solo anota qué se consultó o cambió y cuándo: no copia tu información ni guarda tu
          dirección IP. No se puede editar y se conserva{" "}
          <strong className="font-semibold">{ACCESS_LOG_RETENTION_YEARS} años</strong>.
        </p>
      </section>

      <section>
        <h2 className="font-semibold">Tus derechos (ARCO)</h2>
        <p className="mt-1">
          Puedes pedir acceder a tus datos, corregirlos, cancelarlos u oponerte a su uso, así como revocar tu
          consentimiento. Solicítalo directamente al consultorio de tu médico; te responderá en los plazos que marca la
          Ley Federal de Protección de Datos Personales en Posesión de los Particulares.
        </p>
      </section>

      <section>
        <h2 className="font-semibold">Cambios a este aviso</h2>
        <p className="mt-1">
          Si este aviso cambia, publicaremos la nueva versión en esta misma página con un número de versión nuevo, y
          te pediremos aceptarla en tu siguiente reserva.
        </p>
      </section>
    </article>
  );
}
