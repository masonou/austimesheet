import { Mail, ArrowUpRight } from "lucide-react";
import { ContactForm } from "./contact-form";
import {
  contactWhatsAppUrl,
  type ContactAction,
  type ContactIdentity,
} from "@/lib/contact";
import styles from "./contact.module.css";

function WhatsAppIcon() {
  return (
    <svg
      width="22"
      height="22"
      viewBox="0 0 32 32"
      fill="none"
      aria-hidden="true"
    >
      <path
        d="M27.5 15.7a11.5 11.5 0 0 1-17.1 10.1L4 27.5l1.7-6.2A11.5 11.5 0 1 1 27.5 15.7Z"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinejoin="round"
      />
      <path
        d="M11.1 9.5c-.4-.1-.9 0-1.2.4-.5.6-.8 1.3-.8 2.2 0 3.8 6 9.6 9.9 9.6 1 0 2.1-.6 2.6-1.4.2-.4.3-.8.2-1.1-.1-.2-2.6-1.4-2.9-1.5-.3-.1-.5 0-.7.2l-1 1.2c-.2.2-.4.2-.7.1-1.8-.7-3.8-2.5-4.6-4.2-.1-.3-.1-.5.1-.7l.9-1c.2-.3.3-.5.1-.8l-1.2-2.7c-.2-.3-.4-.3-.7-.3Z"
        fill="currentColor"
      />
    </svg>
  );
}

export function ContactPanel({
  identity,
  venueName,
  submitAction,
  sample = false,
  title = "Have a question, problem, or feedback?",
}: {
  identity?: ContactIdentity;
  venueName?: string;
  submitAction: ContactAction;
  sample?: boolean;
  title?: string;
}) {
  return (
    <div className={styles.stack}>
      <h2 className={styles.hint}>{title}</h2>
      <section className={"panel " + styles.card} aria-label="Support options">
        <a
          className={styles.whatsappButton}
          href={contactWhatsAppUrl(venueName, identity?.name)}
          target="_blank"
          rel="noopener noreferrer"
        >
          <WhatsAppIcon /> Chat on WhatsApp{" "}
          <ArrowUpRight size={17} aria-hidden="true" />
        </a>
        <div className={styles.divider} aria-hidden="true">
          <span>OR</span>
        </div>
        <div className={styles.heading}>
          <Mail size={22} aria-hidden="true" />
          <h2>Send a message</h2>
        </div>
        <ContactForm {...{ identity, submitAction, sample }} />
      </section>
    </div>
  );
}
