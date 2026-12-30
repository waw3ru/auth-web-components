/**
 * Public entry point for the white-labeled auth Web Components.
 *
 * Importing this module registers all four custom elements:
 *
 *   <auth-sign-in>          password / magic link / email OTP / phone OTP / Google
 *   <auth-otp-verify>       segmented OTP input (email, phone, MFA, backup code)
 *   <auth-forgot-password>  request a password reset link
 *   <auth-reset-password>   set a new password from a reset link
 *
 * Works from a plain `<script type="module">` or via the UMD build
 * (`window.AuthUI`), with no framework required.
 */
export { AuthSignIn } from "./components/auth-sign-in.js";
export { AuthOtpVerify, type OtpMode } from "./components/auth-otp-verify.js";
export { AuthForgotPassword } from "./components/auth-forgot-password.js";
export { AuthResetPassword } from "./components/auth-reset-password.js";
export { AuthBaseElement, type AuthSuccessDetail, type AuthErrorDetail } from "./base.js";
export { AuthApi, AuthApiError, type SessionResponse, type SignInEmailResponse } from "./api.js";
export {
  loadBranding,
  clearBrandingCache,
  type BrandingConfig,
} from "./branding.js";
export { icons, icon, type IconName, type IconNode } from "./icon.js";
export { designTokens, sharedStyles } from "./theme.js";

/** Custom element tags registered by this package. */
export const AUTH_ELEMENTS = [
  "auth-sign-in",
  "auth-otp-verify",
  "auth-forgot-password",
  "auth-reset-password",
] as const;
