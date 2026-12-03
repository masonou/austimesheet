import type { ContactIdentity } from "./contact";

export type ContactContext = {
  source: "admin-dashboard" | "public-site";
  page: string;
  sender: ContactIdentity;
  userId?: string;
  venue?: { id: string; name: string };
};

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, character => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
})[character]!);

// The calling server action supplies the source and identity. Future public
// forms can use the same template with their own validated sender details.
export function contactEmailContent(context: ContactContext, message: string) {
  const source = context.source === "admin-dashboard" ? "Admin dashboard" : "Public website";
  const details = [
    ["Source", source],
    ["Page", context.page],
    ["Name", context.sender.name || "Not set"],
    ["Email", context.sender.email],
    ...(context.userId ? [["Account ID", context.userId]] : []),
    ...(context.venue ? [["Venue", context.venue.name], ["Venue ID", context.venue.id]] : []),
  ];
  return {
    subject: `Shiftbook contact · ${source}`,
    reply_to: context.sender.email,
    text: `New Shiftbook message\n\n${details.map(([key, value]) => `${key}: ${value}`).join("\n")}\n\nMessage:\n${message}`,
    html: `<div style="font-family:Arial,sans-serif;color:#19352c;max-width:600px;margin:32px auto;padding:24px"><h1 style="font-size:24px">New Shiftbook message</h1><table style="border-collapse:collapse;font-size:14px">${details.map(([key, value]) => `<tr><th style="text-align:left;vertical-align:top;padding:5px 16px 5px 0">${escapeHtml(key)}</th><td style="padding:5px 0;overflow-wrap:anywhere">${escapeHtml(value)}</td></tr>`).join("")}</table><h2 style="font-size:18px;margin-top:28px">Message</h2><div style="white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.6">${escapeHtml(message)}</div></div>`,
  };
}
