"use server";

import { createHmac } from "node:crypto";
import { headers } from "next/headers";
import { expectedHost } from "@/lib/hosts";
import { serviceClient } from "@/lib/supabase/service";

export type EnquiryState = {
  sentTo?: string;
  error?: string;
  field?: "venue" | "email";
};

export async function submitVenueEnquiry(
  _: EnquiryState,
  form: FormData,
): Promise<EnquiryState> {
  const requestHeaders = await headers();
  if (!expectedHost(requestHeaders, "app", true))
    return { error: "Please reopen this form on Shiftbook and try again." };

  const rawVenue = form.get("venue");
  const rawEmail = form.get("email");
  const venue = typeof rawVenue === "string" ? rawVenue.trim() : "";
  const email =
    typeof rawEmail === "string" ? rawEmail.trim().toLowerCase() : "";
  if (!venue || venue.length > 120)
    return {
      field: "venue",
      error: "Enter a venue name of up to 120 characters.",
    };
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    return { field: "email", error: "Enter a valid contact email address." };

  const unavailable = {
    error: "We couldn’t confirm your request. Please try again.",
  };
  try {
    const client = serviceClient();
    // Only the configured hosting platform supplies a trusted network address.
    const source =
      process.env.VERCEL === "1"
        ? requestHeaders.get("x-vercel-forwarded-for")
        : null;
    const digest = createHmac("sha256", process.env.SUPABASE_SECRET_KEY!)
      .update("venue-enquiry:" + (source || "shared"))
      .digest("hex");
    const { data, error } = await client.rpc("submit_venue_enquiry", {
      venue,
      email,
      source_key: digest,
    });
    if (error || typeof data !== "boolean") return unavailable;
    if (!data)
      return {
        error: "Several venue requests have been sent. Please try again in an hour.",
      };
    return { sentTo: email };
  } catch {
    return unavailable;
  }
}
