// Test-process-only adapter. Production always calls the official Stripe API.
const originalFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
  if (url.origin === "https://api.stripe.com") {
    const request = new Request(input, init);
    return originalFetch(process.env.SHIFTBOOK_TEST_STRIPE_ENDPOINT + url.pathname + url.search, {
      method: request.method, headers: request.headers,
      ...(["GET", "HEAD"].includes(request.method) ? {} : { body: await request.arrayBuffer() }),
      signal: request.signal,
    });
  }
  return originalFetch(input, init);
};
