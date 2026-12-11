import { createServer } from "node:http";
import { randomBytes, randomUUID, createHmac, createHash, randomInt } from "node:crypto";
import { readFile } from "node:fs/promises";
import { testDatabase, workplace, roleQuery } from "./kiosk-db.mjs";
import { validAccountEmail } from "../src/lib/account-settings.ts";

// Local Auth/HTTP adapter for browser tests. All profile, registration, attendance
// and RLS decisions go through the real migrations in an isolated database.
export async function browserFixture({ sessionPadding = 0 } = {}) {
  const db = await testDatabase(),
    f = await workplace(db);
  await db.exec(await readFile(new URL("../supabase/migrations/20261204000100_venue_billing.sql", import.meta.url), "utf8"));
  await db.exec(await readFile(new URL("../supabase/migrations/20261204000200_self_service_registration.sql", import.meta.url), "utf8"));
  await db.exec(await readFile(new URL("../supabase/migrations/20261207000100_onboarding_checkout.sql", import.meta.url), "utf8"));
  await db.exec(await readFile(new URL("../supabase/migrations/20261208000100_venue_tutorial.sql", import.meta.url), "utf8"));
  await db.exec(await readFile(new URL("../supabase/migrations/20261209000100_public_contact_email.sql", import.meta.url), "utf8"));
  await db.exec(await readFile(new URL("../supabase/migrations/20261211000100_auth_attempt_limits.sql", import.meta.url), "utf8"));
  await db.exec(await readFile(new URL("../supabase/migrations/20261211000200_venue_entitlement.sql", import.meta.url), "utf8"));
  await db.exec(await readFile(new URL("../supabase/migrations/20261211000300_checkout_failure_recovery.sql", import.meta.url), "utf8"));
  const harbour = (
    await db.query(
      "insert into organisations(name) values ('Harbour Pub') returning id",
    )
  ).rows[0].id;
  const formerEmployee = randomUUID();
  const harbourEmployee = randomUUID();
  await db.query(
    "insert into employees(id,organisation_id,display_name,active) values($1,$2,'Sam Wilson',false),($3,$4,'Harbour employee',true)",
    [formerEmployee, f.org, harbourEmployee, harbour],
  );
  await db.query(
    `insert into work_sessions(organisation_id,employee_id,started_at,ended_at)
     values ($1,$2,'2025-11-28 22:00+10','2025-11-29 02:00+10'),
            ($3,$4,'2025-11-28 10:00+10','2025-11-28 18:00+10')`,
    [f.org, formerEmployee, harbour, harbourEmployee],
  );
  const random = () => randomBytes(32).toString("hex");
  const secret = random(),
    publishable = random(),
    pepper = random(),
    password = random();
  const accounts = new Map();
  const refreshTokens = new Map();
  let refreshRequests = 0;
  const appMetadata = new Map();
  const metadata = new Map();
  const pendingEmails = new Map();
  const confirmationCodes = new Map();
  const recoveryTokens = new Map();
  let ownerCodeLength = 6;
  const ownerTokens = new Map(), sentOwnerEmails = [];
  const sentPasswordEmails = [];
  const sentContactEmails = [];
  const sentInvitations = [];
  let failNextInvitationEmail = false;
  const resendKey = "re_fixture_" + random();
  let resendAttempts = 0, failNextResetEmail = false;
  let contactAttempts = 0, failNextContactEmail = false;
  let resetLink, emailLink;
  const encode = (value) =>
    Buffer.from(JSON.stringify(value)).toString("base64url");
  const email = "alex@example.test",
    adminEmail = "admin@example.test";
  const existingEmail = "returning@example.test";
  const ids = new Map([
    [adminEmail, f.admin],
    [email, f.worker],
    [existingEmail, randomUUID()],
  ]);
  const passwords = new Map(
    [...ids.keys()].map((address) => [address, password]),
  );
  await db.query("insert into auth.users(id) values($1)", [
    ids.get(existingEmail),
  ]);
  for (const [address, id] of ids)
    await db.query(
      "update auth.users set email=$1,email_confirmed_at=now(),encrypted_password='existing' where id=$2",
      [address, id],
    );
  let emailRequests = 0;
  async function issue(address, method = "password", previous) {
    const id = ids.get(address);
    const session = previous?.session_id ?? randomUUID();
    if (!previous) await db.query("insert into auth.sessions(id,user_id) values($1,$2)", [
      session,
      id,
    ]);
    const user = {
      id,
      session_id: session,
      amr: previous?.amr ?? [{ method, timestamp: Math.floor(Date.now() / 1000) }],
      aud: "authenticated",
      role: "authenticated",
      email: address,
      app_metadata: { provider: "email", providers: ["email"], ...appMetadata.get(id) },
      user_metadata: { ...(metadata.get(id) ?? {}), ...(sessionPadding ? { fixture_padding: "x".repeat(sessionPadding) } : {}) },
      new_email: pendingEmails.get(id),
      created_at: new Date().toISOString(),
    };
    const body =
      encode({ alg: "HS256", typ: "JWT" }) +
      "." +
      encode({
        ...user,
        sub: id,
        exp: Math.floor(Date.now() / 1000) + 3600,
      });
    const token =
      body +
      "." +
      createHmac("sha256", pepper).update(body).digest("base64url");
    accounts.set(token, user);
    const refresh = random();
    refreshTokens.set(refresh, user);
    return {
      access_token: token,
      refresh_token: refresh,
      expires_in: 3600,
      token_type: "bearer",
      user,
    };
  }
  const signatures = {
    reserve_auth_attempt: ["kind", "source_key", "account_key"],
    venue_writes_allowed: ["org"],
    reserve_owner_verification: ["address", "source_key"],
    owner_registration_account: [],
    pending_owner_id: ["address"],
    save_onboarding_customer: ["registration", "lease_key", "customer"],
    release_onboarding_checkout: ["registration", "access_key", "lease_key"],
    begin_onboarding_checkout: ["actor", "venue", "source_key", "access_key", "billing", "lease_key", "zone"],
    begin_owner_registration: ["actor", "venue", "source_key", "access_key", "billing", "lease_key", "zone"],
    owner_venue_registrations: [],
    owner_registration_for_checkout: ["checkout"],
    provision_paid_venue: ["registration"],
    begin_venue_registration: ["venue", "email", "source_key", "access_key", "billing", "lease_key"],
    rotate_venue_checkout: ["registration", "access_key", "lease_key", "previous_checkout", "billing"],
    finish_venue_checkout: ["registration", "access_key", "lease_key", "checkout"],
    venue_registration_for_checkout: ["checkout", "access_key"],
    venue_registration_for_event: ["registration"],
    record_venue_subscription: ["registration", "checkout", "customer", "subscription", "billing", "subscription_state", "period_end", "cancel_at_end", "stripe_event", "event_time", "expected_version"],
    venue_billing: ["org"],
    venue_tutorial: ["org"],
    set_venue_tutorial_preference: ["org", "minimize", "dismiss"],
    record_venue_report_export: ["org"],
    submit_venue_enquiry: ["venue", "email", "source_key"],
    create_employee: [
      "org",
      "employee",
      "full_name",
      "address",
      "pin_verifier",
      "envelope",
    ],
    set_employee_active: ["org", "employee", "enabled"],
    prepare_dashboard_login: [
      "org",
      "employee",
      "actor",
      "operation",
      "address",
    ],
    manage_work_session: [
      "org",
      "employee",
      "session_id",
      "operation",
      "expected_revision",
      "start_time",
      "finish_time",
      "session_note",
      "change_reason",
    ],
    kiosk_restaurant: ["restaurant_slug"],
    employee_profile: ["org", "employee"],
    read_employee_pin: ["org", "employee"],
    set_employee_pin: ["org", "employee", "pin_verifier", "envelope"],
    rename_employee: ["org", "employee", "new_name"],
    register_workplace_kiosk: ["org", "label", "new_digest", "old_digest"],
    exit_workplace_kiosk: ["browser_digest"],
    rename_kiosk: ["org", "device", "label"],
    revoke_kiosk: ["org", "device"],
    delete_kiosk: ["org", "device"],
    rename_venue: ["org", "new_name"],
    rename_own_employee: ["org", "new_name"],
    reserve_password_reset_email: ["org"],
    reserve_forgot_password_email: ["address", "source_key"],
    reserve_contact_email: ["org"],
    reserve_public_contact_email: ["source_key", "email_key"],
    dashboard_invitation: ["target"],
    reserve_employee_access_email: ["org", "employee", "actor"],
    accept_dashboard_invitation: ["target", "invitation", "setup_session"],
    kiosk_context: ["credential_digest"],
    kiosk_heartbeat: ["credential_digest", "successor"],
    clock_with_pin: [
      "credential_digest",
      "attempt_id",
      "pin_verifier",
      "submission",
    ],
    kiosk_receipt: ["credential_digest", "attempt_id", "submission"],
  };
  let dropClockResponse = false;
  const stripePrices = new Map(["monthly", "annual"].map(plan => ["price_fixture_" + plan, {
    id: "price_fixture_" + plan, object: "price", active: true, currency: "aud", unit_amount: plan === "monthly" ? 3000 : 27000,
    // Neither price opts into inclusive tax; checkout must still open with tax off.
    type: "recurring", tax_behavior: plan === "monthly" ? "exclusive" : "unspecified", livemode: false, product: "prod_fixture",
    recurring: { interval: plan === "monthly" ? "month" : "year", interval_count: 1, usage_type: "licensed" },
  }]));
  const stripeCustomers = new Map();
  const stripeSessions = new Map(), stripeSubscriptions = new Map(), stripeIdempotency = new Map(), portalRequests = [];
  let checkoutFailures = 0;
  const server = createServer(async (req, res) => {
    const path = new URL(req.url, "http://localhost").pathname;
    const send = (status, val) => {
      res.writeHead(status, {
        "content-type": "application/json",
        "x-supabase-api-version": "2024-01-01",
      });
      res.end(JSON.stringify(val));
    };
    try {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const raw = Buffer.concat(chunks).toString();
      const body = !raw ? {} : req.headers["content-type"]?.includes("application/x-www-form-urlencoded")
        ? Object.fromEntries(new URLSearchParams(raw)) : JSON.parse(raw);
      if (path.startsWith("/test/stripe/v1/")) {
        const resource = path.slice("/test/stripe".length);
        if (resource === "/v1/customers" && req.method === "POST") {
          const key = req.headers["idempotency-key"];
          if (!stripeCustomers.has(key)) stripeCustomers.set(key, { id: "cus_" + randomUUID().replaceAll("-",""), email: body.email });
          return send(200, stripeCustomers.get(key));
        }
        if (resource === "/v1/billing_portal/sessions" && req.method === "POST") {
          portalRequests.push(body);
          return send(200,{id:"bps_fixture",url:"https://billing.stripe.com/p/session/fixture"});
        }
        if (resource.startsWith("/v1/prices/")) return send(200, stripePrices.get(resource.split("/").pop()));
        if (resource.startsWith("/v1/subscriptions/")) return send(200, stripeSubscriptions.get(resource.split("/").pop()));
        if (resource === "/v1/checkout/sessions" && req.method === "POST") {
          if (checkoutFailures > 0) {
            checkoutFailures--;
            return send(400, { error: { type: "invalid_request_error", message: "Checkout fixture failure" } });
          }
          const previous = stripeIdempotency.get(req.headers["idempotency-key"]);
          if (previous) return send(200, previous);
          const id = "cs_test_" + randomUUID().replaceAll("-", "");
          const price = stripePrices.get(body["line_items[0][price]"]);
          const session = { id, object: "checkout.session", status: "open", payment_status: "unpaid", mode: body.mode,
            currency: "aud", amount_total: price.unit_amount, livemode: false,
            metadata: { application: body["metadata[application]"], registration_id: body["metadata[registration_id]"] },
            client_reference_id: body.client_reference_id, customer: body.customer, customer_email: body.customer_email,
            line_items: { object: "list", data: [{ price, quantity: Number(body["line_items[0][quantity]"]) }] },
            url: "https://checkout.stripe.com/c/pay/" + id, success_url: body.success_url.replace("{CHECKOUT_SESSION_ID}", id), cancel_url: body.cancel_url,
            request: body,
          };
          stripeSessions.set(id, session);
          stripeIdempotency.set(req.headers["idempotency-key"],session);
          return send(200,session);
        }
        const id = resource.split("/")[4], session = stripeSessions.get(id);
        if (session) {
          if (resource.endsWith("/expire")) {
            if (session.status !== "open") return send(400,{ error: { message: "Session cannot expire" } });
            session.status = "expired";
          }
          return send(200,session);
        }
        return send(404,{error:{message:"Unknown Stripe fixture resource"}});
      }
      const token = req.headers.authorization?.slice(7),
        user = accounts.get(token);
      const role =
        req.headers.apikey === secret
          ? "service_role"
          : user
            ? "authenticated"
            : "anon";
      if (path === "/test/resend/emails") {
        if (req.headers.authorization !== "Bearer " + resendKey) return send(401, {});
        if (body.subject === "Verify your email to register with Shiftbook") {
          if (body.to?.length !== 1 || !ids.has(body.to[0]) || !(/\b\d{6}\b/.test(body.text))) return send(422,{});
          sentOwnerEmails.push(body);
          return send(200,{id:randomUUID()});
        }
        if (body.subject?.startsWith("You’re invited to ")) {
          if (failNextInvitationEmail) { failNextInvitationEmail = false; return send(503, { message: "Simulated invitation failure" }); }
          if (body.from !== "Shiftbook <support@mail.shiftbook.com.au>" || body.to?.length !== 1 || !ids.has(body.to[0])) return send(422, {});
          const link = body.text?.split("\n").find(line => line.startsWith("http"));
          if (!link || !body.html?.includes("Create your account")) return send(422, {});
          sentInvitations.push(body);
          return send(200, { id: randomUUID() });
        }
        if (body.subject?.startsWith("Shiftbook contact · ")) {
          contactAttempts++;
          if (failNextContactEmail) { failNextContactEmail = false; return send(503, { message: "Simulated contact delivery failure" }); }
          if (body.from !== "Shiftbook <support@mail.shiftbook.com.au>" || body.to?.length !== 1 || body.to[0] !== "mason.shiftbook@outlook.com" || !validAccountEmail(body.reply_to)) return send(422, {});
          sentContactEmails.push(body);
          return send(200, { id: randomUUID() });
        }
        resendAttempts++;
        if (failNextResetEmail) { failNextResetEmail = false; return send(503, { message: "Simulated delivery failure" }); }
        if (body.from !== "Shiftbook <support@mail.shiftbook.com.au>" || body.to?.length !== 1 || !ids.has(body.to[0])) return send(422, {});
        const link = body.text?.split("\n").find(line => line.startsWith("http"));
        if (!link || !body.html?.includes("Choose a new password")) return send(422, {});
        resetLink = link;
        sentPasswordEmails.push(body);
        return send(200, { id: randomUUID() });
      }
      if (path === "/auth/v1/admin/generate_link") {
        if (role === "service_role" && body.type === "signup") {
          const id = ids.get(body.email);
          if (!id || (await db.query("select email_confirmed_at from auth.users where id=$1",[id])).rows[0]?.email_confirmed_at)
            return send(422, { code: "email_exists" });
          const code = String(randomInt(10 ** ownerCodeLength)).padStart(ownerCodeLength, "0");
          ownerTokens.set(body.email, { id, code, expires: Date.now() + 3600000 });
          return send(200,{ id,email:body.email,identities:[],hashed_token:random(),verification_type:"signup",email_otp:code });
        }
        if (role !== "service_role" || body.type !== "recovery" || !ids.has(body.email)) return send(403, {});
        const id = ids.get(body.email), hash = random();
        for (const [token, recovery] of recoveryTokens) if (recovery.id === id) recoveryTokens.delete(token);
        recoveryTokens.set(hash, { id, expires: Date.now() + 3600000 });
        return send(200, { id, email: body.email, identities: [],
          hashed_token: hash, verification_type: "recovery", email_otp: "123456",
          redirect_to: body.redirectTo, action_link: "http://localhost/verify" });
      }
      if (path === "/auth/v1/verify") {
        if(["magiclink","signup"].includes(body.type)) {
          const verification=ownerTokens.get(body.email);
          if(!verification || verification.code !== body.token || verification.expires<Date.now()) return send(403,{message:"Invalid verification token"});
          ownerTokens.delete(body.email);
          const address=[...ids.keys()].find(email=>ids.get(email)===verification.id);
          await db.query("update auth.users set email_confirmed_at=now() where id=$1",[verification.id]);
          return send(200,await issue(address,"otp"));
        }
        const recovery = recoveryTokens.get(body.token_hash);
        if (body.type !== "recovery" || !recovery || recovery.expires < Date.now()) return send(403, { message: "Invalid recovery token" });
        recoveryTokens.delete(body.token_hash);
        const address = [...ids.keys()].find(email => ids.get(email) === recovery.id);
        // Supabase's POST /verify issues an OTP session, including for recovery.
        return send(200, await issue(address, "otp"));
      }
      if (path === "/auth/v1/token") {
        if (new URL(req.url, "http://localhost").searchParams.get("grant_type") === "refresh_token") {
          refreshRequests++;
          const previous = refreshTokens.get(body.refresh_token);
          if (!previous) return send(400, { code: "refresh_token_not_found", message: "Invalid refresh token" });
          refreshTokens.delete(body.refresh_token);
          const address = [...ids.keys()].find(email => ids.get(email) === previous.id);
          return send(200, await issue(address, previous.amr[0].method, previous));
        }
        if (new URL(req.url, "http://localhost").searchParams.get("grant_type") === "pkce") {
          const confirmation = confirmationCodes.get(body.auth_code);
          if (!confirmation || createHash("sha256").update(body.code_verifier ?? "").digest("base64url") !== confirmation.challenge)
            return send(400, { message: "Invalid confirmation code" });
          confirmationCodes.delete(body.auth_code);
          let address = confirmation.address;
          if (confirmation.newAddress) {
            const uid = ids.get(address);
            await db.query("update auth.users set email=$1 where id=$2", [confirmation.newAddress, uid]);
            const password = passwords.get(address);
            ids.delete(address); passwords.delete(address);
            ids.set(confirmation.newAddress, uid); passwords.set(confirmation.newAddress, password);
            pendingEmails.delete(uid);
            address = confirmation.newAddress;
            for (const account of accounts.values()) if (account.id === uid) {
              account.email = address;
              account.new_email = undefined;
            }
          }
          return send(200, await issue(address, confirmation.method));
        }
        if (passwords.has(body.email) && passwords.get(body.email) === body.password &&
            !(await db.query("select email_confirmed_at from auth.users where id=$1", [ids.get(body.email)])).rows[0]?.email_confirmed_at)
          return send(400, { code: "email_not_confirmed", message: "Email not confirmed" });
        return passwords.has(body.email) &&
          passwords.get(body.email) === body.password
          ? send(200, await issue(body.email))
          : send(400, {});
      }
      if (path === "/auth/v1/invite" || path === "/auth/v1/otp") {
        emailRequests++;
        return send(400, {});
      }
      if (path === "/auth/v1/recover") {
        if (!ids.has(body.email)) return send(400, {});
        const code = random();
        confirmationCodes.set(code, { address: body.email, method: "recovery", challenge: body.code_challenge });
        const callback = new URL(new URL(req.url, "http://localhost").searchParams.get("redirect_to"));
        callback.searchParams.set("code", code);
        resetLink = callback.href;
        return send(200, {});
      }
      if (
        path === "/auth/v1/admin/users" ||
        path.startsWith("/auth/v1/admin/users/")
      ) {
        if (role !== "service_role") return send(403, {});
        const creating = req.method === "POST",
          uid = creating ? (body.id ?? randomUUID()) : path.split("/").pop();
        const prior = [...ids.keys()].find(
          (address) => ids.get(address) === uid,
        );
        const address = body.email || prior;
        if (!address || (ids.has(address) && ids.get(address) !== uid))
          return send(422, {
            code: "email_exists",
            message: "Email unavailable",
          });
        await db.transaction(async (tx) => {
          if (creating)
            await tx.query(
              "insert into auth.users(id,email,encrypted_password) values($1,$2,$3)",
              [uid, address, random()],
            );
          else if (body.password)
            await tx.query(
              "update auth.users set encrypted_password=$1 where id=$2",
              [random(), uid],
            );
          else
            await tx.query("update auth.users set email=$1 where id=$2", [
              address,
              uid,
            ]);
          await tx.query(
            "update auth.users set raw_app_meta_data=$1,email_confirmed_at=case when $3 then now() else email_confirmed_at end where id=$2",
            [body.app_metadata, uid, body.email_confirm !== false],
          );
        });
        if (body.app_metadata) appMetadata.set(uid, body.app_metadata);
        if (body.user_metadata) metadata.set(uid, body.user_metadata);
        const nextPassword = body.password ?? passwords.get(prior);
        if (prior && prior !== address) {
          passwords.delete(prior);
          ids.delete(prior);
        }
        passwords.set(address, nextPassword);
        ids.set(address, uid);
        return send(200, { id: uid, email: address, identities: [] });
      }
      if (path === "/auth/v1/user") {
        if (!user) return send(401, {});
        if (req.method === "PUT") {
          if (body.data) {
            const details = { ...(metadata.get(user.id) ?? {}), ...body.data };
            metadata.set(user.id, details);
            for (const account of accounts.values()) if (account.id === user.id) account.user_metadata = details;
          }
          if (body.email) {
            if (ids.has(body.email) && ids.get(body.email) !== user.id) return send(422, { code: "email_exists" });
            const code = random();
            pendingEmails.set(user.id, body.email);
            confirmationCodes.set(code, { address: user.email, newAddress: body.email, method: "email_change", challenge: body.code_challenge });
            const callback = new URL(new URL(req.url, "http://localhost").searchParams.get("redirect_to"));
            callback.searchParams.set("code", code);
            emailLink = callback.href;
            for (const account of accounts.values()) if (account.id === user.id) account.new_email = body.email;
          }
          if (body.password) {
            if (body.password === passwords.get(user.email)) return send(422, { code: "same_password", message: "Password was reused" });
            if (body.password === "fixtureBreachedPassword!") return send(422, {
              code: "weak_password", message: "Password is known to be weak", weak_password: { reasons: ["pwned"] },
            });
            passwords.set(user.email, body.password);
            await db.query("update auth.users set encrypted_password=$1 where id=$2",[random(),user.id]);
          }
        }
        return send(200, user);
      }
      if (path === "/auth/v1/logout") {
        const scope =
          new URL(req.url, "http://localhost").searchParams.get("scope") ??
          "global";
        for (const [key, account] of refreshTokens) {
          if (account.id === user?.id && (scope === "global" ||
            (scope === "local" ? account.session_id === user.session_id : account.session_id !== user.session_id)))
            refreshTokens.delete(key);
        }
        if (scope === "local") accounts.delete(token);
        else
          for (const [key, account] of accounts) {
            if (
              account.id === user?.id &&
              (scope === "global" || key !== token)
            )
              accounts.delete(key);
          }
        return send(204);
      }
      if (path.endsWith("jwks.json")) return send(200, { keys: [] });
      const name = path.split("/").pop();
      if (path.startsWith("/rest/v1/rpc/") && Object.hasOwn(signatures, name)) {
        const args = signatures[name];
        const rows = await roleQuery(
          db,
          role,
          user?.id,
          "select " +
            name +
            "(" +
            args.map((_, i) => "$" + (i + 1)).join(",") +
            ") as result",
          args.map((k) => body[k]),
          user,
        );
        if (name === "clock_with_pin" && dropClockResponse) {
          dropClockResponse = false;
          res.destroy();
          return;
        }
        return send(200, rows[0].result);
      }
      if (name === "organisation_memberships") {
        return send(
          200,
          await roleQuery(
            db,
            role,
            user?.id,
            "select m.role,jsonb_build_object('id',o.id,'name',o.name,'slug',o.slug,'timezone',o.timezone) as organisations from organisation_memberships m join organisations o on o.id=m.organisation_id where m.user_id=$1",
            [user?.id],
            user,
          ),
        );
      }
      if (
        ![
          "employees",
          "kiosk_devices",
          "work_sessions",
          "timesheet_edit_history",
        ].includes(name)
      )
        return send(404, {});
      const params = new URL(req.url, "http://localhost").searchParams;
      const sessionId = params.get("session_id")?.slice(3);
      let rows;
      if (name === "timesheet_edit_history")
        rows = await roleQuery(
          db,
          role,
          user?.id,
          "select * from timesheet_edit_history where session_id=$1 order by changed_at desc",
          [sessionId],
          user,
        );
      else if (name === "work_sessions") {
        const end = params.get("started_at")?.slice(3);
        if (params.get("ended_at") === "is.null") {
          rows = await roleQuery(db, role, user?.id,
            "select id from work_sessions where organisation_id=$1 and ended_at is null and voided_at is null and started_at<=$2",
            [params.get("organisation_id")?.slice(3), params.get("started_at")?.slice(4)], user);
        } else if (params.has("ended_at") || params.get("or")?.includes("ended_at.is.null") && !params.get("or")?.includes("and(")) {
          const ids =
            params.get("employee_id")?.slice(4, -1).split(",") ?? null;
          rows = await roleQuery(
            db,
            role,
            user?.id,
            "select id,employee_id,started_at,ended_at,reviewed_at,voided_at,note from work_sessions where organisation_id=$1 and started_at<$2 and (ended_at>$3 or ended_at is null) and voided_at is null and ($4::uuid[] is null or employee_id=any($4)) order by started_at,id",
            [
              params.get("organisation_id")?.slice(3),
              end,
              params.get("ended_at")?.slice(3) ?? params.get("or")?.match(/ended_at\.gt\.([^,)]+)/)?.[1],
              ids,
            ],
            user,
          );
        } else {
          const start = params.get("or")?.match(/ended_at\.gt\.([^,)]+)/)?.[1];
          rows = await roleQuery(
            db,
            role,
            user?.id,
            "select * from work_sessions where started_at<$1 and (ended_at>$2 or (ended_at is null and (voided_at is null or started_at>=$2))) order by started_at desc, id",
            [end, start],
            user,
          );
        }
      } else if (name === "employees" && params.has("user_id")) {
        rows = await roleQuery(db, role, user?.id,
          "select display_name from employees where organisation_id=$1 and user_id=$2 and active",
          [params.get("organisation_id")?.slice(3), params.get("user_id")?.slice(3)], user);
      } else
        rows = await roleQuery(
          db,
          role,
          user?.id,
          "select * from " + name,
          [],
          user,
        );
      res.setHeader(
        "content-range",
        rows.length ? "0-" + (rows.length - 1) + "/" + rows.length : "*/0",
      );
      send(200, rows);
    } catch {
      send(400, { message: "Local fixture request failed" });
    }
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return {
    email,
    adminEmail,
    password,
    org: f.org,
    harbour,
    harbourEmployee,
    formerEmployee,
    existingEmail,
    stripeCustomers: () => [...stripeCustomers.values()],
    addOwnerSetupEmployee: async org => {
      await db.query("insert into employees(organisation_id,display_name) values($1,'Setup employee')",[org]);
    },
    activateOwnerSetupKiosk: async org => {
      await db.query("insert into kiosk_devices(organisation_id,name,activated_at,expires_at) values($1,'Setup kiosk',now(),now()+interval '30 days')",[org]);
    },
    stripeSessions: () => [...stripeSessions.values()],
    setStripePriceAmount: (plan, amount) => { stripePrices.get("price_fixture_" + plan).unit_amount = amount; },
    failNextCheckouts: count => { checkoutFailures = count; },
    portalRequests: () => portalRequests,
    sentOwnerEmails: () => sentOwnerEmails,
    setOwnerCodeLength: length => { ownerCodeLength = length; },
    expireOwnerCode: email => { ownerTokens.get(email).expires = 0; },
    resetOwnerEmailCooldown: async () => { await db.query("update timesheet_private.owner_verification_limits set sent_at=clock_timestamp()-interval '61 seconds'"); },
    paidRegistrations: async () => (await db.query("select id,checkout_id,subscription_status,organisation_id,owner_user_id,timezone from timesheet_private.venue_registrations where paid_at is not null")).rows,
    payCheckout: id => {
      const session = stripeSessions.get(id);
      session.status = "complete"; session.payment_status = "paid";
      session.customer ??= "cus_" + id; session.subscription = "sub_" + id;
      stripeSubscriptions.set(session.subscription, { id: session.subscription, object: "subscription", customer: session.customer,
        metadata: session.metadata, livemode: false, status: "active", cancel_at_period_end: false,
        items: { data: [{ price: session.line_items.data[0].price, quantity: 1, current_period_end: Math.floor(Date.now()/1000)+30*86400 }] },
      });
      return session;
    },
    extendOvernightSession: async () => {
      await db.query("update work_sessions set ended_at='2025-11-23T02:00:00+10:00' where organisation_id=$1 and started_at='2025-11-20T22:00:00+10:00'", [f.org]);
    },
    addMissingClockOut: async () => {
      const employee = randomUUID();
      const day = new Date(Date.now() - 4 * 86400000).toISOString().slice(0, 10);
      await db.query("insert into employees(id,organisation_id,display_name) values($1,$2,'Missing Clockout')", [employee, f.org]);
      await db.query("insert into work_sessions(organisation_id,employee_id,started_at) values($1,$2,$3)", [f.org, employee, day + "T09:00:00+10:00"]);
    },
    emailRequests: () => emailRequests,
    refreshRequests: () => refreshRequests,
    passwordResetLink: () => resetLink,
    emailChangeLink: () => emailLink,
    sentPasswordEmails: () => sentPasswordEmails,
    resendAttempts: () => resendAttempts,
    failNextResetEmail: () => { failNextResetEmail = true; },
    sentContactEmails: () => sentContactEmails,
    sentInvitations: () => sentInvitations,
    failNextInvitationEmail: () => { failNextInvitationEmail = true; },
    clearAccessCooldown: async () => { await db.query("update timesheet_private.password_reset_limits set requested_at=clock_timestamp()-interval '61 seconds'"); },
    contactAttempts: () => contactAttempts,
    failNextContactEmail: () => { failNextContactEmail = true; },
    resetContactCooldown: async () => { await db.query("update timesheet_private.contact_email_limits set requested_at=clock_timestamp()-interval '61 seconds'"); },
    resetPublicContactCooldown: async () => { await db.query("update timesheet_private.public_contact_email_limits set started_at=clock_timestamp()-interval '61 minutes'"); },
    resendEndpoint: "http://127.0.0.1:" + server.address().port + "/test/resend/emails",
    stripeEndpoint: "http://127.0.0.1:" + server.address().port + "/test/stripe",
    dropReply: () => {
      dropClockResponse = true;
    },
    env: {
      NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:" + server.address().port,
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: publishable,
      SUPABASE_SECRET_KEY: secret,
      SHIFTBOOK_PIN_PEPPER: pepper,
      SHIFTBOOK_PIN_ENCRYPTION_KEY: random(),
      RESEND_KEY: resendKey,
      RESEND_FROM: "",
      STRIPE_SECRET_KEY: "sk_test_fixture_not_a_real_key",
      STRIPE_WEBHOOK_SECRET: "whsec_fixture_not_a_real_secret",
      STRIPE_MONTHLY_PRICE_ID: "price_fixture_monthly",
      STRIPE_ANNUAL_PRICE_ID: "price_fixture_annual",
    },
    close: async () => {
      server.closeAllConnections();
      server.close();
      await db.close();
    },
  };
}
