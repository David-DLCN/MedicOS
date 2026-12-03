"use client";

import { useId, useState } from "react";
import { cn } from "@/lib/utils";
import { formatMxPhone, phoneDigits } from "@/lib/domain/phone";

/** 10-digit Mexican phone with a fixed +52 prefix; groups digits as they are typed. */
export function PhoneInput({
  name,
  defaultValue = "",
  invalid = false,
  required = false,
  disabled = false,
  id,
  describedBy,
}: {
  name: string;
  defaultValue?: string;
  invalid?: boolean;
  required?: boolean;
  disabled?: boolean;
  /** Lets a surrounding <label htmlFor> name the field. */
  id?: string;
  /** Extra ids (field hint or error) read after the label. */
  describedBy?: string;
}) {
  const hintId = useId();
  const [digits, setDigits] = useState(phoneDigits(defaultValue).slice(0, 10));
  const complete = digits.length === 10;
  return (
    <div className="mt-1">
      <div
        className={cn(
          "flex h-10 items-center rounded-lg border bg-surface focus-within:border-primary has-disabled:bg-surface-muted has-disabled:text-muted focus-within:outline-2 focus-within:outline-primary/20",
          invalid ? "border-danger" : "border-border",
        )}
      >
        <span className="border-r border-border px-3 text-sm text-muted">+52</span>
        <input
          type="tel"
          inputMode="numeric"
          autoComplete="tel-national"
          required={required}
          disabled={disabled}
          value={complete ? formatMxPhone(digits) : digits}
          onChange={(event) => setDigits(phoneDigits(event.target.value).slice(0, 10))}
          placeholder="81 1234 5678"
          id={id}
          aria-invalid={invalid || undefined}
          aria-describedby={[describedBy, hintId].filter(Boolean).join(" ")}
          className="h-full w-full rounded-r-lg bg-transparent px-3 text-sm outline-none"
        />
      </div>
      <input type="hidden" name={name} value={digits} />
      <span
        id={hintId}
        className={cn("mt-1 block text-xs", digits.length > 0 && !complete ? "text-danger" : "text-subtle")}
      >
        {digits.length > 0 && !complete
          ? `Faltan ${10 - digits.length} dígitos (son 10 con lada).`
          : "10 dígitos, con lada."}
      </span>
    </div>
  );
}
