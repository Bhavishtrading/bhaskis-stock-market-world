
import crypto from "crypto";
import { TOTP, Secret } from "otpauth";

const SESSION_DURATION = 24 * 60 * 60;

function getSecret() {
  const secret = process.env.AUTH_SESSION_SECRET;

  if (!secret) {
    throw new Error("AUTH_SESSION_SECRET is missing");
  }

  return secret;
}

export function verifyWebsiteOTP(code) {
  const secret = process.env.TOTP_SECRET;

  if (!secret || !/^\d{6}$/.test(code)) {
    return false;
  }

  const totp = new TOTP({
    issuer: "Bhaski Stock Market World",
    label: "Website Access",
    algorithm: "SHA1",
    digits: 6,
    period: 30,
    secret: Secret.fromBase32(secret),
  });

  return totp.validate({ token: code, window: 1 }) !== null;
}

export function createSessionToken() {
  const now = Math.floor(Date.now() / 1000);

  const payload = {
    iat: now,
    exp: now + SESSION_DURATION,
  };

  const encoded = Buffer.from(JSON.stringify(payload)).toString("base64url");

  const signature = crypto
    .createHmac("sha256", getSecret())
    .update(encoded)
    .digest("base64url");

  return `${encoded}.${signature}`;
}

export function verifySessionToken(token) {
  try {
    if (!token || typeof token !== "string") return false;

    const parts = token.split(".");
    if (parts.length !== 2) return false;

    const [encoded, signature] = parts;

    const expected = crypto
      .createHmac("sha256", getSecret())
      .update(encoded)
      .digest();

    const received = Buffer.from(signature, "base64url");

    if (
      received.length !== expected.length ||
      !crypto.timingSafeEqual(received, expected)
    ) {
      return false;
    }

    const payload = JSON.parse(
      Buffer.from(encoded, "base64url").toString("utf8")
    );

    const now = Math.floor(Date.now() / 1000);

    return Number.isFinite(payload.exp) && payload.exp > now;
  } catch {
    return false;
  }
}

export function createBackendToken() {
  const now = Math.floor(Date.now() / 1000);

  const payload = {
    iat: now,
    exp: now + 10 * 60,
    aud: "bhaski-render-api",
  };

  const encoded = Buffer.from(JSON.stringify(payload)).toString("base64url");

  const signature = crypto
    .createHmac("sha256", getSecret())
    .update(encoded)
    .digest("base64url");

  return `${encoded}.${signature}`;
}
export function verifyBackendToken(token) {
  try {
    if (!token || typeof token !== "string") return false;

    const parts = token.split(".");
    if (parts.length !== 2) return false;

    const [encoded, signature] = parts;

    const expected = crypto
      .createHmac("sha256", getSecret())
      .update(encoded)
      .digest();

    const received = Buffer.from(signature, "base64url");

    if (
      received.length !== expected.length ||
      !crypto.timingSafeEqual(received, expected)
    ) {
      return false;
    }

    const payload = JSON.parse(
      Buffer.from(encoded, "base64url").toString("utf8")
    );

    const now = Math.floor(Date.now() / 1000);

    return (
      payload.aud === "bhaski-render-api" &&
      Number.isFinite(payload.iat) &&
      Number.isFinite(payload.exp) &&
      payload.iat <= now &&
      payload.exp > now &&
      payload.exp - payload.iat <= 10 * 60
    );
  } catch {
    return false;
  }
}