/**
 * Delivery layer for every out-of-band credential Better Auth emits:
 *
 *   • magic links              (`magicLink.sendMagicLink`)
 *   • email OTPs               (`emailOTP.sendVerificationOTP`)
 *   • phone OTPs               (`phoneNumber.sendOTP` / `sendPasswordResetOTP`)
 *   • password reset links     (`emailAndPassword.sendResetPassword`)
 *   • MFA email OTPs           (`twoFactor.otpOptions.sendOTP`)
 *
 * In `development` / `test` no SMTP or SMS provider is required: the message is
 * printed to the console **and** recorded in an in-memory ring buffer that the
 * dev-only endpoint `GET /api/dev/last-token?identifier=…` exposes so Playwright
 * (and humans) can complete the flows without paid providers.
 *
 * In `production` the same store is used only when `EXPOSE_DEV_TOKENS=true`;
 * otherwise a loud warning is logged because no real provider is wired up yet.
 */
import { env } from "./env.js";

/** Discriminator for the kind of credential that was delivered. */
export type DevTokenType =
  | "magic-link"
  | "email-otp"
  | "email-verification"
  | "phone-otp"
  | "password-reset"
  | "password-reset-otp"
  | "mfa-otp";

/** A single delivered credential. */
export interface DevTokenRecord {
  /** Normalised identifier the credential belongs to (email or phone). */
  identifier: string;
  /** Which flow produced it. */
  type: DevTokenType;
  /** The raw token/OTP code that was sent. */
  token: string;
  /** Fully clickable URL when the flow produced one (magic/reset links). */
  url?: string;
  /** Extra context, e.g. the email-OTP purpose (`sign-in`, `forget-password`). */
  context?: string;
  /** Epoch milliseconds when it was recorded. */
  createdAt: number;
}

/** Latest record per identifier — enough for E2E flows that read "the" code. */
const store = new Map<string, DevTokenRecord>();

/** Keeps the buffer bounded if a long-lived dev server is hammered. */
const MAX_IDENTIFIERS = 500;

/** Lower-cases emails / trims phone numbers so lookups are stable. */
function normalise(identifier: string): string {
  return identifier.trim().toLowerCase();
}

/** Records a delivered credential and mirrors it to the console. */
export function recordToken(record: DevTokenRecord): DevTokenRecord {
  const key = normalise(record.identifier);
  const entry: DevTokenRecord = { ...record, identifier: key };
  if (store.size >= MAX_IDENTIFIERS) {
    const oldest = store.keys().next().value;
    if (oldest !== undefined) store.delete(oldest);
  }
  store.set(key, entry);

  const preview = entry.url ?? entry.token;
  const mode = env.isDevLike ? "DEV/TEST" : "PRODUCTION(unexposed)";
  console.log(
    `[delivery:${mode}] type=${entry.type} identifier=${entry.identifier} → ${preview}`,
  );
  return entry;
}

/** Returns the most recent record for an identifier, or `undefined`. */
export function getLatestToken(identifier: string): DevTokenRecord | undefined {
  return store.get(normalise(identifier));
}

/** Clears the store — used by tests that need a clean slate. */
export function clearTokens(): void {
  store.clear();
}

/** `true` when the dev token endpoint may answer requests. */
export function devTokenEndpointEnabled(): boolean {
  return env.exposeDevTokens;
}

/** True once a real delivery provider is configured for the given channel. */
function emailProviderConfigured(): boolean {
  return env.smtp.host !== "";
}
function smsProviderConfigured(): boolean {
  return env.sms.provider !== "" && env.sms.apiKey !== "";
}

/**
 * Shared delivery decision:
 *  - dev/test → always log + store
 *  - production → warn when no provider is configured, store only if allowed
 */
function deliver(
  type: DevTokenType,
  identifier: string,
  token: string,
  extras: { url?: string; context?: string } = {},
): void {
  if (env.isDevLike || env.exposeDevTokens) {
    recordToken({ type, identifier, token, ...extras, createdAt: Date.now() });
    return;
  }
  console.warn(
    `[delivery] ${type} for ${identifier} could not be sent: no SMTP/SMS provider is configured. ` +
      `Set SMTP_HOST / SMS_PROVIDER, or wire your own provider in src/delivery.ts.`,
  );
}

/* ------------------------------------------------------------------ *
 * Better Auth hooks — one function per plugin option
 * ------------------------------------------------------------------ */

/** `magicLink({ sendMagicLink })` */
export function sendMagicLink(data: {
  email: string;
  url: string;
  token: string;
}): void {
  if (!env.magicLinkEnabled) return;
  deliver("magic-link", data.email, data.token, { url: data.url, context: "magic-link" });
}

/** `emailOTP({ sendVerificationOTP })` */
export async function sendEmailOTP(data: {
  email: string;
  otp: string;
  type: "sign-in" | "email-verification" | "forget-password" | "change-email";
}): Promise<void> {
  if (!env.emailOtpEnabled) return;
  deliver("email-otp", data.email, data.otp, { context: data.type });
  // A real SMTP integration would go here (see SMTP_* env placeholders).
  if (env.isDevLike && !emailProviderConfigured()) return;
}

/** `phoneNumber({ sendOTP })` */
export async function sendPhoneOTP(data: {
  phoneNumber: string;
  code: string;
}): Promise<void> {
  if (!env.phoneOtpEnabled) return;
  deliver("phone-otp", data.phoneNumber, data.code, { context: "phone-otp" });
  if (env.isDevLike && !smsProviderConfigured()) return;
}

/** `phoneNumber({ sendPasswordResetOTP })` */
export async function sendPhonePasswordResetOTP(data: {
  phoneNumber: string;
  code: string;
}): Promise<void> {
  deliver("password-reset-otp", data.phoneNumber, data.code, {
    context: "phone-password-reset",
  });
}

/** `emailAndPassword({ sendResetPassword })` */
export async function sendPasswordReset(data: {
  user: { email: string };
  url: string;
  token: string;
}): Promise<void> {
  deliver("password-reset", data.user.email, data.token, {
    url: data.url,
    context: "password-reset",
  });
}

/**
 * `emailVerification({ sendVerificationEmail })`
 *
 * Verification matters beyond the email itself: Better Auth treats an
 * `emailVerified: false` account as *unproven*, so a later magic-link or
 * email-OTP sign-in strips the password credential (see
 * `revokeUnprovenAccountAccess`). Sending — and consuming — this link keeps
 * password + link/OTP methods usable on the same account.
 */
export async function sendVerificationEmail(data: {
  user: { email: string };
  url: string;
  token: string;
}): Promise<void> {
  deliver("email-verification", data.user.email, data.token, {
    url: data.url,
    context: "email-verification",
  });
}

/** `twoFactor({ otpOptions: { sendOTP } })` — MFA challenge via email. */
export function sendMfaOTP(data: { user: { email: string }; otp: string }): void {
  deliver("mfa-otp", data.user.email, data.otp, { context: "mfa-otp" });
}
