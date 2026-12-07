import type { ReactNode } from "react";
import { Check } from "lucide-react";
import { Brand } from "@/components/brand";
import styles from "./register.module.css";

export function OnboardingShell({ step, children }: { step: number; children: ReactNode }) {
  return <div className={styles.page}>
    <header className="topbar"><Brand /></header>
    <main className={styles.main}>
      <ol className={styles.progress} aria-label="Registration progress">
        {["Account", "Verification", "Venue", "Payment"].map((name, i) =>
          <li key={name} data-complete={i + 1 < step} aria-current={i + 1 === step ? "step" : undefined}>
            <span aria-hidden>{i + 1 < step ? <Check size={14} /> : i + 1}</span>
            {name}{i + 1 < step && <span className="sr-only"> complete</span>}
          </li>)}
      </ol>
      {children}
    </main>
  </div>;
}
