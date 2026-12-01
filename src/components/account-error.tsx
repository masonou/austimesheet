import { CircleAlert } from "lucide-react";
import styles from "./account-error.module.css";

export function AccountError({ id, message }: { id?: string; message: string }) {
  return (
    <p className={styles.alert} id={id} role="alert">
      <CircleAlert size={18} aria-hidden="true" />
      <span>{message}</span>
    </p>
  );
}
