import assert from "node:assert/strict";

export async function verifyDemo(page) {
  const link = name => page.getByRole("link", { name, exact: true });
  const button = name => page.getByRole("button", { name, exact: true });
  const modal = page.getByRole("dialog");
  await button("Add session").click();
  await modal.getByRole("combobox", { name: "Employee" }).fill("Sam");
  await modal.getByRole("option", { name: "Sam Taylor" }).click();
  await modal.getByLabel("Note", { exact: true }).fill("Test demo shift");
  await modal.getByRole("button", { name: "Add session" }).click();
  await page.getByRole("cell", { name: "Test demo shift" }).click();
  await button("Edit session").click();
  await modal.getByLabel("Note", { exact: true }).fill("Edited demo shift");
  await button("Save changes").click();
  await link("Reports").click();
  await page.getByRole("heading", { name: "Employee breakdown", exact: true }).waitFor();
  assert.equal(await button("Employee summary CSV").count(), 0);
  for (const label of ["Export Excel", "Work sessions CSV"]) {
    const [file] = await Promise.all([page.waitForEvent("download"), button(label).click()]);
    assert.equal(await file.failure(), null);
  }
  await link("Timesheets").click();
  await page.getByRole("cell", { name: "Edited demo shift" }).click();
  await button("Void session").click();
  await button("Confirm void").click();
  await page.getByRole("cell", { name: "Voided" }).waitFor();
  await link("Employees").click();
  await page.getByRole("link", { name: /Alex Lee/ }).click();
  await button("Reveal PIN").click();
  await page.getByText("123456", { exact: true }).waitFor();
  await link("Kiosks").click();
  await page.getByRole("link", { name: /Open Kiosk/ }).click();
  await button("Activate Kiosk").click();
  await page.getByLabel("Enter your PIN").fill("123456");
  await button("Clock In / Out").click();
  await page.getByRole("heading", { name: /Alex · Clocked IN/ }).waitFor();
  await link("Back to kiosks").click();
  await link("Timesheets").click();
  await page.getByRole("cell", { name: "Currently working" }).waitFor();
  await page.reload();
  await button("Add session").waitFor();
  assert.equal(await page.getByRole("cell", { name: "Edited demo shift" }).count(), 0);
  assert.equal(await page.getByRole("cell", { name: "Currently working" }).count(), 0);
}
