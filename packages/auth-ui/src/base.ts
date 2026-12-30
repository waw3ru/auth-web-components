/**
 * Base class shared by the four auth Web Components.
 *
 * Responsibilities:
 *  • declarative white-label attributes (`base-url`, `logo-url`, `app-name`,
 *    `heading`, `subtext`, `redirect-to`, `callback-url`)
 *  • lazy fetch of `GET /api/config/branding` (cached, failure-tolerant)
 *  • copying branding onto the host as CSS custom properties
 *  • common UI chrome (logo / heading / subtext / footer) and status banners
 *  • a tiny event contract: `auth-success` and `auth-error`
 */
import { LitElement, type TemplateResult, html } from "lit";
import { applyDefaultTokens, sharedStyles } from "./theme.js";
import { loadBranding, type BrandingConfig } from "./branding.js";
import { AuthApi } from "./api.js";
import { icon, spinner, type IconName } from "./icon.js";

/** Detail carried by the `auth-success` event. */
export interface AuthSuccessDetail {
  /** Which flow finished (e.g. `sign-in`, `email-otp`, `mfa-totp`). */
  flow: string;
  /** Whatever the flow produced (session/user payload when available). */
  result?: unknown;
}

/** Detail carried by the `auth-error` event. */
export interface AuthErrorDetail {
  flow: string;
  message: string;
  code?: string;
}

export abstract class AuthBaseElement extends LitElement {
  static styles = [sharedStyles];

  static properties = {
    baseUrl: { attribute: "base-url", reflect: false },
    logoUrl: { attribute: "logo-url" },
    appName: { attribute: "app-name" },
    heading: { attribute: "heading" },
    subtext: { attribute: "subtext" },
    redirectTo: { attribute: "redirect-to" },
    callbackUrl: { attribute: "callback-url" },
    // Material 3 colour scheme: "light" | "dark" | "system" (default: system,
    // which follows `prefers-color-scheme`). Host pages toggle this attribute.
    theme: { attribute: "theme", reflect: true },
    branding: { state: true },
    busy: { state: true },
    error: { state: true },
    notice: { state: true },
    ready: { state: true },
  };

  /** Origin of the auth server. `""` = same origin as the page. */
  baseUrl = "";
  /** Explicit logo override (wins over branding). */
  logoUrl?: string;
  /** Explicit app name override (wins over branding). */
  appName?: string;
  /** Explicit heading override (wins over branding). */
  heading?: string;
  /** Explicit subtext override (wins over branding). */
  subtext?: string;
  /** Where "back to sign in" style links point. Defaults to the page path. */
  redirectTo?: string;
  /** OAuth / magic-link callback target (path on the app origin). */
  callbackUrl?: string;
  /** Colour scheme override; unset/"system" follows the OS preference. */
  theme?: "light" | "dark" | "system";

  /** Fetched white-label settings, or `null` when unavailable. */
  branding: BrandingConfig | null = null;

  /** `true` while an API call is in flight. */
  busy = false;
  /** Current error message, if any. */
  error = "";
  /** Current non-error message (confirmations, hints), if any. */
  notice = "";
  /** `true` once branding resolution has settled. */
  ready = false;

  /** Lazily resolved API client (recreated if `base-url` changes). */
  private apiCache: AuthApi | null = null;
  private apiCacheKey: string | null = null;

  /* ------------------------------------------------------------------ *
   * Lifecycle
   * ------------------------------------------------------------------ */

  override connectedCallback(): void {
    super.connectedCallback();
    applyDefaultTokens(this);
    void this.refreshBranding();
  }

  override updated(changed: Map<string, unknown>): void {
    if (changed.has("baseUrl")) void this.refreshBranding();
  }

  /** Fetches branding and applies it. Safe to call repeatedly. */
  async refreshBranding(): Promise<void> {
    this.branding = await loadBranding(this.baseUrl);
    this.applyBranding();
    this.ready = true;
    this.requestUpdate();
  }

  /**
   * Writes branding values onto the host element.
   *
   * Explicit attributes always win, so a page can override a single value
   * without losing the rest of the tenant's theme.
   */
  protected applyBranding(): void {
    const b = this.branding;
    if (!b) return;
    const host = this.style;
    host.setProperty("--auth-primary", b.colors.primary);
    host.setProperty("--auth-bg", b.colors.bg);
    host.setProperty("--auth-surface", b.colors.surface);
    host.setProperty("--auth-text", b.colors.text);
    host.setProperty("--auth-radius", b.radius);
    if (this.logoUrl === undefined && b.logoUrl) host.setProperty("--auth-logo", b.logoUrl);
  }

  /* ------------------------------------------------------------------ *
   * Resolved values (attribute → branding → default)
   * ------------------------------------------------------------------ */

  /** Effective API client for the configured `base-url`. */
  protected get api(): AuthApi {
    if (!this.apiCache || this.apiCacheKey !== this.baseUrl) {
      this.apiCache = new AuthApi(this.baseUrl);
      this.apiCacheKey = this.baseUrl;
    }
    return this.apiCache;
  }

  /** Effective logo URL. */
  protected get resolvedLogoUrl(): string {
    if (this.logoUrl) return this.logoUrl;
    if (this.branding?.logoUrl) return this.branding.logoUrl;
    return "";
  }

