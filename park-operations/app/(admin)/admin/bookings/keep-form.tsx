"use client";

// A form whose typed values stay when the server answers with an error. React resets a <form action>
// after every submit; calling the action from onSubmit inside a transition does not, so the fields keep
// what was typed and the error is shown above the buttons. On success the action redirects.
import { startTransition, useActionState, type CSSProperties, type ReactNode } from "react";
import type { BookingFormState } from "@/app/actions/bookings";
import { ServerText } from "@/components/server-text";

export function KeepForm(props: {
  action: (prev: BookingFormState, fd: FormData) => Promise<BookingFormState>;
  className?: string;
  style?: CSSProperties;
  children: ReactNode;
}) {
  const [state, run, pending] = useActionState(props.action, {});
  return (
    <form
      className={props.className}
      style={props.style}
      onSubmit={(e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        startTransition(() => run(fd));
      }}
      aria-busy={pending}
    >
      {state.error && (
        <div className="ui-banner" role="alert" key={state.at}>⚠ <ServerText text={state.error} /></div>
      )}
      <fieldset disabled={pending} style={{ border: 0, padding: 0, margin: 0, minWidth: 0, display: "contents" }}>
        {props.children}
      </fieldset>
    </form>
  );
}
