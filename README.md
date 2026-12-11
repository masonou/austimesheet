# Shiftbook

A weekly timesheet workspace and shared attendance kiosk for Australian hospitality teams. The app uses Next.js App Router, TypeScript, Tailwind CSS v4, locally owned shadcn/ui primitives and Supabase Auth/Postgres.

## Search indexing

The public sitemap is served at `https://www.shiftbook.com.au/sitemap.xml` and is
advertised in `/robots.txt`. It contains the canonical public homepage only;
account, workspace, API and demo routes are excluded. Add future public marketing
pages to `src/app/sitemap.ts`. After deploying, submit the sitemap URL in Google
Search Console → Sitemaps.

## Run locally

(bla bla bla)
Use Node.js 22.13 or newer and npm. From the repository root:

```sh
npm ci
npm run dev
```

Open [localhost:3000](http://localhost:3000). Keep the existing `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` in `.env.local`. For attendance and PIN management, configure the three server-only secrets described below. To check Git protection, run `git check-ignore -v .env.local` and `git ls-files -- .env.local`. The first reports the ignore rule and the second should print nothing.

| Route                                 | What works                                                                                                                                                                                                                                                                                                                                                                   |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/`                                   | Public landing page with a demonstration, pricing information and a venue registration link.                                                                                                                                                                                                                                                                                 |
| `/account/register`                   | Create an owner account, verify the emailed code, choose venue details and a plan, and continue to hosted Checkout.                                                                                                                                                                                                                                                          |
| `/account/register/password`          | Compatibility route for verified accounts from the earlier passwordless registration flow.                                                                                                                                                                                                                                                                                   |
| `/account/register/complete`          | Wait for webhook-confirmed activation and open the signed-in owner’s dashboard.                                                                                                                                                                                                                                                                                              |
| `/api/stripe/webhook`                 | Signature-verified Stripe payment and subscription notifications.                                                                                                                                                                                                                                                                                                            |
| `/account/sign-in`                    | Email/password sign-in for staff and administrators.                                                                                                                                                                                                                                                                                                                         |
| `/workspace`                          | Requires sign-in. Opens a sole membership directly, offers a choice for multiple memberships, or shows access instructions for an unassigned account.                                                                                                                                                                                                                        |
| `/workspace/[org]/employee`           | Real, read-only weekly sessions for the signed-in employee, with clock times, notes, review state and a weekly total.                                                                                                                                                                                                                                                        |
| `/workspace/[org]/admin`              | Workplace sessions, weekly navigation, employee filtering, a staff directory with PIN management, and kiosk status and revocation.                                                                                                                                                                                                                                           |
| `/preview/admin`, `/preview/employee` | Public, clearly labelled fictional data for Wattle Lane Café. Try the week of 16 November 2026, filter by Ruby for a split shift, or look at Sam’s Friday overnight shift. Visitors can edit shifts, manage employees, activate a kiosk and download reports. All demo changes live in tab memory and reset on refresh. The demo uses no Supabase credentials or migrations. |
| Kiosk host `/[restaurant-slug]`       | Restaurant-specific activation and employee PIN entry. Open the URL from Admin → Kiosks.                                                                                                                                                                                                                                                                                     |

The weekly window runs from local Monday midnight up to the following Monday. Each session shows its full elapsed duration using whole clock minutes: seconds and fractions are discarded from both clock-in and clock-out before calculating hours. For example, 07:00:59–13:30:59 counts as 07:00–13:30, or 6h 30m. This applies to existing records too. Weekly totals count only the portion of completed sessions inside that week, including over midnight and daylight-saving transitions. Open sessions appear as open and accrue no displayed total until closed.

Open **Filter by employee** on the weekly timesheet or the **Employee** field in **Add session** to see the active employees. Type part of a name to narrow the list, then click a match or select it with the arrow keys and **Enter**. On the weekly timesheet, choose **Filter** to apply the selection. Choose **All employees** and apply the filter to see every session for the week, including historical sessions for archived employees.

Session entry uses one **Work date**, clock-in and clock-out times, and **Finishes next day** for overnight shifts. The date is interpreted in the workplace timezone. Existing records spanning several days retain an editable clock-out date so they can be corrected. Open records can keep an empty clock-out time.

Sessions left open for 24 hours are flagged on Timesheets and Reports, including older open sessions that overlap the selected period. **Correct session** opens the record for an administrator to enter the actual finish. Open sessions contribute no payroll hours and are never automatically closed with a guessed time. Completed sessions lasting 24 hours or longer receive a report warning to check before payroll, and remain included in totals. Report previews show times with **Next day** or the actual number of days later; downloads retain full dates and timezone offsets.

## Paid venue registration and Stripe setup

The landing page and registration form display AUD $30/month or $270 billed annually ($22.50/month, saving $90 or 25% a year), with no free trial. One subscription covers one venue with unlimited staff and kiosks. The four steps are Account → Verification → Venue → Payment. The owner enters their name, email and password, verifies a six-digit code in the same tab, reviews their venue and billing, then pays through Stripe. The business is not currently registered for Australian GST, so automatic tax collection is disabled; both advertised amounts are final. Checkout accepts inclusive, exclusive and unspecified Price tax behavior because automatic tax is disabled and no manual tax rates are attached. The app checks the exact checkout total before redirecting to payment. Do not enable tax collection without reviewing the business’s registration and pricing requirements.

Before enabling checkout:

1. Apply pending migrations in order through [the onboarding checkout migration](supabase/migrations/20261207000100_onboarding_checkout.sql) before deploying the app. This migration adds service-only functions for unconfirmed owner lookup, retrying an edited venue, and saving its Stripe customer under a checkout lease. Existing tables and historical registrations are retained. In Supabase Auth, keep email/password and email confirmation enabled and set **Email OTP Length** to **6**. Check the email OTP expiry and verification rate limit for your project. OTP length is a project-wide email setting. The existing server-side Resend integration delivers the native signup code using its verified sender. Supabase-hosted email templates, SMTP and public client signup are not required for this registration flow.
2. Configure the server-only environment variables below. Keep sandbox and live credentials, Prices, portal configuration and webhook signing secrets in their matching environments. These variables must never have a `NEXT_PUBLIC_` prefix. Local `.env.local` is ignored by Git.
3. In the same Stripe environment, create one **Shiftbook — one venue** product and two licensed recurring Prices: AUD 3,000 cents ($30) every month and AUD 27,000 cents ($270) every year, quantity one. Inclusive, exclusive and unspecified tax behavior are supported while tax collection is disabled. There are no trial days, discounts, added tax, usage charges or per-seat charges. The application checks the amount, currency and recurrence before opening checkout, then verifies the exact hosted checkout total before redirecting. Existing subscription prices must remain configured while those subscriptions are in use.
4. Configure a Stripe customer portal that allows invoice history, payment-method updates and cancellation at the end of the billing period. Save its configuration ID. Billing-interval changes are not enabled in the initial portal configuration.
5. After deploying the webhook route, create a webhook event destination for `https://www.shiftbook.com.au/api/stripe/webhook` in the matching Stripe environment. Use snapshot events with the SDK’s API version (`2026-11-18.endive`). Subscribe to `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`, `invoice.paid` and `invoice.payment_failed`. Save the destination’s signing secret as `STRIPE_WEBHOOK_SECRET`. Stripe signatures authenticate this one endpoint; all other write endpoints retain their exact-Origin checks. Checkout stays unavailable until a webhook secret is configured.

```dotenv
STRIPE_SECRET_KEY=<sandbox-or-live-secret-key>
STRIPE_MONTHLY_PRICE_ID=<monthly-price-id>
STRIPE_ANNUAL_PRICE_ID=<annual-price-id>
STRIPE_PORTAL_CONFIGURATION_ID=<portal-configuration-id>
STRIPE_WEBHOOK_SECRET=<matching-webhook-signing-secret>
```

Checkout failure recovery also requires [20261211000300_checkout_failure_recovery.sql](supabase/migrations/20261211000300_checkout_failure_recovery.sql) before deploying the updated application. It adds a service-only function to release a failed request’s checkout lease so the owner can retry immediately. Confirm that the configured Stripe Prices match the current $30/month and $270/year totals; older $20/month and $180/year Prices are rejected before reserving a lease. Keep existing Prices available for their existing subscriptions.

### Local webhook testing

On this workstation, `stripe` resolves to the older `/usr/local/bin/stripe` (1.37.1). The newer CLI (1.55.20) is already installed at `~/.stripe/bin/stripe`. Use its full path; another global installation or update is not needed to run the listener.

In a terminal, check the version and start the sandbox webhook listener:

```sh
~/.stripe/bin/stripe --version
~/.stripe/bin/stripe listen --latest --all-snapshot --forward-to http://localhost:3000/api/stripe/webhook
```

The listener must be authenticated to the same sandbox as `STRIPE_SECRET_KEY`. If it reports an authentication error, run `~/.stripe/bin/stripe login` and select that sandbox, then run the listener again. `--all-snapshot` selects the event format this integration handles; forwarding requires an event-selection flag. `--latest` uses the latest event API version rather than the account’s older default.

Leave the listener running. Put its printed `whsec_…` signing secret in `.env.local` as `STRIPE_WEBHOOK_SECRET`, then start or restart `npm run dev` in a second terminal. If Next.js runs on a port other than 3000, change the forwarding URL to match. A listener secret is different from a Dashboard destination’s secret; use the latter for the deployed website.

Optionally, select the newer CLI for the current terminal session with `export PATH="$HOME/.stripe/bin:$PATH"`. Then `stripe --version` should report 1.55.20, and `stripe` can be used without its full path. This does not edit shell startup files or remove the older executable.

### Registration records and automatic onboarding

Owner signup creates an unconfirmed Supabase user with the supplied password. Supabase generates and verifies the signup code, and Resend delivers it. The existing email and network limits apply to creation and resends. An HTTP-only, signed continuation cookie remembers the pending address and account. Password login on another device can resume an unconfirmed owner. Email correction starts confirmation for the corrected address and requires the password again. An unconfirmed owner who has lost the password can use the existing rate-limited password recovery email. Staff invitations and recovery keep their existing links.

Landing-page plan choices are saved with the new account. The venue form detects supported Australian IANA timezones, saves preferences to the verified owner’s profile, and keeps a browser draft for immediate refreshes. Submitted venue, zone and billing details live in the private registration. The server uses verified identity and its configured Stripe Price IDs. It serializes checkout by owner, leases each attempt and saves a dedicated Stripe customer for the venue. A retry reuses the open session, and switching plans expires the previous session. Customer IDs remain scoped to the venue’s registration for billing portal isolation.

The signed webhook handler retrieves the canonical Stripe session and subscription, validates the price, quantity, amount, currency and registration identity, and records the result transactionally. Webhooks work even when the customer never returns to the site. Once payment is recorded for an active subscription and its verified owner has a password, `provision_paid_venue` locks the registration and creates the organisation, its timezone and one administrator membership in a single transaction. Replays return the same organisation ID. Failed or unpaid checkout does not create a venue or grant membership, and a session ID alone cannot access somebody else’s registration. The successful return opens the venue dashboard with links to add employees, activate a kiosk and manage the account.

Returning owners can sign in from `/account/register` to resume incomplete checkout or open a paid venue. Owners who pay and close the tab can sign in normally: the webhook creates their venue independently of the return page. Existing confirmed accounts retain their passwords and memberships. Earlier guest registrations can be claimed by the account that verifies the contact email; legacy unclaimed records are not provisioned automatically.

The floating venue setup tutorial uses [the tutorial migration](supabase/migrations/20261208000100_venue_tutorial.sql). Apply it after the onboarding checkout migration. Venue administrators see eight clickable tasks across workspace tabs, with completed tasks crossed off. Employee creation, kiosk activation, kiosk clock-in/out and session audit events record completion transactionally. A successfully generated CSV or Excel export completes the report task. Existing employee, kiosk, attendance and audit records are backfilled when the migration runs. Earlier report exports have no historical record, so that task completes on the next export.

Completion is shared by the venue and retained after employees are archived or kiosks removed. Minimization and permanent dismissal are saved separately for each administrator and venue. Dismissing an incomplete tutorial requires confirmation. Completed tutorials remain available until dismissed, and dismissal is permanent for that account at that venue. The widget refreshes progress every five seconds while the page is visible, on returning to the browser, and on workspace navigation. It appears for self-service venues with a linked owner registration. Employee workspaces and sample previews use their existing layouts.

As the database owner, inspect paid registrations whose automatic setup needs attention:

```sql
select id, paid_at, venue_name, contact_email, owner_user_id, subscription_status
from timesheet_private.venue_registrations
where paid_at is not null and organisation_id is null and subscription_status = 'active'
order by paid_at;
```

For a verified owner, retry the idempotent setup after resolving the reported error:

```sql
select public.provision_paid_venue('REPLACE_WITH_REGISTRATION_UUID');
```

For old, manually provisioned guest records without an owner account, the existing `link_paid_venue_registration(registration_uuid, organisation_uuid)` operator function remains available. Once a registration is linked, **Admin → Account → Manage billing** opens Stripe’s portal using the venue’s stored customer ID. Billing access is restricted to that venue’s administrators.

A venue scheduled to cancel can keep using attendance until its recorded period end. A payment failure has a seven-day grace period from the first `past_due` update, and payment recovery restores access when Stripe reports the subscription active. An ended, canceled, unpaid or paused subscription blocks attendance, timesheet edits and kiosk activation. Administrators can still export historical records, manage billing and revoke kiosks. Employees can still view their history. A venue without a linked Stripe registration keeps its existing access. Administrators of canceled venues can contact support about restarting service for the same venue.

Apply [the authentication limits migration](supabase/migrations/20261211000100_auth_attempt_limits.sql) and [the venue entitlement migration](supabase/migrations/20261211000200_venue_entitlement.sql) in order before deploying the security changes. The HTTPS cookie name changes at rollout, so existing app sessions need to sign in again. An email change started before deployment may need to be requested again. The kiosk uses a separate device credential.

Authentication budgets use Vercel's network header when available and a shared source bucket otherwise. The app limits password attempts across the app and kiosk login surfaces and separately limits owner code verification. Supabase still controls its own Auth endpoints, including refresh and direct API requests.

Legacy enquiries remain in `timesheet_private.venue_enquiries`. Run `npm test`, `npm run test:browser` and `npm run test:account-browser` for the isolated database and browser suites. The browser suite exercises all three registration entries, code verification and recovery, saved drafts, checkout retries, webhook delays and dashboard activation.

For the opt-in hosted sandbox test, configure the sandbox Stripe API key and Price IDs, then run:

```sh
STRIPE_CLI=~/.stripe/bin/stripe node --env-file=.env.local tests/stripe-sandbox-checkout.mjs
STRIPE_TEST_PLAN=annual STRIPE_CLI=~/.stripe/bin/stripe node --env-file=.env.local tests/stripe-sandbox-checkout.mjs
```

The first command tests monthly billing and the second tests yearly billing. The test starts its own local app and Stripe CLI listener, passes the listener’s signing secret privately to that app, and stops both when finished. Set `CHROME_PATH` if Chrome is installed elsewhere. It uses isolated Auth, email and database fixtures with real Stripe sandbox Checkout. It attempts a declined card, retries with a successful test card, checks the signed webhook and dashboard redirect, and cancels its test subscription. Sandbox transaction and customer history remain visible in Stripe. The sandbox Prices must also match the current $30 monthly / $270 annual amounts; older $20 / $180 sandbox Prices will fail validation.

For manual browser testing against your development app, keep the local listener from the instructions above running for the duration of checkout and payment confirmation. Its forwarding port and signing secret must match the development app. Reaching the success URL keeps the user on payment confirmation until the signed webhook records an active subscription.

Onboarding validation completed on 8 December 2026. All 68 automated tests, both browser suites, lint, TypeScript and the production build passed. The browser checks covered registration entries, existing account recovery, OTP configuration errors, incorrect and expired codes, resend limits, email correction, saved progress across devices, plan changes, payment cancellation, delayed and replayed webhooks, duplicate prevention, mobile layout, Australian timezones, employee authentication and tenant isolation. At the previous pricing, real hosted Stripe sandbox payments passed for monthly AUD 20 and yearly AUD 180, including a declined card followed by a successful retry, an HTTP 200 signed webhook, one provisioned venue and the dashboard redirect. The test subscriptions were cancelled. These hosted payment runs used isolated Auth, email and database fixtures. Hosted Supabase and inbox delivery were outside those automated runs.

### Switching from sandbox to live payments

The application code supports either mode. The live product was created separately from the sandbox; no sandbox import is needed. Use both Price IDs from that new live product. Stripe does not use the product ID (`prod_…`) as a checkout Price ID (`price_…`).

In the deployment provider (for example, Vercel → Project → Settings → Environment Variables), replace the existing sandbox values for the **Production** environment with these matching live values, then redeploy. Keep Preview and local development on sandbox values.

| Variable                         | Live value and where to find it                                                                                                                                                                                                                                                          |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `STRIPE_SECRET_KEY`              | Live server-side API key (`sk_live_…`) from [Stripe API keys](https://dashboard.stripe.com/apikeys).                                                                                                                                                                                     |
| `STRIPE_MONTHLY_PRICE_ID`        | `price_…` from the new live product's active AUD **$30 every month** Price.                                                                                                                                                                                                              |
| `STRIPE_ANNUAL_PRICE_ID`         | `price_…` from the same live product's active AUD **$270 every year** Price. The variable is named `ANNUAL`, not `YEARLY`.                                                                                                                                                               |
| `STRIPE_PORTAL_CONFIGURATION_ID` | `bpc_…` for the live [customer portal configuration](https://dashboard.stripe.com/settings/billing/portal). This is a configuration ID, not a portal URL. The variable is optional only when a suitable default live configuration has been saved; setting it explicitly is recommended. |
| `STRIPE_WEBHOOK_SECRET`          | `whsec_…` from the live webhook destination described below, not the sandbox destination or local CLI listener.                                                                                                                                                                          |

```dotenv
STRIPE_SECRET_KEY=sk_live_REPLACE_ME
STRIPE_MONTHLY_PRICE_ID=price_REPLACE_WITH_LIVE_MONTHLY
STRIPE_ANNUAL_PRICE_ID=price_REPLACE_WITH_LIVE_ANNUAL
STRIPE_PORTAL_CONFIGURATION_ID=bpc_REPLACE_WITH_LIVE_CONFIGURATION
STRIPE_WEBHOOK_SECRET=whsec_REPLACE_WITH_LIVE_ENDPOINT_SECRET
```

All five are server-only variables, without `NEXT_PUBLIC_`. This hosted-Checkout integration needs no Stripe publishable key, product ID variable or separate live-mode toggle. Existing Supabase, PIN encryption and email secrets do not change just because Stripe changes mode. Do not regenerate PIN secrets when switching Stripe accounts.

Complete these live-account settings before accepting payments:

1. Confirm both live Prices are active, in **AUD**, flat-rate licensed subscriptions billed every **1 month** / **1 year**, with any Price tax behavior (`inclusive`, `exclusive` or `unspecified`). Tax collection is disabled, so Price tax behavior does not change the total. The application verifies the exact checkout total before redirecting to payment. If a Price has the wrong immutable amount or billing interval, create a replacement Price and use its new ID. Keep automatic tax disabled to match the existing checkout behavior.
2. Save a live customer portal configuration allowing invoice history, payment-method updates and cancellation **at the end of the billing period**. Leave subscription price, quantity and billing-interval changes disabled.
3. In live mode, open [Workbench → Webhooks](https://dashboard.stripe.com/webhooks), create an event destination for **Your account**, choose **Snapshot** payloads with API version **`2026-11-18.endive`** (the installed Stripe SDK version), and set its URL to **`https://www.shiftbook.com.au/api/stripe/webhook`**. Subscribe to these seven events:

   ```text
   checkout.session.completed
   checkout.session.async_payment_succeeded
   customer.subscription.created
   customer.subscription.updated
   customer.subscription.deleted
   invoice.paid
   invoice.payment_failed
   ```

   Reveal that destination's signing secret and put it in `STRIPE_WEBHOOK_SECRET` in Production. Checkout stays unavailable until this secret is set. If using another deployed app domain, use its HTTPS origin in the webhook URL and configure `SHIFTBOOK_APP_ORIGIN` to match.

4. Confirm the production origins are `SHIFTBOOK_APP_ORIGIN=https://www.shiftbook.com.au` and `SHIFTBOOK_KIOSK_ORIGIN=https://kiosk.shiftbook.com.au`, pending migrations are applied, and the production email sender is configured. Redeploy after setting the live Stripe values.
5. Verify deployed account creation and email verification, then check that Checkout displays AUD $30 monthly or $270 annually. On the first authorized live purchase, confirm the payment webhook returns HTTP 200, exactly one venue is created, the dashboard opens and **Manage billing** works. Local fixture tests do not verify live account configuration or charge a live card.

Keep sandbox application data separate from production application data. Sandbox customers, subscriptions, payment records and test venues do not become live subscriptions when a key changes. If the production database already contains sandbox registrations, use a fresh owner account for the live flow and review those records separately; changing Stripe keys does not replace their stored sandbox customer or Checkout IDs. Do not clear existing production data as part of a key change.

See Stripe's [API keys](https://docs.stripe.com/keys), [webhook setup](https://docs.stripe.com/webhooks) and [portal configuration](https://docs.stripe.com/customer-management/configure-portal) documentation for the Dashboard setup.

## Phase 3C reporting

Open **Admin → Reports** to preview completed time and export a workbook. Use the current environment and install the locked dependencies with `npm ci` when deploying. The Excel writer runs on the server. Reporting uses the existing workplace membership checks, RLS and attendance tables. No SQL migration is required.

**This week** and **Last week** run Monday through Sunday in the workplace timezone. **Fortnight** starts on the chosen date and includes the following 13 days. A **Custom date range** includes both dates.

Choose **All employees** or **Selected employees**. With **Selected employees**, use **Search employees** to narrow the list of active employees and tick the names you want. Checked employees stay selected as you change the search. Choose **Apply filters** to update the report. Historical sessions for archived employees are included when you choose **All employees**.

**Export** downloads one Excel workbook immediately. A team workbook starts with an **Overview** showing workplace, period, generation date, timezone, employee hours and overall totals. The overview flags employees with pending sessions. Each employee tab contains one row per completed shift, local clock times, numeric hours by day category, review status, notes and a totals block. To share an individual workbook, explicitly select that employee alone and apply the filters before exporting. This creates a workbook with just that employee's worksheet.

A shift crossing midnight shows both clock dates on one row. A shift crossing the report boundary keeps its original clock minutes and carries a note explaining that its hours cover only the selected period. All hours come from elapsed time between clock minutes, split at local midnight, including on daylight-saving changes. Completed pending shifts count toward totals. A completed shift within the same clock minute contributes zero hours. Open and voided shifts contribute no hours.

**Rounding.** Excel and CSV use hundredths of an hour, calculated from whole clock minutes. Each employee's period total rounds once to the nearest hundredth, with half rounding up. Whole hundredths go to the day categories first, with any spare hundredths going to the largest fractions. Within each category, spare hundredths go to shifts with the most time still unrepresented across their columns. Category fractions and then chronological order break ties. Row, employee and overview totals therefore add up. The preview rounds each aggregate independently, so a team or category figure can differ slightly from the workbook. Stored seconds are retained for attendance history and request handling but never contribute to hours.

Report dates appear in the filenames. Each download reads current records, so corrections made since the preview appear in a fresh export.

**Try a fortnight.** In a Brisbane test workplace, record a shift from Friday 20 November 2026 at 22:00 through Saturday 21 November at 02:00. Select **Fortnight**, set the start to **16 November 2026**, select two employees, apply and export Excel. In the employee tab, this shift contributes one row with **2.00 weekday**, **2.00 Saturday** and **4.00 total hours**. Compare the employee totals with the Overview. Select only that employee and export again to verify the individual workbook.

A report covers up to 366 days, 100 explicitly selected employees (or all), a 5,000-person directory, 5,000 completed sessions and 20,000 daily allocations. A workbook supports up to 250 employees, and downloads are limited to 12 MiB. Use CSV or a smaller selection for larger workbooks.

## Account settings

Both roles have an **Account** tab. Users can save their own name, request an email change and choose **Change password** to receive a reset link. Administrators can also rename the venue; the kiosk URL stays the same. The screen includes the account role, venue timezone for administrators and sign-out. Employee name changes update the existing staff directory and report name.

Before deploying, apply [the account settings migration](supabase/migrations/20261202000100_account_settings.sql) and [the password reset delivery migration](supabase/migrations/20261202000200_password_reset_delivery.sql) in Supabase SQL Editor. These add scoped rename functions, synchronise the directory only when Auth commits a confirmed email change, and limit password-reset requests to one per account per minute across all venues. Administrator names use the signed-in Auth user's `full_name` metadata for display; authorisation continues to use database memberships.

Set the server-only `RESEND_KEY` in local and hosting environment settings. Password-reset emails are sent directly through the [Resend email API](https://resend.com/docs/api-reference/emails/send-email), using **Shiftbook <support@mail.shiftbook.com.au>** as the sender. An optional `RESEND_FROM` overrides this address with another verified sender. Supabase generates and validates the single-use recovery tokens; the app sends HTML and plain-text messages through Resend. Keys and recovery tokens are never returned in the password-request response or logged by application code. The signed-in Account tab reports delivery errors.

Apply [the forgot password migration](supabase/migrations/20261202000300_forgot_password.sql) to enable **Forgot password?** on sign-in. The link opens a separate page to enter an email address. It uses the same email template and per-account cooldown as the Account tab. A confirmed login receives the email, while the reset-request page shows the same confirmation for any valid address. Signed-out requests also have a limit of ten per ten minutes per network on Vercel. Other hosts share one source limit.

Email-change confirmations continue to use Supabase Auth's configured email provider. Keep **Secure email change** enabled so both the current and new inboxes confirm a change. Add `https://www.shiftbook.com.au/account/confirm**` and the corresponding configured deployment origin to Auth's allowed redirect URLs. For local development, allow `http://localhost:3000/account/confirm**`. Keep Supabase's default email-change confirmation links, and open those links in the browser where the change was requested.

Password-reset links can be opened in another browser or device. After Supabase verifies a recovery token, the app issues a signed, HttpOnly, 15-minute recovery cookie bound to that exact Auth user and session. Supabase's POST verification labels the session `otp`, so an AMR value alone must not authorise or reject the reset. Ordinary password/OTP sessions have no recovery permission. HEAD probes do not consume reset links. The reset form checks for matching passwords and at most 72 UTF-8 bytes. Supabase enforces the project's configured minimum length and other password rules, including rejection of the current password, at submission. A successful change clears recovery permission and signs out the user's sessions before returning to sign-in. The existing server-only `SUPABASE_SECRET_KEY` signs the cookie with a dedicated purpose prefix; rotating this key invalidates outstanding recovery cookies. The public demo keeps name, email and venue changes in tab memory and sends no real emails.

Run `npm test`, `npm run typecheck` and `npm run test:account-browser` to check the migration permissions, account editing, confirmed email changes, delivery failures, resend cooldown and password recovery in a fresh browser. The browser workflow explicitly redirects Resend requests to an isolated local email fixture with a dummy key; it never sends real email or changes production accounts.

## Admin support

The final **Support** tab offers WhatsApp and a message form in one card with an **OR** divider. WhatsApp opens `+61 459 835 820` with an introduction containing the administrator’s name and venue; the user reviews and sends it in WhatsApp.

Apply [the contact email migration](supabase/migrations/20261203000100_contact_email.sql) before using the live form. It permits active administrators to reserve one email per minute across their venues. Only cooldown timestamps are stored. The existing server-only `RESEND_KEY` and optional `RESEND_FROM` send email to **mason.shiftbook@outlook.com**, using **Shiftbook <support@mail.shiftbook.com.au>** by default. [Resend email API](https://resend.com/docs/api-reference/emails/send-email).

The form asks signed-in administrators only for a message (up to 5,000 characters). The server resolves the current name, email, account ID and venue and labels the email **Admin dashboard**, with the page path. Reply-To is the administrator’s account email. Success appears after Resend accepts delivery; failures keep the message for retry or WhatsApp. The public demo simulates success without sending email.

[ContactForm](src/components/contact-form.tsx), [ContactPanel](src/components/contact-panel.tsx), [validation and WhatsApp links](src/lib/contact.ts), [email content](src/lib/contact-email-content.ts) and [server email delivery](src/lib/contact-email.ts) are shared with the public homepage contact section below pricing. Public visitors provide their name, email and message, or open WhatsApp with a general Shiftbook enquiry. Messages go to the same support inbox with **Public website** as their source and the visitor’s validated address as Reply-To. No sign-in is required.

Before deploying the homepage form, apply [20261209000100_public_contact_email.sql](supabase/migrations/20261209000100_public_contact_email.sql). The existing `RESEND_KEY`, optional `RESEND_FROM` and `SUPABASE_SECRET_KEY` are reused. The server action requires the exact app Origin and a service-only database reservation: ten attempts per source per hour and one per email per minute, including delivery failures. Counters store only keyed hashes and timestamps, enable RLS, deny direct client access and expire after a day. On Vercel the source uses the platform’s `x-vercel-forwarded-for`; other hosts use a shared source limit. If configuration or the migration is missing, sending fails with the WhatsApp alternative available. `npm test` and `npm run test:account-browser` cover public and dashboard validation, permissions, limits, email escaping, desktop/mobile layouts and delivery through a local email fixture.

## Employee dashboard invitations

A workplace PIN is six digits and is used for kiosk attendance. Employees choose their own separate dashboard passwords. Adding an email when creating an employee, or selecting **Enable dashboard access** on an existing profile, sends a Resend invitation containing their current PIN and a single-use password setup link. The profile shows **Invitation pending** until setup succeeds. The employee then goes directly to their dashboard; subsequent visits use email/password sign-in. No dashboard password is shown to the administrator.

For an existing installation with dashboard provisioning and password reset delivery installed, apply only [20261203000200_employee_invitations.sql](supabase/migrations/20261203000200_employee_invitations.sql) before deploying this change. Keep the existing `RESEND_KEY`, optional `RESEND_FROM`, Supabase configuration and PIN encryption key. Existing linked accounts, passwords, PINs and shifts are preserved. For a fresh project, apply all migrations in order; the original provisioning prerequisites are documented below.

New accounts receive an undisclosed random bootstrap password and an inactive employee membership atomically during Auth provisioning. Supabase [generates](https://supabase.com/docs/reference/javascript/auth-admin-generatelink) and [verifies](https://supabase.com/docs/reference/javascript/auth-verifyotp) the recovery token used for setup. A signed, session-bound recovery cookie also binds the invitation nonce and recipient email. After the employee saves their chosen password, a server-only function rechecks the current invitation, active employee and active sponsoring administrator before enabling their membership. Resending or changing a pending recipient rotates the nonce and invalidates outstanding setup permission. On activation, database role checks admit the successful setup session and later sign-in sessions, while excluding older invitation sessions even if their JWT has not expired. Invitation and password-reset sends share a one-minute per-account cooldown. A failed send leaves access pending and offers **Resend invitation**. PINs are decrypted only on the server through the existing audited read; no PIN or invitation token is returned to the admin UI or logged. Legacy PINs without a readable envelope must be reassigned before an invitation can be sent.

### Which SQL to run

1. In **Supabase → SQL Editor → New query**, this read-only check identifies the prerequisite and the two versions of the unapplied draft:

   ```sql
   select to_regprocedure('public.create_employee(uuid,uuid,text,text,text,text)') is not null as onboarding_installed,
          to_regprocedure('public.prepare_login_change(uuid,uuid,uuid,text,text,text,text)') is not null as old_pin_draft_installed,
          to_regprocedure('public.prepare_dashboard_login(uuid,uuid,uuid,text,text)') is not null as password_rollout_installed;
   ```

2. For **true, false, false**, review and run **only** the complete [20261122000100_employee_pin_login.sql](supabase/migrations/20261122000100_employee_pin_login.sql) once as the project database owner. The existing filename retains its migration version. A missing prerequisite requires applying only the missing earlier migrations in order. If the old PIN draft is present, stop and review the installed schema before choosing an upgrade. If the password rollout is already installed, skip it.
3. Open a fresh SQL Editor tab and paste the **whole revised file**, including `begin` and `commit`. Review the target project, table name, immediate `ENABLE ROW LEVEL SECURITY`, grants, and four retired invitation permissions. Choose **Run** with no partial selection. Using Studio's published checks, neither a destructive-query warning nor a missing-RLS warning is expected for the full revised SQL. If Studio asks for a general confirmation and the displayed changes match this review, choose **Run query**. If it specifically reports missing RLS, cancel and verify the complete SQL. The migration supplies its own RLS statement. [Studio query checks](https://github.com/supabase/supabase/blob/master/apps/studio/components/interfaces/SQLEditor/SQLEditor.utils.ts) · [Studio confirmation options](https://github.com/supabase/supabase/blob/master/apps/studio/components/interfaces/SQLEditor/RunQueryWarningModal.tsx)
4. Under **Authentication → Sign In / Providers**, enable email/password and keep the project's password strength, rate limits and email-confirmation settings. On a private dedicated project, public signup can stay disabled. The server calls `admin.createUser` with an explicit fresh user ID and `email_confirm: true`, while the new invitation migration keeps workplace access inactive until the recipient follows the emailed link and chooses a password. Email delivery uses the existing Resend API integration. Keep the existing app environment variables, including the server-only Supabase secret and both kiosk PIN keys. [Supabase admin provisioning](https://supabase.com/docs/reference/javascript/auth-admin-createuser).

### Audit of the withdrawn PIN-login draft

| Previous statement or object                                                                                                                                                    | Effect and decision                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DROP FUNCTION` on `prepare_employee_invite`, `finish_employee_invite`, `employee_invite_details` and `accept_employee_invite`                                                  | Removed four APIs. Retiring their execution permissions is sufficient to stop outstanding Shiftbook invitations granting a membership. The revised file revokes those permissions and retains the functions and historical invitation rows.                                                                                                                                                                                                                                                                                                   |
| `DELETE FROM auth.one_time_tokens` for bound recipients, and `UPDATE auth.users` to clear `confirmation_token`, `recovery_token`, `confirmation_sent_at` and `recovery_sent_at` | Could invalidate an unrelated confirmation or recovery request for a recipient. Both statements were removed. Supabase-issued links follow their existing Auth expiry.                                                                                                                                                                                                                                                                                                                                                                        |
| New private tables `login_changes` and `login_limits`                                                                                                                           | Stored pending credential-change information and rate-limit buckets. Both had revoked client grants but neither enabled RLS. The revised file creates only `timesheet_private.dashboard_login_changes`, enables RLS in the same transaction, and revokes all table privileges from PUBLIC, anonymous, authenticated and service roles. It has zero client policies. Its owner accesses it through narrowly granted definer functions.                                                                                                         |
| Runtime deletes inside functions                                                                                                                                                | The completed-change trigger deleted the consumed `login_changes` row. The form limiter deleted stale `login_limits` rows, and the password hook deleted an account's failure counter on successful verification. Other writes in those routines replaced pending operation details on retry, advanced or reset rate-limit counters and consumed short-lived sign-in permits. These were runtime operations. The revised code records completion on the single per-employee operation row and uses standard Supabase password authentication. |
| PIN setter rename, grants, function replacements and triggers                                                                                                                   | The old draft renamed `set_employee_pin`, replaced the profile and `my_role` functions, added `employees.pin_login_since` and an index, and installed credential, membership and session triggers. At runtime it could overwrite PIN verifiers/envelopes, change credential revisions, and deny previously usable sessions through existing RLS policies. This revision keeps the installed PIN setter, role checks, memberships and policies. It updates the admin profile function to show dashboard status.                                |

Applying the revised migration performs no data backfill, account reset, token cleanup, deletion or policy replacement. Later, a successful explicit admin action can create an employee membership, link its employee row, update the login address, or replace the Supabase password. The operation table contains request metadata only. A conflicting or superseded operation rolls back inside the Auth transaction.

### Verify onboarding

1. In **Admin → Employees → Add Employee**, enter a name, an unused email and a chosen or generated kiosk PIN. Check the invitation email includes that PIN. Open the link in a separate browser, choose and confirm a password, and select **Create account**. The employee dashboard opens. The profile changes from **Invitation pending** to **Linked**. Reusing the link fails.
2. Use **Change PIN**, then verify the existing dashboard password still works. Select **Send password reset → Send reset link**. The old password keeps working until the employee saves a new one through the email link. Changing the password preserves the kiosk PIN.
3. Omit email to add kiosk-only staff. **Enable dashboard access** sends the invitation while preserving historical shifts. An already-registered address requires a different unused address for a new account. A delivery failure leaves the employee pending; use **Resend invitation** after the cooldown. Changing a pending recipient sends a new invitation to that address. Deactivated employees and invitations sponsored by a revoked administrator cannot complete setup.
4. Existing linked employees keep their current login, password and history. Active single-workplace employee accounts can receive a password reset or have their login email changed. Accounts with administrator or other workplace memberships, elevated Auth roles or non-email providers are excluded from these admin controls. Deactivation removes access to that workplace and its kiosk. The public demo simulates invitations and resets without sending email.

## Phase 3A timesheet management

**Upgrade an existing Phase 2 workplace.** In the target Supabase project's **SQL Editor → New query**, paste and run the complete [Phase 3A migration](supabase/migrations/20261121000200_timesheet_management.sql) once as the database owner. Use this read-only check first if unsure whether it has run:

```sql
select to_regprocedure('public.manage_work_session(uuid,uuid,uuid,text,bigint,timestamptz,timestamptz,text,text)') is not null as phase_3a_installed;
```

If the result is true, skip the migration. Deploy or restart the application after applying the SQL. Use the existing environment variables. The migration extends the original session and audit tables and replaces the overlap constraint inside a transaction. Apply it during a quiet interval, because PostgreSQL locks the sessions table while rebuilding the constraint. Existing clock receipts, device attribution, review information and legacy edit history are preserved.

**Try a correction in a test workplace.**

1. Sign in as an administrator, navigate to the week containing **19 November 2026**, and choose **Add session**. Select an employee, set **17:00** and **22:30** on that date, and optionally enter **Missed clock-in** in **Note**. Use a past interval free of other sessions. Verify **Manual entry**, **Pending** and a **5h 30m** contribution to the weekly total.
2. Open the row and select **Mark Reviewed**. Open it again and choose **Reopen for correction**. The editor opens immediately. Change the finish to **23:00** and optionally update the note. Saving adds 30 minutes to the weekly total.
3. Open **Change history** to see the original values, corrections, notes, change descriptions and timestamps. Mark the session Reviewed again. Refresh the employee's personal timesheet for that week to see **6h**, the updated note and **Reviewed**.
4. To cancel a mistaken record, reopen it if reviewed, then select **Void session**, optionally enter a **Note**, and select **Confirm void**. The row and history stay visible. Its hours and count are excluded from the totals, and the employee can record another shift in that interval.

Dates in the editor use the workplace timezone. For a repeated time at the end of daylight saving, select the intended UTC offset. A skipped local time is unavailable. Weekly totals sum elapsed whole clock minutes within local Monday-to-Monday boundaries. Hours labels show hours and minutes without rounding up seconds. An open session can be corrected or completed and becomes eligible for review once it has a finish time. If another administrator or a kiosk has already changed a session, reopen its details before editing again.

## Restaurant kiosk rollout

For an existing installation with the first four migrations applied, run **only** [the restaurant kiosk URL migration](supabase/migrations/20261121000100_restaurant_kiosk_urls.sql). In the target Supabase project open **SQL Editor → New query**, paste the complete file, and select **Run** once as the database owner. For a fresh database apply all migration files in `supabase/migrations` in filename order.

The migration assigns permanent URL slugs to existing and future restaurants. Duplicate names receive numeric suffixes, reserved routes are skipped, and names without usable characters receive a fallback. Renaming a restaurant keeps its original URL. To check the result in SQL Editor, run `select name, slug from public.organisations order by name, slug;`. Existing devices and attendance keep their organisation IDs.

### Local development with two tabs

One Next.js process serves both origins. The defaults below work in Chrome on the same computer without DNS or hosts-file edits. To set them explicitly, add these lines to `.env.local`:

```dotenv
SHIFTBOOK_APP_ORIGIN=http://localhost:3000
SHIFTBOOK_KIOSK_ORIGIN=http://127.0.0.1:3000
```

1. Apply the migration and start `npm run dev`. If using another port, set both origins to that port and start Next with `npm run dev -- --port PORT`, substituting the port number.
2. Open `http://localhost:3000/account/sign-in`, sign in as an administrator, and select **Kiosks → Open Kiosk**. A second tab opens the exact restaurant URL, for example `http://127.0.0.1:3000/wattle-lane-cafe`.
3. Enter the administrator credentials, name the device and select **Activate Kiosk**. Leave the PIN screen open and continue using the dashboard in the first tab. A closed kiosk tab resumes when reopened in the same browser profile.

The old main-host `/kiosk` URL has been retired. On rollout, activate each existing tablet once at its new restaurant URL and update its bookmark. Host-only cookies stay on the hostname where they were issued. Delete the superseded registration from **Kiosks** after confirming the replacement device. Its historical attendance stays intact.

### Production on Vercel

Add the app domain and kiosk subdomain to **Settings → Domains** on the same Vercel project, both assigned to the production deployment. Configure the DNS records shown by Vercel at your DNS provider and verify HTTPS for both names. For a new installation, set `SHIFTBOOK_APP_ORIGIN` and `SHIFTBOOK_KIOSK_ORIGIN` to the desired HTTPS origins in the Production environment, then redeploy. For the existing Vercel hostname rollout, keep the values as described below. Keep the app and kiosk hosts serving directly; redirecting one to the other defeats the hostname split. [Vercel domain setup](https://vercel.com/docs/domains/working-with-domains/add-a-domain)

Both origins must have different hostnames. The server also accepts `www.shiftbook.com.au` for the main app and `kiosk.shiftbook.com.au` for kiosks. The public app generates restaurant links on the public kiosk host, whose **Return to dashboard** link opens `https://www.shiftbook.com.au/workspace`. Configured Vercel and local hosts continue linking within their configured origin pair. Actions require the exact Origin of the host being used; the two kiosk hosts cannot submit actions to each other. Other hostnames, including an unconfigured deployment alias, return 404. Configure a separate origin pair if you need a preview environment. Both hosts use the existing Supabase project and its settings below.

For this production domain rollout, redeploy the application and attach `kiosk.shiftbook.com.au` to the same Vercel production project with the DNS records Vercel specifies. Serve that hostname directly without redirecting it. The apex `shiftbook.com.au` can continue redirecting to `www.shiftbook.com.au`. No origin environment variable change is required: keep the existing `SHIFTBOOK_APP_ORIGIN` and `SHIFTBOOK_KIOSK_ORIGIN` values so existing Vercel links and devices continue working. A device moving to the public kiosk hostname needs activation there because its credential cookie is host-only; devices staying on the existing hostname keep their registration.

| Variable                               | Value                                                                                                                                                                       |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NEXT_PUBLIC_SUPABASE_URL`             | Existing project URL                                                                                                                                                        |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Existing project publishable key                                                                                                                                            |
| `SUPABASE_SECRET_KEY`                  | Existing server-only secret from the project's API Keys settings                                                                                                            |
| `SHIFTBOOK_PIN_PEPPER`                 | Existing server-only 64-character hex secret. Generate with `openssl rand -hex 32` only on a fresh installation.                                                            |
| `SHIFTBOOK_PIN_ENCRYPTION_KEY`         | Existing independent server-only 64-character hex key. If setting up PIN encryption for the first time, generate once with `openssl rand -hex 32` and back it up privately. |

Use the same secrets on every instance for this database. After the SQL and environment are ready, restart `npm run dev` or deploy the updated app, then refresh open kiosk pages.

### Employee profiles and PINs

In **Employees**, use **Search employees** to narrow the directory as you type, then click a name to open their profile. Expand **Archived employees** below the active list to view archived profiles. The search applies to both lists. The profile shows the linked login email when available, employment status, and whether the employee has an assigned PIN. **Edit name** updates the employee directory and timesheet label. It does not change the Auth account.

A pre-upgrade PIN continues working on the kiosk. **Reset required** means its one-way verifier has no encrypted copy. Choose **Change PIN**, enter a six-digit value or generate one, and save. **Reveal PIN** makes a fresh server request for that employee and hides the result after 30 seconds, on leaving the tab, or when you select **Hide PIN**. Archived employees keep their history and cannot clock.

The verifier still uses the organisation-specific, peppered scrypt derivation. The retrievable copy uses AES-256-GCM with a random 96-bit nonce and authenticated organisation/employee identifiers. PIN changes and retrievals write the actor, target, event and time to the private audit log. SQL Editor owners can inspect it with:

```sql
select happened_at, organisation_id, employee_id, actor_id, event
from timesheet_private.pin_audit
order by happened_at desc, id desc;
```

### Activate a tablet and test a shift

1. Open the restaurant's kiosk link on the workplace device. Check the restaurant name, enter the administrator email and password, set the device name and select **Activate Kiosk**. The PIN screen opens.
2. Enter a six-digit employee PIN and select **Clock In / Out**. Check the first name, direction and recorded time. The screen returns to PIN entry after about three seconds. Repeat at shift end. If the response is interrupted, **Check recorded result** reads the original submission's receipt.
3. Reopen the same restaurant URL to resume PIN entry. To remove the device, use **Delete kiosk** in the administrator dashboard. The dashboard tab stays signed in.
4. On the administrator dashboard, **Kiosks** shows registrations, status and last contact. **Rename** changes the device label. **Delete kiosk → Confirm deletion** permanently removes the registration, credentials and temporary receipts, and immediately blocks further clock actions. Active, expired and revoked kiosks can all be deleted. Recorded shifts and edit history remain, with device references cleared. Refresh a deleted tablet to see the activation form. If a tablet loses its browser data, delete its old registration before activating the new browser profile.

Staff with physical access to an unlocked dashboard tab can use that session. Sign out of the main application before leaving a shared tablet unattended. The kiosk keeps running.

One browser profile on the kiosk hostname has one active restaurant registration. A different restaurant URL cannot switch that registration. Deactivate the kiosk at its original URL before reassigning the profile. The restaurant display name is visible to visitors who know or guess the URL. Employee information requires authorisation.

### Security and operating limits

- Use HTTPS on shared devices. Local Chrome supports development at `http://localhost`. The browser holds its credential in a persistent Secure, HttpOnly, host-only, SameSite=Strict cookie. Activation and exit use a fresh Supabase password sign-in scoped to the server request.
- An active screen checks in about once a minute. Credentials rotate automatically within 30 days of their 90-day expiry on the same registration. A bounded overlap recovers a lost renewal response. A temporary disconnect retries check-in. After an interrupted attendance submission, receipt lookup lets staff check what the server recorded. A browser offline past expiry requires administrator activation again.
- Five incorrect PINs per kiosk in ten minutes cause a ten-minute lock.
- A database transaction locks the device and employee, checks the PIN and active status, consumes the challenge, records the server time and saves a device-bound receipt. Overlapping requests and a three-second guard prevent near-simultaneous opposite actions. Receipt lookup is read-only for 24 hours. No staff directory is returned to the kiosk.
- Administrators who can reveal PINs are trusted with plaintext for their organisation. Protect administrator accounts and both server keys. The encryption key plus a database copy enables decryption. Losing or replacing that key requires resetting retrievable PINs unless you perform a managed re-encryption. Disable logging of cookies and request/response bodies in hosting, analytics and error reporting. The app cannot prevent a privileged user from photographing a revealed PIN.
- Attendance requires the registered browser credential. Physical presence still depends on device custody. Restrict remote control and extensions and revoke lost or copied profiles.

## Initial Phase 1 setup for an empty project

1. Open **SQL Editor → New query** in your existing project. Review and run [the foundation migration](supabase/migrations/20261119000100_timesheet_foundation.sql) **once** as the project database owner. It creates six tables, indexes, policies and a private helper in a single transaction. It installs the supported `btree_gist` extension if needed. An object-name collision aborts the transaction. Inspect any conflict before retrying. Running the app never applies the migration.
2. In **Project Settings → Data API**, check that the Data API is enabled and that `public` is an exposed schema. Keep `timesheet_private` outside the exposed schemas. The migration supplies the required grants and row policies.
3. Under **Authentication → Sign In / Providers**, enable the **Email** provider. For this staff-only app, disable **Allow new users to sign up** if the project is dedicated to this app. This setting is project-wide. Sign-in uses email and password and requires no OAuth callback. [Supabase Auth configuration](https://supabase.com/docs/guides/auth/general-configuration)
4. In **Authentication → Users → Add user → Create new user**, create and confirm the initial administrator account. Copy its user UUID. The administrator can onboard staff from the app once the migrations are installed.
5. In **SQL Editor → New query**, replace the administrator UUID placeholder, business name and timezone below. Run once to create your first workplace. The transaction rolls back if the administrator UUID is invalid.

```sql
do $$
declare
  business uuid;
  admin_uid uuid := 'REPLACE_WITH_ADMIN_USER_UUID';
begin
  insert into public.organisations (name, timezone)
    values ('Your café', 'Australia/Brisbane') returning id into business;

  insert into public.organisation_memberships (organisation_id, user_id, role)
    values (business, admin_uid, 'admin');
end $$;
```

Use your business’s IANA timezone, for example `Australia/Sydney`, `Australia/Adelaide` or `Australia/Perth`. Memberships grant access to individual businesses. An employee membership also needs an active employee record with the same organisation and Auth user ID. New employee dashboard logins require an unused email address.

## Database and access model

| Table                      | Authenticated read access                                                                                                                                   |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `organisations`            | Workplaces where the user has an effective, active membership.                                                                                              |
| `organisation_memberships` | Own effective membership for employees. Administrators can read all membership rows in their workplace.                                                     |
| `employees`                | Own active staff profile for employees. Administrators can read the entire workplace directory, including archived staff and staff without personal logins. |
| `kiosk_devices`            | Workplace administrators only. Stores device metadata, activation, expiry and revocation timestamps.                                                        |
| `work_sessions`            | Own sessions for employees, all workplace sessions for administrators. Includes optional notes, clock-device references and review attribution.             |
| `timesheet_edit_history`   | Workplace administrators only. Holds session changes, before/after values, administrator, timestamp and reason.                                             |

All six public tables have RLS enabled and authenticated users have SELECT-only table grants. The private `employee_pins` and `kiosk_credentials` tables have RLS and no client table grants. Administrator actions require an active workplace administrator session. Dashboard login changes additionally use the server-only Auth Admin API and recheck membership when Auth commits the write. Only the server's service role can execute the kiosk attendance, receipt and heartbeat RPCs. Those functions require the device digest and derive the organisation from its registration. SQL Editor runs with administrative privileges.

The request proxy refreshes auth cookies and disables shared caching on workspace requests. The server verifies identity using `getClaims()` and looks up current memberships using the caller’s Supabase client. Protected data requests verify both the organisation and role. PostgreSQL enforces row access again, independently of the URL or interface. Roles come from database memberships. [Supabase SSR guide](https://supabase.com/docs/guides/auth/server-side/creating-a-client?framework=nextjs) · [Row Level Security](https://supabase.com/docs/guides/database/postgres/row-level-security)

Sign-in offers an unchecked **Keep me signed in on this device** option. Unchecked sessions use browser-session cookies and end after at most 12 hours; browser session restoration can retain these cookies until that deadline. Checked sessions persist for at most 30 days from sign-in. Refreshing tokens never extends either deadline. A signed, HttpOnly lifetime cookie uses the existing `SUPABASE_SECRET_KEY`; missing, modified or expired lifetime cookies prevent the server from using the associated auth cookies. Registration, invitation and confirmation links start short sessions. Sign-out clears both auth and lifetime cookies. Kiosk activation has its own independent lifetime. Existing dashboard sessions without a lifetime cookie require a fresh sign-in after this change. No Supabase settings or database migrations are required; stricter Supabase session limits still apply.

Composite foreign keys keep employees, devices, reviews and edit history within their organisation. A PostgreSQL exclusion constraint rejects overlapping sessions, including two open sessions for one employee, even during concurrent inserts. Back-to-back sessions are valid. Times use `timestamptz`. Deactivate staff from their profile. This removes employee workspace access while preserving historical records for administrators. Set `organisation_memberships.active` to false to revoke a membership of either role.

## Verify the installation

```sh
npm run lint
npm run typecheck
npm test
npm run build
npm start
```

Run the production server after stopping any dev server on the same port.

The test suite applies the migrations to disposable PostgreSQL and checks the upgrade from populated Phase 2 data, PIN encryption and audit, tenant isolation, direct activation, reauthentication, renewal, lockout, receipts and weekly totals. Run `npm run test:browser` for the same-profile admin and kiosk tabs plus a separate employee session, including a lost response. It launches an isolated local app with test Auth/Data API fixtures and a fresh database. Set `CHROME_PATH` to an installed Chrome/Chromium executable (macOS Google Chrome is detected automatically). The test uses a temporary copy of the app and its installed dependencies.

1. Signed out, visit `/workspace`. Expect the sign-in page. Try both public previews, change weeks, and open a restaurant kiosk URL from an unregistered browser.
2. Sign in as the administrator. Verify the new workplace and employee directory. A newly provisioned workplace has an empty timesheet. Sign out and sign in as the employee in a separate browser profile. The same organisation’s admin URL should return a 404 for that employee.
3. In a test workplace, use **Add session** for a past overnight interval from 22:00 to 02:00 the next day. In Brisbane this contributes four hours across those dates. Verify the entry in both authorised views.
4. Add another test employee and session. Only the administrator should see both employees’ sessions. Archive the first test employee. Their dashboard should lose access and their historical shift should remain visible to the administrator.
5. For a tenant check, provision a second test workplace and a different administrator. Sign in as the second administrator and visit the first workplace’s URL. Expect a 404. Each administrator should see only their own workplace in the selector.

## Source layout

- `src/app` — entry page, auth and kiosk server actions, shared kiosk, sample routes and protected workspaces.
- `src/lib/kiosk` — server-only credential handling, PIN derivation and cookie checks. `tests/` covers the attendance database contract.
- `src/components` — shared dashboard shell, timesheet views and login form. `ui/` and `components.json` provide the shadcn/ui component setup.
- `src/proxy.ts` and `src/lib/supabase` — per-request server client, service client, public configuration and cookie refresh.
- `src/lib/workspace.ts` and `records.ts` — membership checks and scoped database reads.
- `src/lib/timesheets.ts` and `sample.ts` — timezone-aware week boundaries, elapsed-time calculations and fictional preview records.
- `supabase/migrations` — ordered schema changes. The application uses the existing Supabase project.

For Vercel, use the Next.js preset and Node 22 or newer. Configure the two origins and the five Supabase and PIN variables and apply the appropriate migrations to the target Supabase project.

### Kiosk deletion rollout

Apply `supabase/migrations/20261130000100_delete_kiosk.sql` before redeploying the app. The migration adds an administrator-only permanent deletion RPC. Existing registrations are kept until an administrator deletes them. No environment variable changes are required.
