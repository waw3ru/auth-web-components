/**
 * Better Auth configuration.
 *
 * Everything is driven by `src/env.ts` so a deployment can flip providers and
 * branding on/off without touching code. Feature toggles decide which plugins
 * are registered at all — a disabled method therefore has **no** route, which
 * is why `/api/config/branding` can safely advertise exactly what exists.
 */
import { betterAuth } from "better-auth";
import { bearer } from "better-auth/plugins/bearer";
import { emailOTP } from "better-auth/plugins/email-otp";
import { jwt } from "better-auth/plugins/jwt";
import { magicLink } from "better-auth/plugins/magic-link";
import { phoneNumber } from "better-auth/plugins/phone-number";
import { twoFactor } from "better-auth/plugins/two-factor";
import { env, allowedOrigins } from "./env.js";
import { createDatabaseHandle } from "./db.js";
import {
  sendEmailOTP,
  sendMfaOTP,
  sendMagicLink,
  sendPasswordReset,
  sendPhoneOTP,
  sendPhonePasswordResetOTP,
  sendVerificationEmail,
} from "./delivery.js";

/** Builds (once) the Better Auth instance for the current environment. */
export async function createAuth() {
  const databaseHandle = await createDatabaseHandle();

  // ---- Social providers -------------------------------------------------
  // Google is only registered when both credentials are present so an empty
  // `.env` never produces a dead "Continue with Google" button.
  const socialProviders: Record<string, unknown> = {};
  if (env.googleEnabled && env.googleClientId && env.googleClientSecret) {
    socialProviders.google = {
      clientId: env.googleClientId,
      clientSecret: env.googleClientSecret,
      scope: ["openid", "email", "profile"],
    };
  }

  // ---- Plugin list ------------------------------------------------------
  const plugins = [];

  plugins.push(
    // `jwt` mints asymmetric (EdDSA) keys stored server-side and publishes them
    // at `/.well-known/jwks.json`, letting Python/Go verify tokens locally.
    // `bearer` additionally accepts the session token via `Authorization:`,
    // which is what non-JavaScript backends send.
    jwt({
      jwks: { jwksPath: "/.well-known/jwks.json" },
      jwt: {
        issuer: env.baseURL,
        audience: env.brand.appName,
        expirationTime: "15m",
      },
    }),
    bearer(),
  );

  if (env.magicLinkEnabled) {
    plugins.push(
      magicLink({
        expiresIn: 60 * 5, // 5 minutes
        sendMagicLink,
      }),
    );
  }

  if (env.emailOtpEnabled) {
    plugins.push(
      emailOTP({
        otpLength: 6,
        expiresIn: 300, // 5 minutes
        sendVerificationOTP: sendEmailOTP,
        // Allow a first-time user to sign in with an OTP (auto-provisions the
        // account and marks it verified).
        disableSignUp: false,
      }),
    );
  }

  if (env.phoneOtpEnabled) {
    plugins.push(
      phoneNumber({
        otpLength: 6,
        expiresIn: 300,
        sendOTP: sendPhoneOTP,
        sendPasswordResetOTP: sendPhonePasswordResetOTP,
        phoneNumberValidator: async (value) => /^\+?[1-9]\d{6,14}$/.test(value),
        // A verified phone number may sign in (and register) without a
        // pre-existing account — this is what makes Phone OTP a full
        // sign-in method rather than a profile-verification step.
        signUpOnVerification: {
          getTempEmail: (phoneNumber) =>
            `${phoneNumber.replace(/[^0-9]/g, "")}@phone.local`,
          getTempName: (phoneNumber) => phoneNumber,
        },
      }),
    );
  }

  if (env.mfaEnabled) {
    plugins.push(
      twoFactor({
        // Shown in authenticator apps next to the account name.
        issuer: env.brand.appName,
        // MFA stays optional: a user only sees a challenge after they call
        // `POST /two-factor/enable` themselves.
        otpOptions: {
          digits: 6,
          period: 3, // minutes
          sendOTP: sendMfaOTP,
        },
        totpOptions: { period: 30, digits: 6 },
      }),
    );
  }

  return betterAuth({
    secret: env.secret,
    baseURL: env.baseURL,
    basePath: "/api/auth",
    // Origins allowed to make credentialed requests / pass the CSRF origin
    // check. Mirrors the CORS allow-list used by our own routes.
    trustedOrigins: allowedOrigins,
    database: databaseHandle.database as never,

    emailAndPassword: {
      enabled: env.emailPasswordEnabled,
      minPasswordLength: 8,
      maxPasswordLength: 128,
      // Password reset is always on for the email+password method; the message
      // itself is routed through `delivery.ts`.
      sendResetPassword: sendPasswordReset,
      resetPasswordTokenExpiresIn: 60 * 60, // 1 hour
      // Require an explicit sign-up — E2E tests create their own accounts.
      disableSignUp: false,
      requireEmailVerification: false,
    },

    ...(Object.keys(socialProviders).length > 0 ? { socialProviders } : {}),

    session: {
      expiresIn: 60 * 60 * 24 * 7, // 7 days
      updateAge: 60 * 60 * 24, // refresh daily
    },

    emailVerification: {
      sendVerificationEmail,
      // Email the link as soon as the account is created (and again on sign-in
      // while it is still unverified) so the mailbox owner can prove control.
      sendOnSignUp: true,
      sendOnSignIn: true,
      autoSignInAfterVerification: false,
      expiresIn: 60 * 60, // 1 hour
    },

    plugins,
  });
}

/** Singleton — the server and the CLI scripts share one instance. */
let cached: Awaited<ReturnType<typeof createAuth>> | undefined;

/** Returns the process-wide Better Auth instance. */
export async function getAuth() {
  if (!cached) cached = await createAuth();
  return cached;
}
