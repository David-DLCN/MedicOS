"use client";

import { useId, useMemo, useRef, useState } from "react";
import { Check, ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";

export interface ComboboxOption {
  value: string;
  label: string;
  /** Secondary text shown to the right (e.g. the state of a city). */
  hint?: string;
}

const normalize = (text: string) =>
  text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .trim();

/**
 * Searchable select: filters as the user types (accent- and case-insensitive)
 * and only accepts values from the list. The chosen value is submitted through
 * a hidden input named `name`, so it works inside plain <form action>.
 */
export function Combobox({
  name,
  options,
  defaultValue = "",
  placeholder,
  required = false,
  invalid = false,
  maxResults = 50,
  className,
  "aria-label": ariaLabel,
}: {
  name: string;
  options: ComboboxOption[];
  defaultValue?: string;
  placeholder?: string;
  required?: boolean;
  invalid?: boolean;
  maxResults?: number;
  className?: string;
  "aria-label"?: string;
}) {
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const initial = options.find((option) => option.value === defaultValue);
  const [value, setValue] = useState(initial?.value ?? "");
  const [query, setQuery] = useState(initial?.label ?? "");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);

  const results = useMemo(() => {
    const q = normalize(query);
    const matches = q
      ? options.filter((option) => normalize(`${option.label} ${option.hint ?? ""}`).includes(q))
      : options;
    // Options that start with the query first ("mon" → Monterrey before Ciudad Monclova).
    return [...matches]
      .sort((a, b) => Number(!normalize(a.label).startsWith(q)) - Number(!normalize(b.label).startsWith(q)))
      .slice(0, maxResults);
  }, [options, query, maxResults]);

  const choose = (option: ComboboxOption) => {
    setValue(option.value);
    setQuery(option.label);
    setOpen(false);
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setOpen(true);
      setActive((index) => Math.min(index + 1, results.length - 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActive((index) => Math.max(index - 1, 0));
    } else if (event.key === "Enter" && open && results[active]) {
      event.preventDefault();
      choose(results[active]!);
    } else if (event.key === "Escape") {
      setOpen(false);
    }
  };

  const selected = value !== "" && options.find((option) => option.value === value)?.label === query;

  return (
    <div className={cn("relative mt-1", className)}>
      <input type="hidden" name={name} value={selected ? value : ""} />
      <input
        ref={inputRef}
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-invalid={invalid || undefined}
        aria-label={ariaLabel}
        aria-activedescendant={open && results[active] ? `${listId}-${active}` : undefined}
        autoComplete="off"
        required={required}
        value={query}
        placeholder={placeholder}
        onChange={(event) => {
          setQuery(event.target.value);
          setValue("");
          setActive(0);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 120)}
        onKeyDown={onKeyDown}
        className={cn(
          "h-10 w-full rounded-lg border bg-surface pr-9 pl-3 text-sm focus:border-primary focus:outline-2 focus:outline-primary/20",
          invalid ? "border-danger" : "border-border",
        )}
      />
      <ChevronDown className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 text-subtle" aria-hidden />
      {open ? (
        <ul
          id={listId}
          role="listbox"
          className="absolute z-30 mt-1 max-h-64 w-full overflow-auto rounded-lg border border-border bg-surface py-1 text-sm shadow-lg"
        >
          {results.length === 0 ? (
            <li className="px-3 py-2 text-muted">Sin resultados. Revisa cómo lo escribiste.</li>
          ) : (
            results.map((option, index) => (
              <li
                key={option.value}
                id={`${listId}-${index}`}
                role="option"
                aria-selected={option.value === value}
                onMouseDown={(event) => {
                  event.preventDefault();
                  choose(option);
                }}
                onMouseEnter={() => setActive(index)}
                className={cn(
                  "flex cursor-pointer items-center justify-between gap-3 px-3 py-2",
                  index === active && "bg-surface-muted",
                )}
              >
                <span className="flex items-center gap-2">
                  {option.value === value ? <Check className="size-4 text-primary" aria-hidden /> : null}
                  {option.label}
                </span>
                {option.hint ? <span className="shrink-0 text-xs text-subtle">{option.hint}</span> : null}
              </li>
            ))
          )}
        </ul>
      ) : null}
    </div>
  );
}
