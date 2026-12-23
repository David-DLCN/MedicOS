import { startTransition, type FormEvent } from "react";

/**
 * `onSubmit` for a `<form action={action}>` that must keep what is on screen. React 19 resets the
 * form after its own `action`, even a failed one, which unchecks controlled checkboxes and moves
 * controlled selects back to their first option while React state keeps the old value. Calling the
 * action ourselves skips that reset; `action` stays on the form for submits before hydration.
 * (`onReset` cannot stop it: React ignores events fired while it commits.)
 */
export const submitWithoutReset = (action: (form: FormData) => void) => (event: FormEvent<HTMLFormElement>) => {
  event.preventDefault();
  const data = new FormData(event.currentTarget);
  startTransition(() => action(data));
};
