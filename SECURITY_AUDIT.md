# Pre-launch security audit — 11 December 2026

Reviewed commit: `f51354a` (`added stripe`). Production scope confirmed by the owner: `https://www.shiftbook.com.au` and `https://kiosk.shiftbook.com.au`. The findings below describe the original assessment. The implementation status is recorded at the end.

## Launch assessment

**Address the three medium technical findings before a general customer launch.** Decide whether to implement subscription enforcement or explicitly retain the documented manual process. No critical or high application vulnerability was confirmed in the reviewed scope. This is not a complete production sign-off: authenticated production tests and several hosted configuration checks remain outstanding.

The strongest controls are the database access model, tenant checks, restricted service functions, kiosk credentials, and payment verification. Tests found no cross-tenant read/write bypass, anonymous application-table access, employee privilege escalation, forged payment activation, or PIN cryptography failure in the reviewed code and fixtures.

| ID | Severity in this application | Finding | Evidence |
| --- | --- | --- | --- |
| SEC-01 | Medium | Dashboard session cookies omit `Secure` and `HttpOnly` | Source and installed SDK exercised against isolated Auth fixture |
| SEC-02 | Medium | Production lacks framing protection and a content security policy | Live response headers and HTML |
| SEC-03 | Medium | Login and OTP verification lack independent application throttles and use shared server IP limits | Source and captured fixture request; production capacity impact untested |
| SEC-04 | Medium, business abuse | Expired, canceled subscriptions retain full use | Isolated database reproduction; explicitly documented deferred policy |
| SEC-05 | Low here | Two development dependencies have published advisories | Live npm registry audit and dependency paths |
| SEC-06 | Low | Stale kiosk submissions can trigger expensive PIN derivation without consuming the PIN attempt budget | Source and database control flow; no production load test |

Severity reflects exploit prerequisites and this deployment. The critical registry label for a Windows development dependency does not mean this Vercel application has a confirmed critical remote execution vulnerability.

## Scope and method

Reviewed all 21 SQL migrations, route handlers, server actions, authentication and recovery helpers, employee provisioning, tenant authorization, kiosk cryptography and attendance, Stripe onboarding/webhooks/portal, contact delivery, report exports, Next configuration, dependency lockfile, and reachable Git history. Inspected security-relevant rendering and input paths for injection and secret disclosure.

Production testing used 14 low-volume, unauthenticated GET requests. It checked routing, cache behavior, HTTPS, security headers, and common accidental file exposure. No production account, email, payment, session, kiosk, or customer record was created or changed. No brute-force, denial-of-service, or live payment tests were performed.

Separately, seven read-only requests inspected public Auth settings and zero-row table permissions on the Supabase project configured in local `.env.local`. That configuration is **not independently proven to be the production project**. It is reported separately from production website evidence.

Database and browser tests used disposable PGlite databases and isolated Auth, email, and Stripe fixtures. These test the checked-in migrations and app behavior, not the installed production policies or real provider behavior. The current production deployment's commit and environment values were not independently verified.

## Findings

### SEC-01 — Dashboard authentication cookies lack protection flags

**Medium. Confirmed locally; authenticated production cookies not inspected.**

[Server client](src/lib/supabase/server.ts), line 9, and [proxy client](src/proxy.ts), line 52, both call `createServerClient` without `cookieOptions`. Installed `@supabase/ssr@0.12.7` defaults to `httpOnly: false`, `sameSite: "lax"`, and no `secure` flag. Both application cookie writers pass those options through.

An isolated sign-in through the installed SDK produced:

```json
{"secure":false,"httpOnly":false,"sameSite":"lax","path":"/"}
```

The cookie contains the Supabase session, including a refresh token. JavaScript executing on the app origin could read it and carry the session away. Omitting `Secure` also allows transmission over HTTP where browser transport protections do not already intervene. Production HSTS mitigates that second concern after the browser learns the policy. No XSS or actual token theft was demonstrated.

This repository uses server actions and server-side Supabase clients; no browser Supabase client was found. That makes server-only cookie protection practical here. Supabase's general SSR defaults also support architectures where a browser client needs token access; the recommendation is specific to this app's architecture.

**Fix:** apply consistent options in both clients: `httpOnly: true`, `secure: true` on HTTPS, `sameSite: "lax"`, and `path: "/"`, with no parent-domain attribute. Retain loopback development support. Explicitly expire or migrate existing cookie chunks so old flags do not persist until the next refresh. Consider a `__Host-` name on HTTPS if a tested migration is implemented.

