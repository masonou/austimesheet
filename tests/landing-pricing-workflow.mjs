import assert from "node:assert/strict";
import { join } from "node:path";
import { tmpdir } from "node:os";

export async function verifyLandingPricing(browser, base) {
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    const pricing = page.locator("#pricing");
    const monthly = pricing.getByRole("radio", { name: "Monthly", exact: true });
    const annual = pricing.getByRole("radio", { name: "Annually Save 25%", exact: true });
    const amount = pricing.locator('p[class*="rateAmount"]');
    const features = pricing.getByRole("list");
    await page.goto(base);
    await page.waitForLoadState("networkidle");
    await annual.waitFor();
    assert(await annual.isChecked());
    for (const width of [1280, 768, 580, 390, 320]) {
      await page.setViewportSize({ width, height: 1000 });
      for (const plan of ["annual", "monthly"]) {
        await (plan === "annual" ? annual : monthly).check();
        await amount.filter({ hasText: plan === "annual" ? "$180" : "$20" }).waitFor();
        assert.match(await amount.innerText(), plan === "annual" ? /\$180\s*\/ year/ : /\$20\s*\/ month/);
        assert(await pricing.getByText(plan === "annual" ? "Equivalent to $15/month" : "Billed monthly", { exact: true }).isVisible());
        assert(await pricing.getByText("Save 25%", { exact: true }).isVisible());
        assert(await pricing.getByText("All prices in AUD, per venue. Save $60 a year with annual billing.", { exact: true }).isVisible());
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `Overflow at ${width}px`);
        const columns = await features.evaluate(node => getComputedStyle(node).gridTemplateColumns.split(" ").length);
        assert.equal(columns, width <= 580 ? 1 : 2);
        const cta = pricing.getByRole("button", { name: "Get started", exact: true });
        assert.equal(await cta.count(), 1);
        const ctaBox = await cta.boundingBox(), featureBox = await features.boundingBox();
        assert(ctaBox.y > featureBox.y + featureBox.height);
        const radioBox = await monthly.locator("..").boundingBox();
        assert(radioBox.height >= 44);
        if (width === 1280 || width === 320) {
          await pricing.screenshot({ path: join(tmpdir(), `shiftbook-pricing-${width}-${plan}.png`) });
        }
      }
    }
    await monthly.focus();
    await page.keyboard.press("ArrowRight");
    assert(await annual.isChecked());
    assert(await annual.locator("+ span").evaluate(node => getComputedStyle(node).outlineStyle !== "none"));
    await page.keyboard.press("ArrowLeft");
    assert(await monthly.isChecked());

    for (const plan of ["monthly", "annual"]) {
      await page.goto(base + "/?plan=" + plan);
      await page.waitForLoadState("networkidle");
      assert(await (plan === "annual" ? annual : monthly).isChecked());
      await pricing.getByRole("button", { name: "Get started", exact: true }).click();
      await page.getByRole("heading", { name: "Create your account." }).waitFor();
      assert.equal(new URL(page.url()).searchParams.get("plan"), plan);
      assert.equal(await page.locator('input[name="plan"]').inputValue(), plan);
      await page.reload();
      assert.equal(await page.locator('input[name="plan"]').inputValue(), plan);
    }
    await page.goto(base + "/?plan=invalid");
    await page.waitForLoadState("networkidle");
    assert(await annual.isChecked());

    // Native form submission still carries the selected radio without hydration.
    const noJs = await browser.newContext({ javaScriptEnabled: false });
    try {
      const p = await noJs.newPage();
      await p.goto(base);
      const section = p.locator("#pricing");
      await section.getByRole("radio", { name: "Monthly", exact: true }).check();
      await section.getByRole("button", { name: "Get started", exact: true }).click();
      await p.getByRole("heading", { name: "Create your account." }).waitFor();
      assert.equal(new URL(p.url()).searchParams.get("plan"), "monthly");
    } finally { await noJs.close(); }
  } finally { await context.close(); }
}
