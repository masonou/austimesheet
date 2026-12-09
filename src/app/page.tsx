import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import {
  ArrowRight,
  ArrowUpRight,
  CalendarDays,
  Check,
  CirclePlay,
  Coffee,
  Croissant,
  Download,
  FileSpreadsheet,
  Martini,
  UtensilsCrossed,
} from "lucide-react";
import { Brand } from "@/components/brand";
import { venuePlan } from "@/lib/venue-plan";
import styles from "./landing.module.css";

export const metadata: Metadata = {
  title: "Timesheets for Australian hospitality venues",
  description:
    "Clock staff in on a shared tablet, review weekly timesheets and export hours for payroll. See Shiftbook pricing and register your venue.",
};

const registerPath = "/account/register";
const demoPath = "/preview/admin";
const annualSaving = venuePlan.monthly * 12 - venuePlan.yearly;
const includedFeatures = [
  "Unlimited employees",
  "Unlimited kiosks",
  "Employee dashboards",
  "Timesheet management",
  "Report exports",
  "No setup fees",
];

function RegisterLink({ compact = false }: { compact?: boolean }) {
  return (
    <Link
      className={compact ? styles.navButton : styles.primaryButton}
      href={registerPath}
    >
      Get started <ArrowRight size={17} aria-hidden />
    </Link>
  );
}

function ShiftReceipt() {
  return (
    <figcaption className={styles.receipt}>
      <div className={styles.receiptHeader}>
        <span className={styles.receiptDot} /> Sample shift record
      </div>
      <strong>Wattle Lane Café</strong>
      <dl>
        <div>
          <dt>Team member</dt>
          <dd>Alex Lee</dd>
        </div>
        <div>
          <dt>Clock in</dt>
          <dd>7:00 am</dd>
        </div>
        <div>
          <dt>Clock out</dt>
          <dd>1:00 pm</dd>
        </div>
      </dl>
      <div className={styles.receiptTotal}>
        <span>Shift total</span>
        <b>6h 00m</b>
      </div>
    </figcaption>
  );
}

function KioskExample() {
  return (
    <div className={styles.kioskExample}>
      <span className={styles.previewMeta}>Wattle Lane Café</span>
      <strong>
        7:00 <small>am</small>
      </strong>
      <span className={styles.pinDots}>● ● ● ● ● ●</span>
      <span className={styles.kioskStatus}>
        <Check size={13} /> Alex clocked in
      </span>
    </div>
  );
}

function TimesheetExample() {
  return (
    <div className={styles.sheetExample}>
      <div className={styles.sheetTitle}>
        <CalendarDays size={15} /> Weekly timesheet
      </div>
      {[
        ["AL", "Alex Lee", "18h 30m"],
        ["RN", "Ruby Nguyen", "6h 00m"],
        ["ST", "Sam Taylor", "10h 30m"],
      ].map(([initials, name, hours]) => (
        <div className={styles.sampleRow} key={initials}>
          <span>{initials}</span>
          <b>{name}</b>
          <small>{hours}</small>
        </div>
      ))}
    </div>
  );
}

function ExportExample() {
  return (
    <div className={styles.exportExample}>
      <div className={styles.workbook}>
        <FileSpreadsheet size={27} strokeWidth={1.5} />
        <div>
          <strong>Weekly hours</strong>
          <small>Excel workbook</small>
        </div>
      </div>
      <div className={styles.exportRow}>
        <span>16–22 Nov</span>
        <b>35h 00m</b>
      </div>
      <div className={styles.exportBar}>
        <Download size={13} /> Export
      </div>
    </div>
  );
}

const steps = [
  {
    title: "Clock-in on a tablet",
    text: "Each team member uses their PIN on a shared venue device to start and finish a shift.",
    visual: <KioskExample />,
    colour: styles.kioskArt,
  },
  {
    title: "Review the week",
    text: "See everyone’s hours together. Check split shifts, fix a missed clock-out and mark the shift as reviewed.",
    visual: <TimesheetExample />,
    colour: styles.sheetArt,
  },
  {
    title: "Export your hours",
    text: "Download reports for payroll, with weekday, Saturday and Sunday hours already split out.",
    visual: <ExportExample />,
    colour: styles.exportArt,
  },
];

