import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { Brand } from "@/components/brand";
import { VenueEnquiry } from "./venue-enquiry";
import styles from "./register.module.css";

export const metadata: Metadata = {
  title: "Register your venue",
  description: "Request a Shiftbook workspace for your hospitality venue.",
};

export default function RegisterPage() {
  return (
    <div className={styles.page}>
      <header className="topbar">
        <Brand />
        <Link className="quiet-link" href="/account/sign-in">
          Staff sign in
        </Link>
      </header>
      <main className={styles.main}>
        <Link href="/" className={styles.back}>
          <ArrowLeft size={16} aria-hidden /> Back to Shiftbook
        </Link>
        <VenueEnquiry />
      </main>
    </div>
  );
}
