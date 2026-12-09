"use client";

import { useId, useRef, useState, useTransition, type FormEvent } from "react";
import { CheckCircle2, Send } from "lucide-react";
import { AccountError } from "./account-error";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import {
  contactMessageLimit,
  validateContactInput,
  type ContactAction,
  type ContactIdentity,
  type ContactResult,
} from "@/lib/contact";
import styles from "./contact.module.css";

export function ContactForm({
  submitAction,
  identity,
  sample = false,
}: {
  submitAction: ContactAction;
  identity?: ContactIdentity;
  sample?: boolean;
}) {
  const id = useId();
  const formRef = useRef<HTMLFormElement>(null);
  const [result, setResult] = useState<ContactResult>({});
  const [pending, startTransition] = useTransition();

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const fields = new FormData(event.currentTarget);
    const input = {
      message: String(fields.get("message") ?? ""),
      ...(!identity
        ? {
            name: String(fields.get("name") ?? "").trim(),
            email: String(fields.get("email") ?? "").trim(),
          }
        : {}),
    };
    const issue = validateContactInput(input, !identity);
    if (issue) {
      setResult(issue);
      (
        formRef.current?.elements.namedItem(issue.field!) as HTMLElement | null
      )?.focus();
      return;
    }
    setResult({});
    startTransition(async () => {
      try {
        setResult(await submitAction(input));
      } catch {
        setResult({
          error: "We couldn’t send your message. Please try again.",
        });
      }
    });
  }

  if (result.sentTo)
    return (
      <div
        className={styles.success}
        role="status"
        tabIndex={-1}
        ref={(element) => element?.focus()}
      >
        <CheckCircle2 size={24} aria-hidden="true" />
        <div>
          <strong>
            {sample
              ? "Demo message received."
              : "Thanks, we’ve received your message."}
          </strong>
          <p>
            {sample
              ? "This is a preview. No email was sent."
              : `We’ll reply to ${result.sentTo}.`}
          </p>
        </div>
      </div>
    );

  const descriptionId = id + "-description";
  const errorId = id + "-error";
  return (
    <form
      ref={formRef}
      className={styles.form}
      onSubmit={submit}
      onChange={() => setResult({})}
      noValidate
    >
      <p className={styles.hint} id={descriptionId}>
        {identity ? (
          <>
            We’ll reply to <strong>{identity.email}</strong>{" "}
          </>
        ) : (
          "Leave your details and we’ll get back to you by email."
        )}
      </p>
      {!identity && (
        <>
          <label htmlFor={id + "-name"}>Your name</label>
          <Input
            id={id + "-name"}
            name="name"
            autoComplete="name"
            required
            maxLength={120}
            readOnly={pending}
            aria-invalid={result.field === "name"}
            aria-describedby={result.field === "name" ? errorId : undefined}
          />
          <label htmlFor={id + "-email"}>Email address</label>
          <Input
            id={id + "-email"}
            name="email"
            type="email"
            autoComplete="email"
            required
            maxLength={254}
            readOnly={pending}
            aria-invalid={result.field === "email"}
            aria-describedby={result.field === "email" ? errorId : undefined}
          />
        </>
      )}
      <textarea
        id={id + "-message"}
        name="message"
        rows={6}
        maxLength={contactMessageLimit}
        required
        readOnly={pending}
        placeholder="How can we help?"
        aria-label="Your message"
        aria-invalid={result.field === "message"}
        aria-describedby={
          descriptionId + (result.field === "message" ? " " + errorId : "")
        }
      />
      {result.error && <AccountError id={errorId} message={result.error} />}
      <Button type="submit" disabled={pending}>
        <Send size={17} aria-hidden="true" /> {pending ? "Sending…" : "Send"}
      </Button>
    </form>
  );
}
