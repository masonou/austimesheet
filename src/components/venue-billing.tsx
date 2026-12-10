import { manageVenueBilling } from "@/app/workspace/billing-actions";
import { requireWorkspace } from "@/lib/workspace";
import { Button } from "./ui/button";

export async function VenueBilling({ org, unavailable = false }: { org: string; unavailable?: boolean }) {
  const { client } = await requireWorkspace(org, "admin");
  const { data, error } = await client.rpc("venue_billing", { org });
  // Existing manually billed venues keep their current account screen.
  if (error || !data) return null;
  const labels: Record<string, string> = { active: "Active", past_due: "Payment overdue", unpaid: "Unpaid", canceled: "Cancelled", paused: "Paused", incomplete: "Payment incomplete", incomplete_expired: "Expired" };
  return <section className="panel account-settings-panel" style={{ marginTop: "1.25rem" }} aria-labelledby="billing-title">
    <h2 id="billing-title">Subscription &amp; billing</h2>
    <p className="account-setting-hint">{data.plan === "annual" ? "Annual billing" : "Monthly billing"} · {labels[data.status] ?? "Updating"}</p>
    {data.cancel_at_period_end && data.status !== "canceled" && <p className="account-notice">Your subscription is scheduled to end after the current billing period.</p>}
    {data.status === "canceled" && <p className="account-setting-hint">To resume attendance for this venue, <a href={`/workspace/${org}/admin?view=support`}>contact support</a>.</p>}
    <form action={manageVenueBilling.bind(null, org)} style={{ marginTop: "1rem" }}>
      <Button type="submit">Manage billing</Button>
    </form>
    <p className="account-setting-hint" style={{ marginTop: ".75rem" }}>View invoices, update your payment method or cancel your subscription.</p>
    {unavailable && <p className="error" role="alert">We couldn’t open billing. Please try again shortly.</p>}
  </section>;
}