**Acceptance:** inspect actual HTTPS `Set-Cookie` and browser storage after login, refresh, recovery, invitation acceptance, email change, and logout. Re-run both browser suites; verify `document.cookie` cannot read session cookies. `HttpOnly` reduces token extraction but does not prevent an injected script from acting as the user.

### SEC-02 — Production pages allow framing and have no CSP

**Medium. Confirmed on production.**

The live homepage, sign-in, registration, reset-password and demo responses had neither `Content-Security-Policy` nor `X-Frame-Options`; their HTML contained no CSP meta policy. The checked-in [Next configuration](next.config.ts) adds no response security headers. Kiosk rejection responses also lack these headers; an authenticated, real-venue kiosk page was not tested.

This leaves the browser without a framing restriction and without a script/resource policy to contain a future injection. Cross-site authenticated clickjacking is partially constrained by existing SameSite cookies; arbitrary authenticated actions through a hostile frame were **not** demonstrated. The confirmed defect is the missing browser enforcement, not an observed XSS exploit.

The same pages lack `X-Content-Type-Options`, an explicit `Referrer-Policy`, and `Permissions-Policy`. These are lower-priority hardening gaps. HSTS is already present: `max-age=63072000`.

**Fix:** add `frame-ancestors 'none'`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, an appropriate referrer policy, and a minimal permissions policy. Develop a CSP compatible with Next's inline hydration scripts using supported nonces or hashes. Start the script policy in report-only mode if necessary; do not disable hydration or use `unsafe-eval` in production. Framing protection can be enforced immediately. Preserve Stripe's external checkout/portal redirects.

**Acceptance:** verify headers on both domains, dynamic pages, errors, and downloads. Confirm a cross-origin iframe is blocked and sign-in, onboarding, kiosk, reports and payment redirects still work. Recheck account routes for `private, no-store` after configuration changes.

### SEC-03 — Authentication attempts can consume shared provider limits

**Medium availability risk. Design confirmed; production impact depends on egress and hosted limits.**

[Password sign-in](src/app/auth-actions.ts), line 15, [OTP verification](src/app/account/register/owner-actions.ts), line 95, and [kiosk administrator authorization](src/app/kiosk/actions.ts), line 94, call Supabase Auth without an application attempt reservation. The existing owner-email, forgot-password, and contact limiters do not cover these attempts. Exact-Origin checks protect against browser CSRF; an automated client can supply an Origin header.

The regular Auth clients use a publishable key and send no trusted end-user IP forwarding. The isolated request capture confirmed no `Sb-Forwarded-For` header. Supabase therefore counts provider IP limits against the server's egress address. Users sharing egress can share login, refresh, or OTP capacity; a sustained invalid-attempt stream may also consume capacity needed by legitimate users. Actual Vercel egress distribution, provider limits, and firewall rules were not measured or inspected.

