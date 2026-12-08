export const venueTimezones = [
  ["Australia/Brisbane", "Queensland — Brisbane"],
  ["Australia/Sydney", "New South Wales / ACT — Sydney"],
  ["Australia/Melbourne", "Victoria — Melbourne"],
  ["Australia/Adelaide", "South Australia — Adelaide"],
  ["Australia/Perth", "Western Australia — Perth"],
  ["Australia/Hobart", "Tasmania — Hobart"],
  ["Australia/Darwin", "Northern Territory — Darwin"],
  ["Australia/Broken_Hill", "Broken Hill"],
  ["Australia/Eucla", "Eucla"],
  ["Australia/Lord_Howe", "Lord Howe Island"],
] as const;

// Continue accepting the zone on historical registrations and saved drafts.
export const validVenueTimezone = (value: unknown): value is string => typeof value === "string" &&
  (value === "Australia/Lindeman" || venueTimezones.some(([zone]) => zone === value));
export type OwnerRegistrationAccount = { id: string; email: string; needs_password: boolean; staff_invitation_pending: boolean; initialPlan?: "monthly" | "annual"; draft?: { version?: string; venue?: string; timezone?: string; plan?: "monthly" | "annual"; entryPlan?: "monthly" | "annual" } };
export type OwnerVenue = { id: string; venue_name: string; plan: "monthly" | "annual"; timezone: string; paid_at: string | null; organisation_id: string | null; checkout_id: string | null; subscription_status: string | null };

export const registrationAccountError = "We couldn’t start email verification. Check your details, or log in or reset your password if you already have an account.";

export const registrationOtpConfigurationError = "Supabase Email OTP length must be set to 6 digits. Update Authentication → Sign In / Providers → Email, save, then resend your code.";
