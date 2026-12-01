const passwordByteLimit = 72;

export const missingPasswordMessage = "Enter a new password.";
export const longPasswordMessage = `Use a shorter password. The limit is ${passwordByteLimit} bytes, and some characters use more than one byte.`;
export const missingConfirmationMessage = "Enter your new password again.";
export const passwordMismatchMessage = "The passwords do not match.";

export type ResetPasswordError = {
  message: string;
  field?: "password" | "confirmation";
};

export function validateResetPassword(password: string, confirmation: string): ResetPasswordError | null {
  if (!password) return { field: "password", message: missingPasswordMessage };
  if (new TextEncoder().encode(password).length > passwordByteLimit) return { field: "password", message: longPasswordMessage };
  if (!confirmation) return { field: "confirmation", message: missingConfirmationMessage };
  if (password !== confirmation) return { field: "confirmation", message: passwordMismatchMessage };
  return null;
}
