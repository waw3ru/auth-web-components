/**
 * Shared helpers for the E2E suite: unique identities, the dev-only credential
 * store, TOTP generation and Shadow-DOM-friendly locators.
 */
import crypto from "node:crypto";
import { expect, type APIRequestContext, type Page } from "@playwright/test";

/** Origin of the auth server under test. */
export const AUTH_URL = process.env.AUTH_URL ?? "http://localhost:3000";

/** Monotonic-ish unique email so repeated runs never collide. */
let counter = 0;
export function uniqueEmail(prefix = "e2e"): string {
  counter += 1;
  return `${prefix}-${Date.now()}-${counter}@example.com`;
}

/** A unique phone number in the E.164 range reserved for testing. */
export function uniquePhone(prefix = "1555"): string {
  counter += 1;
  return `+${prefix}${String(Date.now()).slice(-7)}${String(counter).padStart(2, "0")}`;
}

/** A record returned by the dev-only `GET /api/dev/last-token` endpoint. */
export interface DevTokenRecord {
  identifier: string;
  type: string;
  token: string;
  url?: string;
  context?: string;
  createdAt: number;
}

/**
 * Reads the most recent credential delivered for `identifier`.
 * Fails the test when nothing was recorded (i.e. the delivery interceptor is
 * not running).
 */
export async function lastToken(
  request: APIRequestContext,
  identifier: string,
): Promise<DevTokenRecord> {
  const response = await request.get(
    `${AUTH_URL}/api/dev/last-token?identifier=${encodeURIComponent(identifier)}`,
  );
  expect(
    response.ok(),
    `expected a dev token for ${identifier}, got ${response.status()}`,
  ).toBe(true);
  return (await response.json()) as DevTokenRecord;
}

/* ------------------------------------------------------------------ *
 * TOTP (RFC 6238) — used by the MFA spec
 * ------------------------------------------------------------------ */

/** RFC 4648 base32 decoder (otpauth:// secrets are base32). */
export function base32Decode(input: string): Buffer {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const ch of input.replace(/=+$/, "").toUpperCase()) {
    const idx = alphabet.indexOf(ch);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

/** Generates a 6-digit TOTP code for the given base32 secret. */
export function totp(secret: string, at = Date.now()): string {
  const key = base32Decode(secret);
  const counter = Math.floor(at / 1000 / 30);
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(counter));
  const hmac = crypto.createHmac("sha1", key).update(buf).digest();
  const offset = hmac[19] & 0xf;
  const code =
    ((hmac[offset] & 0x7f) << 24) |
    (hmac[offset + 1] << 16) |
    (hmac[offset + 2] << 8) |
    hmac[offset + 3];
  return String(code % 1_000_000).padStart(6, "0");
}

/** Pulls the base32 secret out of an `otpauth://totp/...` URI. */
export function secretFromTotpUri(uri: string): string {
  const withoutScheme = decodeURIComponent(uri).split("?")[1] ?? "";
  const secret = new URLSearchParams(withoutScheme).get("secret");
  if (!secret) throw new Error(`No secret in TOTP URI: ${uri}`);
  return secret;
}

/* ------------------------------------------------------------------ *
 * Page helpers
 * ------------------------------------------------------------------ */

/** Resolves the first element matching `selector` inside any open shadow root. */
export function shadow(page: Page, selector: string) {
  // Playwright's CSS engine pierces open shadow roots automatically, so this
  // is a normal locator — kept as a helper for readability at call sites.
  return page.locator(selector).first();
}

/** Asserts that the host element carries the expected design token. */
export async function expectToken(
  page: Page,
  selector: string,
  token: string,
  expected: string,
): Promise<void> {
  const value = await page
    .locator(selector)
    .first()
    .evaluate(
      (el, [name]) => getComputedStyle(el).getPropertyValue(name).trim(),
      [token] as const,
    );
  expect(value).toBe(expected);
}

/* ------------------------------------------------------------------ *
 * Auth-flow helpers
 * ------------------------------------------------------------------ */