[Supabase's current rate-limit documentation](https://supabase.com/docs/guides/auth/rate-limits) describes IP-based token/verification limits and trusted forwarding requirements. Provider throttling **does exist**; the problem is relying on shared server limits without a separate application budget.

**Fix:** add distributed throttling before Auth calls using trusted platform IP information and a normalized account identifier. Use temporary backoff rather than a permanent account lock that an attacker could weaponize. Cover sign-in, code verification, and kiosk administrator authorization; distinguish ordinary token refresh. Review a supported trusted forwarding design where appropriate. Forwarding requires a secret key and project configuration; do not casually replace the RLS-scoped data client with a privileged client. Keep service credentials server-only.

**Acceptance:** in staging, show that one source/account is throttled before excessive upstream calls, while another legitimate source/account can still log in and verify. Verify refresh behavior under load and actual hosted Auth limits. Do not test this by exhausting production.

### SEC-04 — Cancellation never ends paid functionality

**Medium business abuse risk. Confirmed; this is acknowledged product debt.**

[Subscription recording](supabase/migrations/20261204000100_venue_billing.sql), line 131, updates billing status and closes canceled registrations. It does not restrict memberships or kiosk credentials. [Current role checks](supabase/migrations/20261203000200_employee_invitations.sql), line 23, [workspace authorization](src/lib/workspace.ts), and kiosk device checks do not consult paid entitlement. [The README](README.md) explicitly says suspension is deferred to an operational policy.

An isolated reproduction recorded a valid cancellation with a paid period already expired, then successfully read the workspace, renamed the venue as its administrator, and clocked employee attendance:

```json
{"subscription":"canceled","paidPeriodExpired":true,"workspaceReadable":true,"adminWriteAccepted":true,"kioskAttendance":"recorded"}
```

An owner can stop paying after initial activation and continue using the service until an operator intervenes. This does not expose another customer's data or bypass the initial paid-provisioning checks.

**Fix or explicit launch decision:** define paid-through dates, delinquency grace, canceled/paused/unpaid behavior, and read/export access for historical payroll records. Enforce the chosen rule in database mutation functions and kiosk service functions as well as the UI. Preserve access to billing so owners can resolve payment problems. If retaining manual enforcement for a small beta, assign an operator and a review cadence; merely recording the status is not enforcement.

**Acceptance:** exercise expired cancellation, end-of-period cancellation with time remaining, failed renewal, grace expiry, recovery, and legacy venues. Test direct RPC and kiosk writes, not just hidden dashboard buttons.

### SEC-05 — Vulnerable development dependencies

**Low application exposure. Confirmed registry findings as of this audit.**

| Installed package | Dependency path | Registry severity | Relevant exposure / fix |
| --- | --- | --- | --- |
| `cross-spawn@7.0.6` | `eslint` | Critical, plus two high advisories | Windows command/argument injection with attacker-controlled inputs. This is a development dependency; no application runtime call was found. Update to at least `7.1.1` for all three reported advisories. |
| `minimatch@11.0.9` | `eslint-config-next → typescript-eslint → typescript-estree` | Low | Matcher cache poisoning with attacker-controlled options. Update to at least `11.0.10`. |

Sources: [cross-spawn batch command injection](https://github.com/advisories/GHSA-ghv9-86vm-4v8m), [argument injection](https://github.com/advisories/GHSA-m6qr-m48x-3xhh), [command-name injection](https://github.com/advisories/GHSA-w3gc-668g-rf8f), [minimatch cache issue](https://github.com/advisories/GHSA-3924-r96c-gp9w).

`npm audit --omit=dev --json` reported **zero known production dependency advisories**. The complete audit reported two affected packages. `next@16.4.6`, `react@19.3.0`, and the installed Supabase packages were not flagged. This is an advisory lookup at a point in time, not a guarantee that dependencies are vulnerability-free.

**Fix:** update the affected compatible lockfile entries and rerun audit, lint, type checking, build, and relevant tests. No automatic dependency changes were made during this audit.

### SEC-06 — Stale kiosk requests still perform expensive PIN work

**Low, requires an active kiosk credential. Confirmed control-flow issue.**

[Attendance action](src/app/kiosk/actions.ts), line 206, derives the verifier with [scrypt](src/lib/kiosk/crypto.ts) before the database checks the submitted challenge. The action checks the device and lock state, but does not compare `attempt` with the returned `context.challenge` before derivation. The database correctly rejects stale challenges without counting them as wrong PIN guesses.

A credential holder can repeatedly submit random, well-formed stale challenges, causing scrypt work while never consuming the five-failure PIN budget. The configured derivation uses `N=32768`, `r=8`, `p=3`, with roughly 32 MiB of scrypt working memory per running job. This is a compute/cost abuse path; it does not bypass PIN authorization. Platform-level mitigation was not verified and no live load was generated.

**Fix:** reject obviously stale challenges before derivation and add a small distributed request budget keyed to the device before expensive work. A preliminary equality check alone does not stop concurrent replays of a currently valid challenge. Retain transactional database challenge consumption and receipt retry behavior.

**Acceptance:** repeated stale and concurrent requests cannot schedule unbounded scrypt jobs; normal receipt recovery, multiple kiosk tabs, double-tap protection, and legitimate staff throughput continue working.

## Controls verified

- All **27 application tables** after all migrations enable RLS. Client roles cannot write tables directly or read private operational tables. All **66 application security-definer functions** deny anonymous execution; current service-callable public definer functions deny customer execution.
- Direct table tests enforce customer isolation and deny archived/inactive employee access, including reads of previously visible shifts. Existing tests cover unauthorized management operations, PIN reveal, login provisioning, and correction history.
- Sensitive server clients and PIN keys remain server-only. The PIN verifier uses organization-scoped peppered scrypt; retrievable PINs use AES-256-GCM with employee/organization authenticated data and an independent key. Key mismatch and scope tests pass.
- Kiosk credentials are random, hashed in storage, and sent in Secure, HttpOnly, host-only, SameSite=Strict cookies. Attendance has transactional challenges, retries/receipts, failure lockouts, and revocation checks. These cookie protections do not currently extend to dashboard Auth cookies.
- Write actions check exact allowed host/origin and independently check membership. The proxy overwrites forwarding and restaurant context headers. The production kiosk host rejects dashboard, account, and demo routes tested.
- Password recovery binds a signed, expiring ticket to the verified user/session. Invitation activation checks current recipient/nonce and restricts old setup sessions. Browser recovery and invitation tests pass.
- Stripe signs the raw webhook body; the app retrieves canonical objects and verifies registration, price, quantity, amount, currency, customer/subscription identity and replay/version rules. Payment-return query parameters do not independently provision a venue. Billing portal identity comes from the authorized venue.
- CSV export protects formula-leading values; Excel uses explicit string types. Report access and individual workbook isolation tests pass. React rendering and email templates escape reviewed untrusted text. No exploitable SQL injection, unsafe HTML insertion, arbitrary fetch target, shell execution, or dynamic code evaluation was found in application request paths.
- Production `/workspace` redirects signed-out requests to sign-in; account responses checked are private/no-store. `/.env.local` and `/.git/config` return 404. Homepage wildcard CORS does not by itself grant access to credentialed account data; account responses checked did not have that wildcard.
- Pattern and exact-local-secret scans found no matches in **633 reachable Git blobs** or **40 static assets** from the isolated placeholder-config build. The actual production bundles were not comprehensively scanned, and the placeholder build cannot establish whether production environment values are exposed. All 499 locked registry artifacts resolve to `registry.npmjs.org` and have integrity hashes. This does not prove the content of those packages is safe or cover deleted/unreachable history.
- The locally configured hosted Supabase project disables public signup and anonymous users, requires email confirmation, and rejects anonymous permission probes for all six public application tables. These are project-specific observations, not verified production settings.

## Validation results and audit artifacts

| Check | Result |
| --- | --- |
| `npm test` | **75 passed**, including four new security boundary tests |
| `npm run lint` | Passed |
| `npm run typecheck` | Passed |
| `npm run test:browser` | Passed against isolated providers/database |
| `npm run test:account-browser` | Passed against isolated providers/database |
| Production build | Passed in a fresh temporary source/dependency copy with placeholder public Supabase configuration |
| Production route/header requests | Completed on both domains; evidence incorporated above |
| npm production audit | Zero known advisories |
| npm full audit | One critical-labeled and one low-labeled development package |
| Read-only SQL diagnostics | Executed successfully against the complete migrated test schema |

The first workspace builds hit a Turbopack worker port permission error; an isolated clean build succeeded. Browser checks initially hit the sandbox's localhost restriction and passed when rerun with local process access. Those initial failures are not evidence of application security defects. A successful placeholder build does not validate production secrets or provider configuration.

Added [security boundary tests](tests/security-boundaries.test.mjs) and [read-only production SQL diagnostics](supabase/security-audit.sql). No application behavior, dependencies, migrations, or production configuration was changed. Reproduction programs and raw logs were kept in temporary local files; no secrets are included in this report.

Production evidence supplied after the audit: the owner's SQL result shows `shiftbook_account_email`, `shiftbook_dashboard_create`, and `shiftbook_dashboard_update` on `auth.users`, each with enabled state `O` (enabled for normal origin/local operations). This confirms those three trigger registrations are present and enabled in the queried database. It does not verify their function bodies, other migrations, grants, or RLS. A [single-result JSON version](supabase/security-audit-summary.sql) now returns all eight diagnostic sections together; it was validated against the complete migrated fixture.

The owner subsequently supplied the complete summary. An automated comparison against a fresh database with every checked-in migration found:

- All **26 listed production tables** have RLS enabled; unexpected client table grants are empty.
- All six policy definitions, eight required-function presence checks, ten retired-function ACL records, and three Auth trigger records exactly match the fixture's reported metadata. The 65 common definer-function settings and customer/service execution flags also match. Function bodies are not included in that comparison.
- The legacy `timesheet_private.venue_enquiries` table and service-only `submit_venue_enquiry(text,text,text)` function are absent. This explains the fixture's 27-table count versus production's 26. The current registration flow does not reference those legacy objects, so their absence is schema drift rather than demonstrated data exposure; do not apply an unused migration merely to make the counts equal.
- Production additionally contains `rls_auto_enable()`, with `search_path=pg_catalog` and anonymous/customer/service execute grants. The owner supplied the [focused follow-up](supabase/security-audit-followup.sql), confirming it returns `event_trigger`, is owned by `postgres`, and is bound to the enabled `ensure_rls` event trigger on `ddl_command_end` for table creation. Its supplied definition enables RLS only on new public tables and quotes schema/table identifiers with `%I`. This is a database event-trigger helper, consistent with [Supabase's documented pattern](https://supabase.com/docs/guides/database/postgres/event-triggers), not an ordinary callable application RPC. **The anonymous-ACL flag is cleared as an API-exposure finding.** No grant revocation is needed to resolve this flag.
- The helper catches errors and logs them without re-raising, so automatic RLS activation is best-effort. Optional hardening is to fail table creation when activation fails and to monitor these logs. This is not evidence of an existing unprotected table: all 26 listed production tables already have RLS enabled, and the application migrations explicitly enable RLS. The follow-up also confirms both legacy enquiry objects are absent.

## Production checks still needed for launch sign-off

These require production configuration evidence or approved test accounts; none should be assumed from passing fixture tests.

1. Production metadata diagnostics and the `rls_auto_enable()` follow-up have been reviewed as recorded above. Still confirm the application function bodies and migration history match this checkout, and review Supabase Security Advisor findings. Matching presence, settings, grants, and policies cannot detect an old application function body under the same signature.
2. Confirm production Auth password minimum/strength and leaked-password controls, OTP lifetime and attempt limits, email-change confirmation settings, redirect allowlist, session/JWT lifetimes, and supported IP-forwarding configuration. The app's signup minimum is eight characters; reset strength is delegated to hosted Auth. The fixture's stronger password policy is not evidence of the production policy.
3. Test two disposable production tenants with administrator and employee accounts: cross-tenant pages/RPC/export requests, employee deactivation, current/old invitation links, recovery, cookie flags, actual inbox delivery, and kiosk activation/revocation on a real venue URL. Do not use real customer records for negative tests.
4. Confirm live Stripe keys/prices/webhook secret and destination, webhook delivery/retry visibility, and portal restrictions in the production environment. Local `.env.local` uses a test Stripe key; production values were not inspected. Confirm production has no unintended sandbox registrations with active access. No live charge was performed.
5. Confirm separate preview/production data and secrets, restricted staff access and MFA for Vercel/Supabase/Stripe/email administration, database backup retention and a tested restore, private backup of both PIN keys, and a workable key-rotation plan. These hosted controls are not present in the repository.
6. Establish alerts and ownership for authentication abuse, unexpected server errors, email delivery failures and webhook failures. Existing handlers suppress sensitive payloads appropriately, but a number of failures are silent or generic. Verify observability without logging passwords, tokens, PINs, or payroll content. Confirm the subscription review/enforcement responsibility from SEC-04.

## Launch fixes implemented locally

- **SEC-01.** The server and proxy use the same HttpOnly cookie policy. HTTPS uses a Secure `__Host-` cookie and clears old host-only cookie chunks. Existing HTTPS sessions sign in again after rollout.
- **SEC-02.** Both surfaces enforce a per-request nonce for scripts and block framing. Document rendering is dynamic so each response uses its own nonce. The policy allows inline styles used by UI components and the form destinations required by Stripe.
- **SEC-03.** A service-only database limiter reserves password and owner OTP attempts before the app calls Supabase Auth. Password attempts share budgets across dashboard sign-in, registration fallback and kiosk authorisation. Existing hosted Auth limits still apply independently.
- **SEC-04.** Database triggers block attendance, timesheet changes and kiosk activation when entitlement ends. The policy retains historical reads, exports, billing and device revocation, preserves manually managed venues, and grants seven days from the first `past_due` update. Scheduled cancellation ends access at the recorded end of the paid period. Stripe reporting a recovered subscription as active restores access.

Deployment requires the two migrations listed in the [README](README.md) before the app update. Verify the four changes on both production hosts after rollout. SEC-05 and SEC-06 remain follow-up hardening work.

Remediation checks passed locally: 78 automated tests, both browser suites, lint, TypeScript and a clean production build. A Chrome check against that build over local HTTPS verified CSP nonce rotation, framing headers, removal of legacy cookies, Secure and HttpOnly session cookies, and sign-in and sign-out.
