export function parseWebUrl(value: string) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? url : null;
  } catch {
    return null;
  }
}

export function posthogConfig() {
  const token = process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN?.trim();
  const host = process.env.NEXT_PUBLIC_POSTHOG_HOST?.trim();
  if (!token || !host) return null;

  const url = parseWebUrl(host);
  if (url?.protocol !== "https:" || url.href !== url.origin + "/") return null;

  return { token, host: url.origin };
}
