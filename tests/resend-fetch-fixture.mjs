// Explicitly preloaded only by the Account browser test's child app. Production
// code always targets Resend; this adapter keeps tests offline with a dummy key.
const originalFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (url === "https://api.resend.com/emails") {
    const request = new Request(input, init);
    return originalFetch(process.env.SHIFTBOOK_TEST_RESEND_ENDPOINT, {
      method: request.method,
      headers: request.headers,
      body: await request.arrayBuffer(),
      signal: request.signal,
    });
  }
  return originalFetch(input, init);
};
