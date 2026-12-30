/**
 * White-label branding payload served by `GET /api/config/branding`.
 *
 * Contains **only** public, non-secret settings. The Web Components fetch this
 * on first render (unless they are given explicit `logo-url` / `app-name` /
 * `heading` / `subtext` attributes) so a single build can be dropped into any
 * tenant without recompiling.
 */
import { env } from "./env.js";

/** Which authentication methods the current deployment offers. */
export interface AuthMethodFlags {
  emailPassword: boolean;
  magicLink: boolean;
  emailOtp: boolean;
  phoneOtp: boolean;
  google: boolean;
  mfa: boolean;
}

/** Public branding + capability document returned to the browser. */
export interface BrandingConfig {
  appName: string;
  logoUrl: string;
  colors: {
    primary: string;
    bg: string;
    surface: string;
    text: string;
  };
  radius: string;
  heading: string;
  subtext: string;
  loginCopy: string;
  supportEmail: string;
  footerCopy: string;
  authMethods: AuthMethodFlags;
  /** Public origin of the auth server (handy for `base-url` defaults). */
  baseURL: string;
  /** Better Auth route prefix, e.g. `/api/auth`. */
  basePath: string;
}

/**
 * Builds the branding document.
 *
 * Google is reported as enabled only when the toggle is on **and** the OAuth
 * client credentials are present — the UI must never render a button that can
 * only fail.
 */
export function getBrandingConfig(): BrandingConfig {
  const googleConfigured =
    env.googleClientId !== "" && env.googleClientSecret !== "";

  return {
    appName: env.brand.appName,
    logoUrl: env.brand.logoUrl,
    colors: {
      primary: env.brand.primaryColor,
      bg: env.brand.bgColor,
      surface: env.brand.surfaceColor,
      text: env.brand.textColor,
    },
    radius: env.brand.radius,
    heading: env.brand.heading,
    subtext: env.brand.subtext,
    loginCopy: env.brand.loginCopy,
    supportEmail: env.brand.supportEmail,
    footerCopy: env.brand.footerCopy,
    authMethods: {
      emailPassword: env.emailPasswordEnabled,
      magicLink: env.magicLinkEnabled,
      emailOtp: env.emailOtpEnabled,
      phoneOtp: env.phoneOtpEnabled,
      google: env.googleEnabled && googleConfigured,
      mfa: env.mfaEnabled,
    },
    baseURL: env.baseURL,
    basePath: "/api/auth",
  };
}