/** Origin of the example app that exposes the protected `/api/me`. */
export const APP_URL = process.env.APP_URL ?? "http://localhost:3001";

/**
 * Waits until a component has finished fetching `/api/config/branding`.
 *
 * Tabs and copy are derived from branding, so tests must not assert on them
 * before this resolves — otherwise they race the fetch.
 */
export async function waitForBranding(page: Page, selector = "auth-sign-in"): Promise<void> {
  await page.waitForFunction(
    (sel) => {
      const el = document.querySelector(sel) as (HTMLElement & { ready?: boolean }) | null;
      return !!el && el.ready === true;
    },
    selector,
    { timeout: 15_000 },
  );
}

/** Signs up a fresh account through the Better Auth REST API. */
export async function signUp(
  request: APIRequestContext,
  email: string,
  password = "e2e-passw0rd!",
): Promise<void> {
  const res = await request.post(`${AUTH_URL}/api/auth/sign-up/email`, {
    headers: { Origin: AUTH_URL, "Content-Type": "application/json" },
    data: { name: `E2E ${email.split("@")[0]}`, email, password },
  });
  expect(res.ok(), `sign-up failed: ${res.status()} ${await res.text()}`).toBe(true);
}

/** Signs in through the REST API (used to seed state for a browser flow). */
export async function signIn(
  request: APIRequestContext,
  email: string,
  password = "e2e-passw0rd!",
): Promise<void> {
  const res = await request.post(`${AUTH_URL}/api/auth/sign-in/email`, {
    headers: { Origin: AUTH_URL, "Content-Type": "application/json" },
    data: { email, password },
  });
  expect(res.ok(), `sign-in failed: ${res.status()} ${await res.text()}`).toBe(true);
}

/** Signs the REST request context out (does not touch the browser context). */
export async function signOut(request: APIRequestContext): Promise<void> {
  await request.post(`${AUTH_URL}/api/auth/sign-out`, {
    headers: { Origin: AUTH_URL, "Content-Type": "application/json" },
    data: {},
  });
}

/**
 * Types a one-time code into the segmented input.
 *
 * `host` scopes the lookup: `<auth-sign-in>` embeds a second
 * `<auth-otp-verify>`, so an unscoped selector would match two sets of cells.
 */
export async function fillOtp(page: Page, code: string, host = "auth-sign-in"): Promise<void> {
  const scope = page.locator(host);
  // Clear first: a retry after a rejected code must not leave stale digits
  // behind (and the cells only auto-submit once they are all filled again).
  for (let i = 0; i < code.length; i += 1) {
    await scope.getByTestId(`otp-cell-${i}`).fill("");
  }
  for (let i = 0; i < code.length; i += 1) {
    await scope.getByTestId(`otp-cell-${i}`).fill(code[i]);
  }
}

/** Reads the current session from the auth server using the browser cookies. */
export async function getSession(page: Page): Promise<{ user?: { id?: string; email?: string } } | null> {
  const res = await page.request.get(`${AUTH_URL}/api/auth/get-session`, {
    headers: { Origin: AUTH_URL },
  });
  if (!res.ok()) return null;
  return (await res.json()) as { user?: { id?: string; email?: string } };
}

/**
 * Proves control of the mailbox by following the emailed verification link.
 *
 * Better Auth deletes every credential an `emailVerified: false` account has
 * accrued when an email-primary proof (magic link / email OTP) arrives, so any
 * test that mixes password login with those methods must verify first. This
 * mirrors what a real user does the moment they click the link in their inbox.
 */
export async function verifyEmail(request: APIRequestContext, email: string): Promise<void> {
  const record = await lastToken(request, email);
  expect(record.type, `expected an email-verification credential for ${email}`).toBe(
    "email-verification",
  );
  const res = await request.get(record.url as string, { maxRedirects: 0 });
  expect(res.status(), `verify-email failed: ${await res.text()}`).toBe(302);
}
