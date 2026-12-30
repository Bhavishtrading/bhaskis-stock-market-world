let cachedToken = null;
let tokenExpiresAt = 0;

export async function getBackendToken(forceRefresh = false) {
  if (
    !forceRefresh &&
    cachedToken &&
    Date.now() < tokenExpiresAt
  ) {
    return cachedToken;
  }

  const response = await fetch("/api/auth/backend-token", {
    method: "GET",
    cache: "no-store",
  });

  const data = await response.json();

  if (!response.ok || !data.success || !data.token) {
    cachedToken = null;
    tokenExpiresAt = 0;

    throw new Error(
      data.error || "Backend authentication failed."
    );
  }

  cachedToken = data.token;

  // Refresh token before its 10-minute expiry.
  tokenExpiresAt = Date.now() + 9 * 60 * 1000;

  return cachedToken;
}