export default function Home() {
  return (
    <div className={styles.landing}>
      <a className={styles.skipLink} href="#main-content">
        Skip to content
      </a>
      <header className={styles.header}>
        <div className={styles.headerInner}>
          <Brand />
          <nav className={styles.sectionNav} aria-label="Page sections">
            <a href="#how-it-works">How it works</a>
            <a href="#pricing">Pricing</a>
          </nav>
          <nav className={styles.accountNav} aria-label="Account">
            <Link className={styles.login} href="/account/sign-in">
              Sign in
            </Link>
            <RegisterLink compact />
          </nav>
        </div>
      </header>

      <main id="main-content">
        <section className={styles.hero} aria-labelledby="hero-title">
          <div className={styles.heroCopy}>
            <p className={styles.eyebrow}>
              <span /> Built for Australian hospitality
            </p>
            <h1 id="hero-title">
              Timesheets,
              <br />
              <em>served simple.</em>
            </h1>
            <p className={styles.intro}>
              Your team clocks-in on one tablet. You review their hours and
              export reports for payroll.
            </p>
            <div className={styles.heroActions}>
              <RegisterLink />
              <Link className={styles.demoButton} href={demoPath}>
                <CirclePlay size={19} strokeWidth={1.65} aria-hidden /> Try the
                demo
              </Link>
            </div>
            <a className={styles.priceNote} href="#pricing">
              Unlimited staff <span>·</span> ${venuePlan.monthly}/month or $
              {venuePlan.yearly}/year <ArrowUpRight size={13} aria-hidden />
            </a>
          </div>
          <figure className={styles.heroVisual}>
            <Image
              className={styles.heroImage}
              src="/images/cafe-service.webp"
              alt="A café barista pours steamed milk into a flat white beside the espresso machine."
              width={1448}
              height={1086}
              unoptimized
              preload
            />
            <ShiftReceipt />
          </figure>
        </section>

        <div className={styles.venueBand}>
          <div className={styles.venueList}>
            <span className={styles.bandLabel}>Made for</span>
            <ul aria-label="Types of venue">
              {[
                { name: "Cafés", Icon: Coffee },
                { name: "Restaurants", Icon: UtensilsCrossed },
                { name: "Bars & pubs", Icon: Martini },
                { name: "Bakeries", Icon: Croissant },
              ].map(({ name, Icon }) => (
                <li key={name}>
                  <Icon size={24} strokeWidth={1.45} aria-hidden />
                  {name}
                </li>
              ))}
            </ul>
          </div>
        </div>

        <section
          className={styles.walkthrough}
          id="how-it-works"
          aria-labelledby="how-title"
        >
          <div className={styles.sectionHeading}>
            <div>
              <p className={styles.eyebrow}>
                <span /> How it works
              </p>
              <h2 id="how-title">From clock-in to payroll.</h2>
            </div>
            <Link className={styles.textLink} href={demoPath}>
              Visit the sample café <ArrowUpRight size={16} aria-hidden />
            </Link>
          </div>
          <ol className={styles.steps}>
            {steps.map(({ title, text, visual, colour }, i) => (
              <li key={title} className={styles.step}>
                <div
                  className={`${styles.stepArt} ${colour}`}
                  aria-hidden="true"
                >
                  {visual}
                </div>
                <h3>
                  <span>{String(i + 1).padStart(2, "0")}</span>
                  {title}
                </h3>
                <p>{text}</p>
              </li>
            ))}
          </ol>
        </section>

        <section
          className={styles.pricing}
          id="pricing"
          aria-labelledby="pricing-title"
        >
          <div className={styles.pricingInner}>
            <div>
              {/* <p className={styles.eyebrow}>
                <span /> Venue pricing
              </p> */}
              <h2 id="pricing-title">
                One venue.
                <br />
                <em>Unlimited staff.</em>
              </h2>
              {/* <p className={styles.pricingText}>
                One simple price for your whole team. Every feature included,
                whichever way you pay.
              </p> */}
            </div>
            <div className={styles.plan}>
              <dl className={styles.rates}>
                <div className={styles.rate}>
                  <dt>Monthly</dt>
                  <dd className={styles.rateAmount}>
                    <strong>${venuePlan.monthly}</strong>
                    <span>/ month</span>
                  </dd>
                  <dd className={styles.billingNote}>Billed monthly</dd>
                  <dd>
                    <Link
                      className={styles.planLink}
                      href={registerPath + "?plan=monthly"}
                    >
                      Choose monthly
                    </Link>
                  </dd>
                </div>
                <div className={`${styles.rate} ${styles.annualRate}`}>
                  <dt>
                    Annual{" "}
                    <span className={styles.saving}>
                      Save{" "}
                      {Math.round(
                        (annualSaving / (venuePlan.monthly * 12)) * 100,
                      )}
                      %
                    </span>
                  </dt>
                  <dd className={styles.rateAmount}>
                    <strong>${venuePlan.yearly / 12}</strong>
                    <span>/ month</span>
                  </dd>
                  <dd className={styles.billingNote}>
                    ${venuePlan.yearly} billed annually
                  </dd>
                  <dd>
                    <Link
                      className={styles.planLink}
                      href={registerPath + "?plan=annual"}
                    >
                      Choose yearly
                    </Link>
                  </dd>
                </div>
              </dl>
              <p className={styles.currency}>
                All prices in AUD, per venue. Save ${annualSaving} a year with
                annual billing.
              </p>
              <div className={styles.included}>
                <h3>Everything you need. Included in both.</h3>
                <ul className={styles.featureList}>
                  {includedFeatures.map((feature) => (
                    <li key={feature}>
                      <Check size={18} strokeWidth={1.8} aria-hidden />
                      <span>{feature}</span>
                    </li>
                  ))}
                </ul>
              </div>
              <div className={styles.planAction}>
                <Link className={styles.primaryButton} href={registerPath}>
                  Get started
                </Link>
                <p>
                  Create your account, choose your billing option and start
                  using your venue after payment.
                </p>
              </div>
            </div>
          </div>
        </section>
      </main>

      <footer className={styles.footer}>
        <Brand />
        <div>
          <Link href={demoPath}>Sample workspace</Link>
          <Link href="/account/sign-in">
            Staff sign in <ArrowUpRight size={14} aria-hidden />
          </Link>
        </div>
      </footer>
    </div>
  );
}
