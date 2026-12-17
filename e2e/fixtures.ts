import { test as base, expect } from "@playwright/test";

/**
 * Detector de problemas de CSP y de errores de página (T-010, pedido por T-007).
 * Es una fixture automática: toda prueba que importe `test` de este archivo falla al final si el
 * navegador reportó una violación de CSP, un error no capturado o un `console.error` no permitido.
 */

/** Único `console.error` tolerado: el 404 del favicon, que aún no existe (texto y URL deben coincidir). */
const ALLOWED_CONSOLE_ERRORS: readonly { text: RegExp; url: RegExp }[] = [
  { text: /Failed to load resource.*404/, url: /\/favicon\.ico$/ },
];

export interface Violation {
  source: string;
  detail: string;
}

interface Detector {
  violations: Violation[];
  /** Violaciones esperadas (solo el canario): se vacían y se devuelven. */
  drain(): Violation[];
}

export const test = base.extend<{ detector: Detector }>({
  detector: [
    async ({ context }, use) => {
      const violations: Violation[] = [];

      await context.exposeBinding("__csp", (_source, report: { directive: string; blocked: string; file: string }) => {
        violations.push({
          source: "securitypolicyviolation",
          detail: `${report.directive} bloqueó ${report.blocked} (${report.file})`,
        });
      });
      await context.addInitScript(() => {
        document.addEventListener(
          "securitypolicyviolation",
          (event) => {
            const bridge = (window as unknown as { __csp?: (r: object) => void }).__csp;
            bridge?.({
              directive: event.violatedDirective,
              blocked: event.blockedURI,
              file: event.sourceFile,
            });
          },
          true,
        );
      });

      context.on("console", (message) => {
        const text = message.text();
        if (/Content Security Policy/i.test(text)) {
          violations.push({ source: "consola CSP", detail: text });
        } else if (message.type() === "error" && !ALLOWED_CONSOLE_ERRORS.some((ok) => ok.text.test(text) && ok.url.test(message.location().url))) {
          violations.push({ source: "console.error", detail: `${text} (${message.location().url})` });
        }
      });
      const watchPage = (page: import("@playwright/test").Page) =>
        page.on("pageerror", (error) => violations.push({ source: "pageerror", detail: error.message }));
      context.pages().forEach(watchPage);
      context.on("page", watchPage);

      const detector: Detector = {
        violations,
        drain: () => violations.splice(0, violations.length),
      };
      await use(detector);

      expect(violations, "El navegador reportó violaciones de CSP o errores de página").toEqual([]);
    },
    { auto: true },
  ],
});

export { expect };
