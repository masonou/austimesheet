import { verifyDemo } from "./demo-workflow.mjs";
import { verifyRegistration } from "./registration-workflow.mjs";
import { verifyLandingPricing } from "./landing-pricing-workflow.mjs";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { constants } from "node:fs";
import { cp, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { createServer } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import readExcelFile from "read-excel-file/node";
import { chromium } from "playwright-core";
import { browserFixture } from "./browser-fixture.mjs";

// Copy only application sources, configuration and installed packages. A
// temporary app keeps both .env.local and the developer's dev server isolated.
const app = await mkdtemp(join(tmpdir(), "shiftbook-browser-"));
const fixture = await browserFixture();
let next, browser;
try {
  for (const name of [
    "src",
    "public",
    "package.json",
    "package-lock.json",
    "tsconfig.json",
    "next.config.ts",
    "node_modules",
  ])
    await cp(name, join(app, name), {
      recursive: true,
      verbatimSymlinks: true,
      mode: constants.COPYFILE_FICLONE,
    });
  const socket = createServer();
  await new Promise((r) => socket.listen(0, "127.0.0.1", r));
  const port = socket.address().port;
  await new Promise((r) => socket.close(r));
  const base = "http://localhost:" + port;
  const signInUrl = base + "/account/sign-in";
  const kioskOrigin = "http://127.0.0.1:" + port;
  const kioskUrl = kioskOrigin + "/test-cafe";
  next = spawn(
    process.execPath,
    [
      join(app, "node_modules/next/dist/bin/next"),
      "dev",
      "--port",
      String(port),
      "--hostname",
      "127.0.0.1",
    ],
    {
      cwd: app,
      env: {
        ...process.env,
        ...fixture.env,
        NODE_OPTIONS: (process.env.NODE_OPTIONS ?? "") + " --import=" + pathToFileURL(join(process.cwd(), "tests/resend-fetch-fixture.mjs")).href + " --import=" + pathToFileURL(join(process.cwd(), "tests/stripe-fetch-fixture.mjs")).href,
        SHIFTBOOK_TEST_RESEND_ENDPOINT: fixture.resendEndpoint,
        SHIFTBOOK_TEST_STRIPE_ENDPOINT: fixture.stripeEndpoint,
        SHIFTBOOK_APP_ORIGIN: base,
        SHIFTBOOK_KIOSK_ORIGIN: kioskOrigin,
        NEXT_TELEMETRY_DISABLED: "1",
      },
      stdio: "ignore",
    },
  );
  let ready = false;
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch(base)).ok) {
        ready = true;
        break;
      }
    } catch {}
    await delay(250);
  }
  assert(ready, "Local application did not start");
  browser = await chromium.launch({
    headless: true,
    executablePath:
      process.env.CHROME_PATH ||
      (process.platform === "darwin"
        ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
        : undefined),
  });
  async function login(page, email, password = fixture.password) {
    // Verify credentials from a signed-out browser, including after invitation setup.
    await page.context().clearCookies();
    await page.goto(signInUrl);
    await page.getByLabel("Work email").fill(email);
    await page.getByLabel("Password", { exact: true }).fill(password);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await page.waitForURL("**/workspace/**");
  }
  let tablet = await browser.newContext();
  tablet.setDefaultTimeout(30000);
  let admin = await tablet.newPage();
  const employee = await browser.newPage();
  let kiosk;
  await verifyLandingPricing(browser, base);
  await verifyRegistration(admin, fixture, base);
  await verifyDemo(admin);
  await employee.goto(base + "/workspace");
  await employee.waitForURL(signInUrl);
  await admin.goto(base);
  await admin.getByRole("link", { name: /^(sign|log) in$/i }).first().click();
  await admin.waitForURL(signInUrl);
  await admin.getByLabel("Work email").fill(fixture.adminEmail);
  await admin
    .getByLabel("Password", { exact: true })
    .fill("incorrect password");
  await admin.getByRole("button", { name: "Sign in", exact: true }).click();
  await admin
    .getByRole("alert")
    .getByText("Sign-in failed. Check your details and try again.")
    .waitFor();
  assert.equal(
    await admin.getByLabel("Work email").inputValue(),
    fixture.adminEmail,
  );
  assert.equal(
    await admin.getByLabel("Password", { exact: true }).inputValue(),
    "incorrect password",
  );
  await admin.getByLabel("Password", { exact: true }).fill(fixture.password);
  await admin.getByRole("button", { name: "Sign in", exact: true }).click();
  await admin.waitForURL("**/workspace/**");
  await login(employee, fixture.email);
  for (const [page, role] of [[admin, "admin"], [employee, "employee"]]) {
    const dashboard = base + "/workspace/" + fixture.org + "/" + role;
    if (role === "admin") {
      for (const section of ["?view=staff", "/reports"]) {
        await page.goto(dashboard + section);
        await page.getByRole("link", { name: "Shiftbook dashboard", exact: true }).click();
        await page.waitForURL(dashboard);
        await page.locator(".week-strip").waitFor();
      }
    } else {
      await page.getByRole("link", { name: "Shiftbook dashboard", exact: true }).click();
      await page.waitForURL(dashboard);
    }
    await page.reload();
    await page.locator(".week-strip").waitFor();
  }
  assert.equal(await employee.getByRole("link", { name: /kiosk/i }).count(), 0);
  await admin.getByRole("link", { name: "Employees", exact: true }).click();
  const directorySearch = admin.getByRole("searchbox", {
    name: "Search employees",
  });
  const archive = admin.locator("summary").filter({ hasText: "Archived employees" });
  const archivedProfile = admin.getByRole("link", { name: "Sam Wilson" });
  await archive.waitFor();
  assert.equal(await archivedProfile.count(), 0);
  await directorySearch.fill("wils");
  await archive.click();
  await archivedProfile.click();
  await admin.getByRole("heading", { name: "Sam Wilson" }).waitFor();
  await admin.getByRole("link", { name: "Employees", exact: true }).click();
  await directorySearch.fill("missing name");
  await admin.getByText("No active employees match your search.").waitFor();
  await directorySearch.fill("lEe");
  assert.equal(await admin.getByRole("link", { name: "Sam Wilson" }).count(), 0);
  await admin.getByRole("link", { name: "Alex Lee" }).click();
  await admin.getByText(fixture.email).waitFor();
  await admin.getByRole("button", { name: "Edit name" }).click();
  await admin.getByLabel("Employee name").fill("Alex Smith");
  await admin.getByRole("button", { name: "Save name" }).click();
  await admin.getByRole("heading", { name: "Alex Smith" }).waitFor();
  await admin.getByRole("button", { name: "Assign PIN" }).click();
  await admin.getByRole("button", { name: "Save new PIN" }).click();
  const responsePromise = admin.waitForResponse(
    (r) => r.request().method() === "POST" && r.url().includes("/workspace/"),
  );
  await admin.getByRole("button", { name: "Reveal PIN" }).click();
  assert.match(
    (await responsePromise).headers()["cache-control"] || "",
    /no-store/,
  );
  await admin.getByRole("button", { name: "Hide PIN" }).waitFor();
  const pin = await admin.locator(".issued-pin").innerText();
  assert(/^\d{6}$/.test(pin));
  await admin.getByRole("button", { name: "Hide PIN" }).click();
  await admin.getByRole("link", { name: "Kiosks", exact: true }).click();
  const link = admin.getByRole("link", { name: /Open Kiosk/ });
  assert.equal(await link.getAttribute("href"), kioskUrl);
  const opened = tablet.waitForEvent("page");
  await link.click();
  kiosk = await opened;
  await kiosk.getByText("Test café", { exact: true }).waitFor();
  assert.equal(
    await kiosk.getByRole("link", { name: "Return to dashboard" }).getAttribute("href"),
    base + "/workspace",
  );
  async function credentials(
    page,
    email = fixture.adminEmail,
    password = fixture.password,
  ) {
    await page.getByLabel("Admin email").fill(email);
    await page.getByLabel("Password", { exact: true }).fill(password);
  }
  await kiosk.goto(kioskOrigin + "/harbour-pub");
  await credentials(kiosk);
  await kiosk.getByRole("button", { name: "Activate Kiosk" }).click();
  await kiosk
    .getByRole("alert")
    .filter({ hasText: "administrator account" })
    .waitFor();
  await kiosk.goto(kioskUrl);
  await credentials(kiosk, fixture.email);
  await kiosk.getByRole("button", { name: "Activate Kiosk" }).click();
  await kiosk
    .getByRole("alert")
    .filter({ hasText: "administrator account" })
    .waitFor();
  await credentials(kiosk);
  await kiosk.getByLabel("Kiosk name").fill("Front counter");
  await kiosk.getByRole("button", { name: "Activate Kiosk" }).click();
  await kiosk.getByLabel("Enter your PIN").waitFor();
  assert(
    !(await tablet.cookies(kioskUrl)).some((c) =>
      c.name.includes("auth-token"),
    ),
  );
  assert(
    !(await tablet.cookies(base)).some((c) =>
      c.name.includes("shiftbook-kiosk"),
    ),
  );
  await kiosk.getByRole("link", { name: "Return to dashboard" }).click();
  await kiosk.waitForURL("**/workspace/**");
  await kiosk.goto(kioskUrl);
  await kiosk.getByLabel("Enter your PIN").waitFor();
  const adminUrl = admin.url();
  await admin.reload();
  await admin.getByRole("button", { name: "Delete kiosk" }).waitFor();
  await admin.getByRole("button", { name: "Rename", exact: true }).click();
  await admin.getByLabel("Device name").fill("Front desk");
  await admin.getByRole("button", { name: "Save name" }).click();
  await admin.getByText("Front desk", { exact: true }).waitFor();
  const blocked = await employee.goto(kioskOrigin + new URL(adminUrl).pathname);
  assert.equal(blocked.status(), 404);
  await employee.goto(base + "/workspace");
  await kiosk.goto(kioskOrigin + "/harbour-pub");
  await kiosk
    .getByRole("alert")
    .filter({ hasText: "another workplace" })
    .waitFor();
  assert.equal(await kiosk.getByLabel("Enter your PIN").count(), 0);
  await kiosk.goto(kioskUrl);
  await kiosk.getByLabel("Enter your PIN").waitFor();
  const stored = await tablet.storageState();
  const cookie = stored.cookies.find(
    (c) => c.name === "__Host-shiftbook-kiosk",
  );
  assert(
    cookie?.httpOnly &&
      cookie.secure &&
      cookie.expires > Date.now() / 1000 + 89 * 86400,
  );
  await tablet.close();
  tablet = await browser.newContext({ storageState: stored });
  kiosk = await tablet.newPage();
  admin = await tablet.newPage();
  await admin.goto(adminUrl);
  await kiosk.goto(kioskUrl);
  async function clock() {
    await kiosk.getByLabel("Enter your PIN").fill(pin);
    await kiosk
      .getByRole("button", { name: "Clock In / Out", exact: true })
      .click();
  }
  await clock();
  await kiosk.getByRole("heading", { name: "Alex · Clocked IN" }).waitFor();
  assert.equal(await kiosk.getByRole("button", { name: "Exit Kiosk", exact: true }).count(), 0);
  await employee.reload();
  await employee.getByText("Open session", { exact: true }).waitFor();
  for (const label of ["Total hours", "Weekday hours", "Weekend hours"]) {
    await employee.locator(".metric").filter({ hasText: label }).waitFor();
  }
  assert.equal(await employee.locator(".metric").filter({ hasText: "Work sessions" }).count(), 0);
  assert.equal(await employee.locator(".metric").filter({ hasText: "Pending review" }).count(), 0);
  assert.equal(await employee.locator(".metric").filter({ hasText: "Working now" }).count(), 0);
  const openSessionPage = await tablet.newPage();
  const adminDashboard = base + "/workspace/" + fixture.org + "/admin";
  await openSessionPage.goto(adminDashboard + "?week=2025-11-17");
  await openSessionPage.locator(".metric").filter({ hasText: "Working now" }).locator("strong").filter({ hasText: /^1$/ }).waitFor();
  assert.equal(await openSessionPage.locator(".metric").filter({ hasText: "Work sessions" }).count(), 0);
  await openSessionPage.goto(adminDashboard);
  await openSessionPage.getByRole("button", { name: /Open session for Alex/ }).click();
  const openSessionModal = openSessionPage.getByRole("dialog");
  await openSessionModal.getByRole("button", { name: "Edit session", exact: true }).click();
  await openSessionModal.getByRole("button", { name: "Work date" }).waitFor();
  assert.equal(await openSessionModal.getByLabel("Clock out time").inputValue(), "");
  await openSessionModal.getByRole("button", { name: "Work date" }).click();
  await openSessionModal.getByRole("grid").waitFor();
  await openSessionPage.keyboard.press("Escape");
  await openSessionModal.getByLabel("Clock out time").fill("23:00");
  await openSessionModal.getByLabel("Clock out time").fill("");
  assert.equal(await openSessionModal.getByLabel("Finishes next day").isChecked(), false);
  assert((await openSessionModal.getByLabel("Finishes next day").boundingBox()).width < 24);
  await openSessionModal.getByLabel("Note", { exact: true }).fill("Open session correction");
  await openSessionModal.getByRole("button", { name: "Save changes" }).click();
  await openSessionPage.getByText("Session updated.").waitFor();
  await openSessionPage.close();
  await kiosk.getByLabel("Enter your PIN").waitFor();
  fixture.dropReply();
  await clock();
  await kiosk.getByRole("button", { name: "Check recorded result" }).click();
  await kiosk.getByRole("heading", { name: "Alex · Clocked OUT" }).waitFor();
  const countPage = await tablet.newPage();
  await countPage.goto(adminDashboard);
  await countPage.locator(".metric").filter({ hasText: "Working now" }).locator("strong").filter({ hasText: /^0$/ }).waitFor();
  await countPage.close();
  await employee.reload();
  assert.equal(
    await employee.getByText("Open session", { exact: true }).count(),
    0,
  );
  await kiosk.getByLabel("Enter your PIN").waitFor();
  await admin.getByRole("button", { name: "Delete kiosk" }).click();
  await admin.getByRole("button", { name: "Confirm deletion" }).click();
  await admin.getByText("Kiosk deleted.").waitFor();
  await clock();
  await kiosk
    .getByRole("alert")
    .filter({ hasText: "access has ended" })
    .waitFor();
  await admin.getByText("No registered kiosks yet.").waitFor();
  await kiosk.reload();
  await kiosk.getByRole("button", { name: "Activate Kiosk" }).waitFor();
  await credentials(kiosk);
  await kiosk.getByRole("button", { name: "Activate Kiosk" }).click();
  await kiosk.getByLabel("Enter your PIN").waitFor();
  assert.equal(await kiosk.getByRole("button", { name: "Exit Kiosk", exact: true }).count(), 0);
  await admin.reload();
  await admin.getByRole("button", { name: "Delete kiosk" }).click();
  await admin.getByRole("button", { name: "Confirm deletion" }).click();
  await admin.getByText("No registered kiosks yet.").waitFor();
  const historical = "?week=2025-11-17";
  const timesheetsUrl = base + "/workspace/" + fixture.org + "/admin";
  const employeeFilter = admin.getByRole("combobox", { name: "Filter by employee" });
  await admin.goto(timesheetsUrl + "?week=2025-11-24&employee=" + fixture.formerEmployee);
  await admin.getByText(/Showing historical sessions for Sam Wilson/).waitFor();
  await admin.getByRole("button", { name: /Open session for Sam Wilson/ }).waitFor();
  assert.equal(await employeeFilter.inputValue(), "All employees");
  await admin.getByRole("button", { name: "Filter", exact: true }).click();
  await admin.waitForURL((url) => !url.searchParams.get("employee"));
  await admin.getByRole("button", { name: /Open session for Sam Wilson/ }).waitFor();

  await admin.goto(timesheetsUrl + historical);
  await employeeFilter.click();
  assert.equal(await admin.getByRole("option", { name: /Sam Wilson/ }).count(), 0);
  await employeeFilter.pressSequentially("wils");
  await admin.getByText("No employees match your search.").waitFor();
  await employeeFilter.fill("smi");
  await admin.getByRole("option", { name: "Alex Smith" }).click();
  await admin.getByRole("button", { name: "Filter", exact: true }).click();
  await admin.waitForURL((url) => !!url.searchParams.get("employee"));
  assert.equal(new URL(admin.url()).searchParams.get("week"), "2025-11-17");
  assert.equal(await employeeFilter.inputValue(), "Alex Smith");
  await admin.getByRole("button", { name: "Add session" }).click();
  const modal = admin.getByRole("dialog");
  const employeeField = modal.getByRole("combobox", { name: "Employee" });
  assert.equal(await employeeField.inputValue(), "Alex Smith");
  await modal.getByRole("button", { name: "Close" }).click();
  await employeeFilter.click();
  await admin.getByRole("option", { name: "All employees" }).click();
  await admin.getByRole("button", { name: "Filter", exact: true }).click();
  await admin.waitForURL((url) => !url.searchParams.get("employee"));
  await admin.getByRole("button", { name: "Add session" }).click();
  await employeeField.click();
  await modal.getByRole("option", { name: "Alex Smith" }).waitFor();
  assert.equal(await modal.getByRole("option", { name: /Sam Wilson/ }).count(), 0);
  await employeeField.fill("wilson");
  await modal.getByText("No employees match your search.").waitFor();
  await employeeField.press("Escape");
  assert.equal(await modal.getByRole("listbox").count(), 0);
  assert(await modal.isVisible());
  await employeeField.fill("SMI AL");
  await employeeField.press("ArrowDown");
  await employeeField.press("Enter");
  assert.equal(await employeeField.inputValue(), "Alex Smith");
  for (const label of ["Work"]) {
    await modal.getByRole("button", { name: label + " date" }).click();
    await admin.keyboard.press("Escape");
    assert.equal(await modal.getByRole("grid").count(), 0);
    await modal.getByRole("button", { name: label + " date" }).click();
    await modal
      .getByRole("gridcell", { name: /19/ })
      .getByRole("button")
      .click();
  }
  await modal.getByLabel("Clock in time").fill("17:00");
  await modal.getByLabel("Clock out time").fill("22:30");
  await modal.getByRole("button", { name: "Add session" }).click();
  await admin.getByText("Session added.", { exact: true }).waitFor();
  const row = admin.getByRole("button", { name: /Open session for Alex/ });
  await row.click();
  await modal.getByRole("button", { name: "Edit session", exact: true }).click();
  assert.equal(await modal.getByLabel("Clock in time").inputValue(), "17:00");
  assert.equal(await modal.getByLabel("Clock out time").inputValue(), "22:30");
  for (const label of ["Work"]) {
    await modal.getByRole("button", { name: label + " date" }).click();
    await modal.locator('[data-day="2025-11-20"]').getByRole("button").click();
    await modal.getByRole("button", { name: label + " date" }).click();
    await modal.getByRole("gridcell", { name: /19/ }).getByRole("button").click();
  }
  await modal.getByLabel("Clock out time").fill("22:45");
  await modal.getByRole("button", { name: "Save changes" }).click();
  await admin.getByText("Session updated.").waitFor();
  await row.click();
  await modal.getByRole("button", { name: "Mark Reviewed" }).click();
  await admin.getByText("Session marked Reviewed.").waitFor();
  await row.click();
  await modal.getByRole("button", { name: "Reopen for correction" }).click();
  await modal.getByText("Session reopened for correction.").waitFor();
  await modal.getByRole("button", { name: "Work date" }).waitFor();
  await modal.getByLabel("Finishes next day").waitFor();
  await modal.getByLabel("Clock out time").fill("23:00");
  await modal.getByLabel("Note", { exact: true }).fill("Dinner service");
  await modal.getByRole("button", { name: "Save changes" }).click();
  await admin.getByText("Session updated.").waitFor();
  await admin
    .locator(".metric.primary strong")
    .filter({ hasText: /^6h$/ })
    .waitFor();
  await employee.goto(
    base + "/workspace/" + fixture.org + "/employee" + historical,
  );
  await employee
    .locator(".metric.primary strong")
    .filter({ hasText: /^6h$/ })
    .waitFor();
  await employee.getByText("Dinner service").waitFor();
  assert.equal(
    await employee
      .getByRole("button", { name: /Edit session|Add session/ })
      .count(),
    0,
  );
  await row.click();
  await modal.getByText("Change history").click();
  await modal.getByText("Session edited", { exact: true }).first().waitFor();
  await modal.getByRole("button", { name: "Mark Reviewed" }).click();
  await admin.getByText("Session marked Reviewed.").waitFor();
  await employee.reload();
  await employee.getByText("Reviewed", { exact: true }).waitFor();
  await admin.getByRole("link", { name: "Reports", exact: true }).click();
  await admin.getByLabel("Reporting period").selectOption("fortnight");
  await admin.getByLabel("Start date").fill("2025-11-17");
  await admin.getByLabel("Employees", { exact: true }).selectOption("some");
  const reportEmployeeSearch = admin.getByRole("searchbox", { name: "Search employees" });
  await reportEmployeeSearch.fill("smi");
  assert.equal(await admin.getByRole("checkbox", { name: /Sam Wilson/ }).count(), 0);
  await admin
    .getByRole("checkbox", { name: "Alex Smith", exact: true })
    .check();
  await admin.getByRole("button", { name: "Apply filters" }).click();
  await admin
    .getByRole("heading", { name: "Mon 17/11/2025 - Sun 30/11/2025" })
    .waitFor();
  await admin
    .locator(".metric.primary strong")
    .filter({ hasText: /^6\.00$/ })
    .waitFor();
  await admin.locator(".report-person summary").click();
  await admin.getByText("Dinner service", { exact: true }).waitFor();
  const reportUrl = admin.url();
  assert.equal(await admin.getByRole("link", { name: "Work sessions CSV", exact: true }).count(), 0);
  const excelLink = admin.getByRole("link", { name: "Export", exact: true });
  const excelUrl = new URL(await excelLink.getAttribute("href"), base);
  const fileUrl = new URL(excelUrl);
  fileUrl.searchParams.set("format", "detail");
  const detail = await admin.request.get(fileUrl.href);
  assert.equal(detail.status(), 200);
  assert.match(detail.headers()["cache-control"], /no-store/);
  assert.match(
    detail.headers()["content-disposition"],
    /2025-11-17-to-2025-11-30\.csv/,
  );
  assert.match(await detail.text(), /"6.00","Reviewed","Dinner service"/);
  assert.equal(await admin.getByRole("link", { name: "Employee summary CSV" }).count(), 0);
  const removedExportUrl = new URL(fileUrl);
  removedExportUrl.searchParams.set("format", "summary");
  const removedExport = await admin.request.get(removedExportUrl.href);
  assert.equal(removedExport.status(), 400);
  assert.match(await removedExport.text(), /Choose Excel or Work sessions CSV/);
  const excel = await admin.request.get(excelUrl.href);
  assert.equal(excel.status(), 200);
  assert.match(excel.headers()["cache-control"], /no-store/);
  assert.match(excel.headers()["content-type"], /spreadsheetml.sheet/);
  assert.match(
    excel.headers()["content-disposition"],
    /alex-smith-2025-11-17-to-2025-11-30\.xlsx/,
  );
  const individual = await readExcelFile(await excel.body());
  assert.deepEqual(
    individual.map((sheet) => sheet.sheet),
    ["Alex Smith"],
  );
  assert(
    individual[0].data.some(
      (row) =>
        row[6] === 6 && row[7] === "Reviewed" && row[8] === "Dinner service",
    ),
  );
  for (const url of [reportUrl, fileUrl.href, excelUrl.href]) {
    assert.equal((await employee.request.get(url)).status(), 404);
    assert.equal(
      (
        await admin.request.get(url.replace(fixture.org, fixture.harbour))
      ).status(),
      404,
    );
  }
  excelUrl.searchParams.append("employee", fixture.harbourEmployee);
  assert.equal((await admin.request.get(excelUrl.href)).status(), 400);
  fileUrl.searchParams.set("employee", fixture.harbourEmployee);
  assert.equal((await admin.request.get(fileUrl.href)).status(), 400);
  assert.equal(
    await employee.getByRole("link", { name: "Reports" }).count(),
    0,
  );
  await admin.getByLabel("Employees", { exact: true }).selectOption("all");
  await admin.getByRole("button", { name: "Apply filters" }).click();
  await admin
    .locator(".metric.primary strong")
    .filter({ hasText: /^10\.00$/ })
    .waitFor();
  await admin
    .getByText(
      "1 completed session is pending review and included in these totals.",
    )
    .waitFor();
  const former = admin
    .locator(".report-person summary")
    .filter({ hasText: "Sam Wilson (inactive)" });
  assert.match(await former.innerText(), /Saturday\s+2\.00/);
  assert.equal(await admin.getByText("Harbour employee").count(), 0);
  const team = await admin.request.get(
    new URL(await excelLink.getAttribute("href"), base).href,
  );
  assert.equal(team.status(), 200);
  const [overview, ...teamSheets] = await readExcelFile(await team.body());
  assert.equal(overview.sheet, "Overview");
  assert.deepEqual(teamSheets.map((s) => s.sheet).sort(), [
    "Alex Smith",
    "Sam Wilson",
  ]);
  assert.deepEqual(overview.data.at(-1), ["Overall total", 8, 2, 0, 10]);
  assert(
    teamSheets
      .find((s) => s.sheet === "Sam Wilson")
      .data.some(
        (row) =>
          row[3] === 2 && row[4] === 2 && row[6] === 4 && row[7] === "Pending",
      ),
  );
  const savedReport = new URL(reportUrl);
  savedReport.searchParams.append("employee", fixture.formerEmployee);
  await admin.goto(savedReport.href);
  await admin.getByText(/This saved report includes archived employees/).waitFor();
  await admin.locator(".metric.primary strong").filter({ hasText: /^10\.00$/ }).waitFor();
  assert.equal(await admin.getByRole("checkbox", { name: /Sam Wilson/ }).count(), 0);
  await reportEmployeeSearch.fill("wilson");
  await admin.getByText("No employees match your search.").waitFor();
  await admin.getByRole("button", { name: "Apply filters" }).click();
  await admin.waitForURL(reportUrl);
  await admin.locator(".metric.primary strong").filter({ hasText: /^6\.00$/ }).waitFor();
  await admin.setViewportSize({ width: 390, height: 844 });
  await admin.goto(
    base + "/workspace/" + fixture.org + "/admin?week=2025-11-17",
  );
  await admin.getByRole("button", { name: "Add session" }).click();
  await employeeField.fill("alex");
  await modal.getByRole("option", { name: "Alex Smith" }).click();
  await modal.getByLabel("Work date", { exact: true }).fill("2025-11-19");
  await modal.getByLabel("Clock in time", { exact: true }).fill("10:00");
  await modal.getByLabel("Clock out time", { exact: true }).fill("11:00");
  await modal.getByRole("button", { name: "Add session" }).click();
  await admin.getByText("Session added.").waitFor();
  await admin.getByText("Wed, 19 Nov").first().waitFor();
  await admin.getByRole("button", { name: /Open session for Alex.*at 10:00/ }).click();
  await modal.getByRole("button", { name: "Edit session", exact: true }).click();
  assert.equal(
    await modal.getByLabel("Clock in time", { exact: true }).inputValue(),
    "10:00",
  );
  await modal.getByLabel("Clock out time", { exact: true }).fill("11:30");
  await modal.getByRole("button", { name: "Save changes" }).click();
  await admin.getByText("Session updated.").waitFor();
  // Overnight entry uses one date; multi-day records must never be shortened on edit.
  await admin.getByRole("button", { name: "Add session" }).click();
  await employeeField.fill("alex");
  await modal.getByRole("option", { name: "Alex Smith" }).click();
  await modal.getByLabel("Work date", { exact: true }).fill("2025-11-20");
  await modal.getByLabel("Clock in time").fill("22:00");
  await modal.getByLabel("Clock out time").fill("02:00");
  await modal.getByLabel("Finishes next day").check();
  await modal.getByText("Total hours · 4h", { exact: true }).waitFor();
  await modal.getByRole("button", { name: "Add session" }).click();
  await admin.getByText("Session added.").waitFor();
  const overnight = admin.getByRole("button", { name: /Open session for Alex.*at 22:00/ });
  await overnight.click();
  await modal.getByRole("button", { name: "Edit session", exact: true }).click();
  assert(await modal.getByLabel("Finishes next day").isChecked());
  await modal.getByRole("button", { name: "Close", exact: true }).click();
  await fixture.extendOvernightSession();
  await admin.reload();
  await overnight.click();
  await modal.getByRole("button", { name: "Edit session", exact: true }).click();
  assert.equal(await modal.getByLabel("Clock-out date", { exact: true }).inputValue(), "2025-11-23");
  await modal.getByLabel("Note", { exact: true }).fill("Check long shift");
  await modal.getByRole("button", { name: "Save changes" }).click();
  await admin.getByText("Session updated.").waitFor();
  await admin.goto(base + "/workspace/" + fixture.org + "/admin/reports?period=custom&start=2025-11-17&end=2025-11-23");
  await admin.getByText("Check sessions lasting 24 hours or longer before payroll").waitFor();
  await admin.locator(".report-person summary").filter({ hasText: "Alex Smith" }).click();
  const longRow = admin.getByRole("row").filter({ hasText: "Check long shift" });
  await longRow.getByText("3 days later", { exact: true }).waitFor();
  assert.equal(await longRow.locator("td").nth(1).innerText(), "22:00");
  await admin.getByRole("link", { name: "Check session", exact: true }).click();
  await modal.getByRole("button", { name: "Edit session", exact: true }).click();
  await modal.getByLabel("Clock-out date", { exact: true }).fill("2025-11-21");
  await modal.getByRole("button", { name: "Save changes" }).click();
  await admin.getByText("Session updated.").waitFor();
  await admin.getByRole("link", { name: "Reports", exact: true }).click();
  await admin.goto(base + "/workspace/" + fixture.org + "/admin/reports?period=custom&start=2025-11-17&end=2025-11-23");
  await admin.locator(".report-person summary").filter({ hasText: "Alex Smith" }).click();
  await admin.getByText("Next day", { exact: true }).waitFor();
  await admin.goto(base + "/workspace/" + fixture.org + "/admin?week=2025-11-17");
  await admin.setViewportSize({ width: 1280, height: 720 });
  await admin.getByRole("link", { name: "Employees", exact: true }).click();
  await admin.getByRole("button", { name: "Add Employee" }).click();
  let form = admin.getByRole("dialog");
  await form.getByLabel("Full name").fill("Jordan Lee");
  await form.getByRole("button", { name: "Save employee" }).click();
  await admin.getByRole("link", { name: "Jordan Lee" }).click();
  await admin.getByText("Kiosk only", { exact: true }).waitFor();
  const address = "jordan@example.test";
  await admin.getByRole("button", { name: "Reveal PIN" }).click();
  await admin.getByRole("button", { name: "Hide PIN" }).waitFor();
  const jordanPin = await admin.locator(".issued-pin").innerText();
  await admin.getByRole("button", { name: "Enable dashboard access" }).click();
  await admin.getByLabel("Dashboard login email").fill(address);
  fixture.failNextInvitationEmail();
  await admin.getByRole("button", { name: "Save login email" }).click();
  await admin.getByText("Invitation pending", { exact: true }).waitFor();
  await admin.getByText(/The email could not be sent/).waitFor();
  assert.equal(fixture.sentInvitations().length, 0);
  assert.equal(await admin.getByTestId("issued-password").count(), 0);
  await admin.getByRole("button", { name: "Cancel", exact: true }).click();
  await admin.getByRole("button", { name: "Resend invitation", exact: true }).click();
  await admin.getByRole("button", { name: "Send invitation", exact: true }).click();
  await admin.getByText(/Please wait a minute before sending another invitation/).waitFor();
  await fixture.clearAccessCooldown();
  await admin.getByRole("button", { name: "Send invitation", exact: true }).click();
  await admin.getByText(/Invitation sent/).waitFor();
  assert.equal(fixture.sentInvitations().length, 1);
  const invitation = fixture.sentInvitations()[0];
  assert.deepEqual(invitation.to, [address]);
  assert(invitation.text.includes(jordanPin));
  assert(invitation.html.includes(jordanPin));
  let invitationLink = invitation.text.split("\n").find(line => line.startsWith("http"));
  assert(invitationLink);
  await admin.reload();
  assert.equal(await admin.getByTestId("issued-password").count(), 0);
  const recipient = await browser.newPage();
  assert.equal((await recipient.request.head(invitationLink)).status(), 204);
  await recipient.goto(invitationLink);
  await recipient.getByRole("heading", { name: "Create your account", exact: true }).waitFor();
  assert.equal((await recipient.request.get(base + "/workspace/" + fixture.org + "/employee")).status(), 404);
  const staleRecipient = await browser.newContext({ storageState: await recipient.context().storageState() });
  await fixture.clearAccessCooldown();
  await admin.getByRole("button", { name: "Resend invitation", exact: true }).click();
  await admin.getByRole("button", { name: "Send invitation", exact: true }).click();
  await admin.getByText(/Invitation sent/).waitFor();
  await recipient.reload();
  assert.equal(await recipient.getByLabel("New password", { exact: true }).count(), 0);
  invitationLink = fixture.sentInvitations().at(-1).text.split("\n").find(line => line.startsWith("http"));
  await recipient.goto(invitationLink);
  await recipient.getByRole("heading", { name: "Create your account", exact: true }).waitFor();
  const firstPassword = "EmployeeChosen123!";
  await recipient.getByLabel("New password", { exact: true }).fill(firstPassword);
  await recipient.getByLabel("Confirm new password", { exact: true }).fill("mismatch");
  await recipient.getByRole("button", { name: "Create account", exact: true }).click();
  await recipient.getByRole("alert").getByText("The passwords do not match.").waitFor();
  await recipient.getByLabel("Confirm new password", { exact: true }).fill(firstPassword);
  await recipient.screenshot({ path: join(tmpdir(), "shiftbook-invitation-setup.png"), fullPage: true });
  await recipient.getByRole("button", { name: "Create account", exact: true }).click();
  await recipient.waitForURL(base + "/workspace/" + fixture.org + "/employee");
  await recipient.locator(".week-strip").waitFor();
  assert.equal((await staleRecipient.request.get(base + "/workspace/" + fixture.org + "/employee")).status(), 404);
  await staleRecipient.close();
  await recipient.goto(invitationLink);
  await recipient.waitForURL(signInUrl + "?notice=link-expired");
  await login(recipient, address, firstPassword);
  await admin.reload();
  await admin.getByText("Linked", { exact: true }).waitFor();
  await admin.getByRole("button", { name: "Change PIN" }).click();
  await admin.getByRole("combobox", { name: /New PIN/ }).selectOption("manual");
  await admin.getByLabel("New six-digit PIN").fill("009542");
  await admin.getByRole("button", { name: "Save new PIN" }).click();
  await admin.getByText(/PIN saved/).waitFor();
  await login(recipient, address, firstPassword);
  await fixture.clearAccessCooldown();
  await admin.getByRole("button", { name: "Send password reset" }).click();
  await admin.getByRole("button", { name: "Send reset link" }).click();
  await admin.getByText(/Password reset email sent/).waitFor();
  await login(recipient, address, firstPassword);
  await recipient.goto(fixture.passwordResetLink());
  await recipient.getByRole("heading", { name: "Choose a new password", exact: true }).waitFor();
  const nextPassword = "AnotherEmployee456!";
  await recipient.getByLabel("New password", { exact: true }).fill(nextPassword);
  await recipient.getByLabel("Confirm new password", { exact: true }).fill(nextPassword);
  await recipient.getByRole("button", { name: "Save new password", exact: true }).click();
  await recipient.waitForURL(signInUrl + "?notice=password-updated");
  await admin.getByRole("button", { name: "Reveal PIN" }).click();
  await admin.getByRole("button", { name: "Hide PIN" }).waitFor();
  assert.equal(await admin.locator(".issued-pin").innerText(), "009542");
  await recipient.goto(signInUrl);
  await recipient.getByLabel("Work email").fill(address);
  await recipient.getByLabel("Password", { exact: true }).fill(firstPassword);
  await recipient.getByRole("button", { name: "Sign in", exact: true }).click();
  await recipient
    .getByText("Sign-in failed. Check your details and try again.", {
      exact: true,
    })
    .waitFor();
  await recipient.goto(signInUrl);
  await recipient.getByLabel("Work email").fill(address);
  await recipient.getByLabel("Password", { exact: true }).fill("009542");
  await recipient.getByRole("button", { name: "Sign in", exact: true }).click();
  await recipient
    .getByText("Sign-in failed. Check your details and try again.", {
      exact: true,
    })
    .waitFor();
  await login(recipient, address, nextPassword);
  await admin.getByRole("button", { name: "Deactivate employee" }).click();
  await admin.getByRole("button", { name: "Confirm status change" }).click();
  await admin.getByText("Inactive", { exact: true }).waitFor();
  assert.equal((await recipient.reload()).status(), 404);
  await admin.getByRole("button", { name: "Reactivate employee" }).click();
  await admin.getByRole("button", { name: "Confirm status change" }).click();
  await admin.getByText("Active", { exact: true }).waitFor();
  await admin.getByRole("button", { name: "Change login email" }).click();
  await admin
    .getByLabel("Dashboard login email")
    .fill("jordan-new@example.test");
  await admin.getByRole("button", { name: "Save login email" }).click();
  await admin.getByText("jordan-new@example.test", { exact: true }).waitFor();
  await login(recipient, "jordan-new@example.test", nextPassword);
  await admin.getByRole("link", { name: "Back to employees" }).click();
  await admin.getByRole("button", { name: "Add Employee" }).click();
  form = admin.getByRole("dialog");
  await form.getByLabel("Full name").fill("New starter");
  await form.getByLabel("Login email (optional)").fill("starter@example.test");
  await form.getByRole("combobox", { name: /New PIN/ }).selectOption("manual");
  await form.getByLabel("New six-digit PIN").fill("001290");
  await form.getByRole("button", { name: "Save employee" }).click();
  await admin.getByText(/Invitation sent/).waitFor();
  const starterInvitation = fixture.sentInvitations().at(-1);
  assert.deepEqual(starterInvitation.to, ["starter@example.test"]);
  assert(starterInvitation.text.includes("001290"));
  const starter = await browser.newPage();
  await starter.goto(starterInvitation.text.split("\n").find(line => line.startsWith("http")));
  await starter.getByRole("heading", { name: "Create your account", exact: true }).waitFor();
  await starter.getByLabel("New password", { exact: true }).fill("StarterChosen123!");
  await starter.getByLabel("Confirm new password", { exact: true }).fill("StarterChosen123!");
  await starter.getByRole("button", { name: "Create account", exact: true }).click();
  await starter.waitForURL(base + "/workspace/" + fixture.org + "/employee");
  await starter.locator(".week-strip").waitFor();
  await admin.reload();
  assert.equal(await admin.getByTestId("issued-password").count(), 0);
  assert.equal(fixture.emailRequests(), 0);
  await fixture.addMissingClockOut();
  await admin.goto(base + "/workspace/" + fixture.org + "/admin/reports");
  await admin.getByText("Missing clock-outs need attention", { exact: true }).waitFor();
  await admin.getByRole("link", { name: "Correct session", exact: true }).click();
  await modal.getByText(/Missing clock-out: this session/).waitFor();
  await modal.getByRole("button", { name: "Edit session", exact: true }).click();
  await modal.getByLabel("Clock out time").fill("17:00");
  await modal.getByRole("button", { name: "Save changes" }).click();
  await admin.getByText("Session updated.").waitFor();
  await admin.goto(base + "/workspace/" + fixture.org + "/admin/reports");
  await admin.getByRole("heading", { name: "Employee breakdown", exact: true }).waitFor();
  assert.equal(await admin.getByText("Missing clock-outs need attention", { exact: true }).count(), 0);
  console.log(
    "PASS kiosk, timesheet corrections, individual and team Excel workbooks, CSV downloads and report permissions, employee dashboard provisioning, password and email changes, and deactivation.",
  );
} finally {
  await browser?.close();
  if (next && next.exitCode === null) {
    const closed = once(next, "exit");
    next.kill("SIGTERM");
    await closed;
  }
  await fixture.close();
  await rm(app, { recursive: true, force: true });
}