  /** Effective app name. */
  protected get resolvedAppName(): string {
    return this.appName ?? this.branding?.appName ?? "Sign in";
  }

  /** Effective headline. */
  protected get resolvedHeading(): string {
    return this.heading ?? this.branding?.heading ?? "";
  }

  /** Effective helper text. */
  protected get resolvedSubtext(): string {
    return this.subtext ?? this.branding?.subtext ?? "";
  }

  /** Feature flags from branding; everything defaults to "show it". */
  protected get methods(): BrandingConfig["authMethods"] {
    return (
      this.branding?.authMethods ?? {
        emailPassword: true,
        magicLink: true,
        emailOtp: true,
        phoneOtp: true,
        google: false,
        mfa: true,
      }
    );
  }

  /** Where "back to sign in" should navigate. */
  protected get resolvedRedirectTo(): string {
    if (this.redirectTo) return this.redirectTo;
    // Default to the current page so a reset link returns the user to the
    // screen they started from (with `?token=` appended by the server).
    if (typeof window !== "undefined") return window.location.pathname || "/";
    return "/";
  }

  /* ------------------------------------------------------------------ *
   * Events & state helpers
   * ------------------------------------------------------------------ */

  /** Dispatches a bubbling, composed `auth-success` event. */
  protected emitSuccess(flow: string, result?: unknown): void {
    this.dispatchEvent(
      new CustomEvent<AuthSuccessDetail>("auth-success", {
        detail: { flow, result },
        bubbles: true,
        composed: true,
      }),
    );
  }

  /** Dispatches a bubbling, composed `auth-error` event. */
  protected emitError(flow: string, message: string, code?: string): void {
    this.dispatchEvent(
      new CustomEvent<AuthErrorDetail>("auth-error", {
        detail: { flow, message, code },
        bubbles: true,
        composed: true,
      }),
    );
  }

  /**
   * Runs an async action with shared busy/error bookkeeping.
   * Returns `true` when the action completed without throwing.
   */
  protected async run<T>(flow: string, action: () => Promise<T>): Promise<T | undefined> {
    this.busy = true;
    this.error = "";
    this.notice = "";
    try {
      const result = await action();
      return result;
    } catch (err) {
      const message = err instanceof Error ? err.message : "Something went wrong";
      this.error = message;
      this.emitError(flow, message);
      return undefined;
    } finally {
      this.busy = false;
    }
  }

  /* ------------------------------------------------------------------ *
   * Shared markup
   * ------------------------------------------------------------------ */

  /** Brand header: logo (with graceful fallback) + heading + subtext. */
  protected renderBrand(headingOverride?: string, subtextOverride?: string): TemplateResult {
    const logo = this.resolvedLogoUrl;
    const initials = this.resolvedAppName
      .split(/\s+/)
      .map((w) => w[0])
      .join("")
      .slice(0, 2)
      .toUpperCase();
    const heading = headingOverride ?? this.resolvedHeading;
    const subtext = subtextOverride ?? this.resolvedSubtext;
    return html`
      <div class="brand">
        ${logo
          ? html`<img src="${logo}" alt="${this.resolvedAppName} logo" @error=${this.onLogoError} />`
          : html`<span class="fallback-logo" aria-hidden="true">${initials}</span>`}
        ${heading ? html`<h1>${heading}</h1>` : null}
        ${subtext ? html`<p>${subtext}</p>` : null}
      </div>
    `;
  }

  /** Swaps a broken logo image for the initials badge. */
  private onLogoError = (event: Event): void => {
    const img = event.target as HTMLImageElement;
    img.style.display = "none";
    const badge = document.createElement("span");
    badge.className = "fallback-logo";
    badge.style.display = "inline-flex";
    badge.setAttribute("aria-hidden", "true");
    badge.textContent = this.resolvedAppName
      .split(/\s+/)
      .map((w) => w[0])
      .join("")
      .slice(0, 2)
      .toUpperCase();
    img.parentElement?.appendChild(badge);
  };

  /** Error banner (hidden when there is no error). */
  protected renderError(): TemplateResult | null {
    if (!this.error) return null;
    return html`
      <div class="banner error" role="alert" data-testid="auth-error">
        ${icon("alert", 16)}<span>${this.error}</span>
      </div>
    `;
  }

  /** Success/info banner (hidden when empty). */
  protected renderNotice(kind: "success" | "info" = "success"): TemplateResult | null {
    if (!this.notice) return null;
    const iconName: IconName = kind === "success" ? "check" : "alert";
    return html`
      <div class="banner ${kind}" role="status" data-testid="auth-notice">
        ${icon(iconName, 16)}<span>${this.notice}</span>
      </div>
    `;
  }

  /** Footer copy from branding, when present. */
  protected renderFooter(): TemplateResult | null {
    const copy = this.branding?.footerCopy;
    if (!copy) return null;
    return html`<div class="footer">${copy}</div>`;
  }

  /** Spinner + label for in-flight buttons. */
  protected renderBusyLabel(label: string): TemplateResult {
    return this.busy ? html`${spinner()}<span>${label}</span>` : html`${label}`;
  }
}
