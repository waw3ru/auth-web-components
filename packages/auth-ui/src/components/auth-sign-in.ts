/**
 * `<auth-sign-in>` — the primary white-labeled authentication widget.
 *
 * Presents the enabled methods as tabs (Email + Password, Magic Link,
 * Email OTP, Phone OTP) plus an optional "Continue with Google" button, and
 * transitions automatically into `<auth-otp-verify>` when the account has
 * MFA enabled or when a one-time code is required.
 *
 * Attributes:
 *   `base-url`             origin of the auth server (default: same origin)
 *   `logo-url` `app-name` `heading` `subtext`   explicit white-label overrides
 *   `account-mode`         `sign-in` (default) or `sign-up`
 *   `forgot-password-url`  where the forgot-password link points
 *   `callback-url`         OAuth / magic-link return path
 *
 * Events: `auth-success`, `auth-error`, `auth-navigate`.
 */
import { html, type TemplateResult } from "lit";
import { AuthBaseElement, type AuthSuccessDetail } from "../base.js";
import { sharedStyles } from "../theme.js";
import { icon, type IconName } from "../icon.js";
import type { AuthOtpVerify, OtpMode } from "./auth-otp-verify.js";
import "./auth-otp-verify.js";

type Tab = "password" | "magic" | "email-otp" | "phone-otp";

/** Copy for each tab. */
const TAB_LABELS: Record<Tab, string> = {
  password: "Password",
  magic: "Magic link",
  "email-otp": "Email OTP",
  "phone-otp": "Phone OTP",
};

/** Lucide icon per tab — shown alone when the label would not fit. */
const TAB_ICONS: Record<Tab, IconName> = {
  password: "lock",
  magic: "link",
  "email-otp": "mail",
  "phone-otp": "smartphone",
};

export class AuthSignIn extends AuthBaseElement {
  static styles = [sharedStyles];

  static properties = {
    ...AuthBaseElement.properties,
    accountMode: { attribute: "account-mode" },
    forgotPasswordUrl: { attribute: "forgot-password-url" },
    tab: { state: true },
    view: { state: true },
    otpMode: { state: true },
    otpIdentifier: { state: true },
    magicSent: { state: true },
    name: { state: true },
    email: { state: true },
    phone: { state: true },
    password: { state: true },
    confirm: { state: true },
    showPassword: { state: true },
  };

  /** `sign-in` shows email+password; `sign-up` adds name + confirmation. */
  accountMode: "sign-in" | "sign-up" = "sign-in";
  /** Target of the "Forgot password?" link. */
  forgotPasswordUrl = "/forgot-password";

  /** Active tab. */
  tab: Tab = "password";
  /** `form` = the tab's form, `otp` = embedded code input, `mfa` = challenge. */
  view: "form" | "otp" | "mfa" = "form";
  /** Mode handed to the embedded `<auth-otp-verify>`. */
  otpMode: OtpMode = "email-otp";
  /** Identifier (email/phone) the code belongs to. */
  otpIdentifier = "";
  /** `true` while the magic-link confirmation is shown. */
  magicSent = false;

  // Form fields (uncontrolled state, bound with `.value=`).
  name = "";
  email = "";
  phone = "";
  password = "";
  confirm = "";
  showPassword = false;

  /** The active tab list, filtered by the deployment's feature flags. */
  private get tabs(): Tab[] {
    const m = this.methods;
    const all: Tab[] = [
      ...(m.emailPassword ? (["password"] as Tab[]) : []),
      ...(m.magicLink ? (["magic"] as Tab[]) : []),
      ...(m.emailOtp ? (["email-otp"] as Tab[]) : []),
      ...(m.phoneOtp ? (["phone-otp"] as Tab[]) : []),
    ];
    return all;
  }

  override updated(changed: Map<string, unknown>): void {
    super.updated(changed);
    // Drop tabs that the deployment disabled after first render.
    if (changed.has("branding") && !this.tabs.includes(this.tab)) {
      this.tab = this.tabs[0] ?? "password";
      this.view = "form";
    }
  }

  /* ------------------------------------------------------------------ *
   * Actions
   * ------------------------------------------------------------------ */

  private selectTab(tab: Tab): void {
    this.tab = tab;
    this.view = "form";
    this.error = "";
    this.notice = "";
    this.magicSent = false;
    this.otpIdentifier = "";
  }

  private toggleAccountMode(): void {
    this.accountMode = this.accountMode === "sign-in" ? "sign-up" : "sign-in";
    this.error = "";
    this.notice = "";
    this.password = "";
    this.confirm = "";
  }

  /** Email + password sign-in (and sign-up). */
  private async submitPassword(): Promise<void> {
    if (this.accountMode === "sign-up") {
      if (this.password !== this.confirm) {
        this.error = "Passwords do not match.";
        this.emitError("sign-up", this.error, "PASSWORD_MISMATCH");
        return;
      }
      const result = await this.run("sign-up", () =>
        this.api.post("/api/auth/sign-up/email", {
          name: this.name || this.email.split("@")[0] || "User",
          email: this.email.trim(),
          password: this.password,
        }),
      );
      if (result === undefined) return;
      this.notice = "Account created. Check your inbox to verify your email.";
      this.emitSuccess("sign-up", result);
      return;
    }

    const result = await this.run<{ twoFactorRedirect?: boolean }>(
      "sign-in",
      () =>
        this.api.post("/api/auth/sign-in/email", {
          email: this.email.trim(),
          password: this.password,
        }),
    );
    if (result === undefined) return;

    // MFA is enabled for this account — hand off to the challenge view.
    if (result?.twoFactorRedirect) {
      this.view = "mfa";
      this.otpMode = "mfa-totp";
      this.otpIdentifier = this.email.trim();
      this.error = "";
      this.notice = "";
      this.requestUpdate();
      return;
    }
    this.emitSuccess("sign-in", result);
  }

  /** Requests a magic link and shows the confirmation state. */
  private async submitMagicLink(): Promise<void> {
    const result = await this.run("magic-link", () =>
      this.api.post("/api/auth/sign-in/magic-link", {
        email: this.email.trim(),
        callbackURL: this.callbackUrl ?? this.resolvedRedirectTo,
      }),
    );
    if (result === undefined) return;
    this.magicSent = true;
    this.notice = "Check your inbox — we sent you a sign-in link.";
    this.requestUpdate();
  }

  /** Requests an email OTP and switches to the code entry view. */
  private async sendEmailOtp(): Promise<void> {
    const email = this.email.trim();
    const result = await this.run("email-otp:send", () =>
      this.api.post("/api/auth/email-otp/send-verification-otp", {
        email,
        type: "sign-in",
      }),
    );
    if (result === undefined) return;
    this.otpMode = "email-otp";
    this.otpIdentifier = email;
    this.view = "otp";
    this.error = "";
    this.notice = "";
  }

  /** Requests a phone OTP and switches to the code entry view. */
  private async sendPhoneOtp(): Promise<void> {
    const phoneNumber = this.phone.trim();
    const result = await this.run("phone-otp:send", () =>
      this.api.post("/api/auth/phone-number/send-otp", { phoneNumber }),
    );
    if (result === undefined) return;
    this.otpMode = "phone-otp";
    this.otpIdentifier = phoneNumber;
    this.view = "otp";
    this.error = "";
    this.notice = "";
  }

  /** Sends an email OTP for the MFA challenge (alternative to the app). */
  private async sendMfaEmailOtp(): Promise<void> {
    const result = await this.run("mfa-otp:send", () =>
      this.api.post("/api/auth/two-factor/send-otp", {}),
    );
    if (result === undefined) return;
    this.otpMode = "mfa-otp";
    this.notice = "We emailed you a one-time code.";
    this.requestUpdate();
  }

  /** Starts the Google OAuth redirect. */
  private async signInWithGoogle(): Promise<void> {
    const result = await this.run<{ url?: string }>("google", () =>
      this.api.post("/api/auth/sign-in/social", {
        provider: "google",
        callbackURL: this.callbackUrl ?? this.resolvedRedirectTo,
      }),
    );
    if (result?.url && typeof window !== "undefined") {
      window.location.assign(result.url);
    }
  }

  /** Forwards a completed child flow (OTP / MFA) as this element's event. */
  private onChildSuccess = (event: Event): void => {
    const detail = (event as CustomEvent<AuthSuccessDetail>).detail;
    if (!detail) return;
    if (detail.flow.startsWith("mfa")) {
      this.emitSuccess("sign-in", detail.result);
      return;
    }
    this.emitSuccess(detail.flow, detail.result);
  };

  /** "Forgot password?" navigation (attribute first, event as a fallback). */
  private goForgotPassword(): void {
    const target = this.forgotPasswordUrl;
    this.dispatchEvent(
      new CustomEvent<{ target: string }>("auth-navigate", {
        detail: { target: "forgot-password" },
        bubbles: true,
        composed: true,
      }),
    );
    if (target && typeof window !== "undefined") {
      window.location.assign(target);
    }
  }

  /* ------------------------------------------------------------------ *
   * Rendering
   * ------------------------------------------------------------------ */

  override render(): TemplateResult {
    // MFA challenge takes over the whole card.
    if (this.view === "mfa") return this.renderMfaChallenge();

    const tabs = this.tabs;
    const google = this.methods.google;

    return html`
      <div class="card" data-testid="auth-sign-in">
        ${this.renderBrand()}

        ${google
          ? html`
              <button
                class="social"
                type="button"
                data-testid="google-button"
                ?disabled=${this.busy}
                @click=${() => void this.signInWithGoogle()}
              >
                <svg
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  aria-hidden="true"
                  focusable="false"
                >
                  <path
                    fill="currentColor"
                    d="M21.35 11.1h-9.18v2.92h5.27c-.23 1.4-1.66 4.12-5.27 4.12-3.17 0-5.76-2.62-5.76-5.86s2.59-5.86 5.76-5.86c1.8 0 3.01.77 3.7 1.43l2.52-2.43C16.79 3.9 14.68 3 12.17 3 7.03 3 2.86 7.17 2.86 12.31s4.17 9.31 9.31 9.31c5.38 0 8.94-3.78 8.94-9.11 0-.61-.07-1.08-.16-1.41Z"
                  />
                </svg>
                Continue with Google
              </button>
              <div class="divider">or</div>
            `
          : null}

        ${tabs.length > 1
          ? html`
              <div class="tabs" role="tablist" aria-label="Sign-in methods">
                ${tabs.map(
                  (tab) => html`
                    <button
                      role="tab"
                      type="button"
                      data-testid="tab-${tab}"
                      aria-label=${TAB_LABELS[tab]}
                      aria-selected=${this.tab === tab ? "true" : "false"}
                      @click=${() => this.selectTab(tab)}
                    >
                      <span class="tab-icon" aria-hidden="true">${icon(TAB_ICONS[tab], 16)}</span>
                      <span class="tab-label">${TAB_LABELS[tab]}</span>
                    </button>
                  `,
                )}
              </div>
            `
          : null}

        ${this.renderError()} ${this.renderNotice()}

        ${this.renderActiveTab()}
        ${this.renderFooter()}
      </div>
    `;
  }

  /** Renders whichever tab form is active (or its OTP follow-up). */
  private renderActiveTab(): TemplateResult {
    if (this.view === "otp") {
      return html`
        <auth-otp-verify
          data-testid="embedded-otp"
          embedded
          mode="${this.otpMode}"
          identifier="${this.otpIdentifier}"
          @auth-success=${this.onChildSuccess}
        ></auth-otp-verify>
        <div class="links">
          <button class="link" type="button" data-testid="otp-back" @click=${() => this.selectTab(this.tab)}>
            ${icon("arrowLeft", 16)}<span>Back</span>
          </button>
        </div>
      `;
    }

    switch (this.tab) {
      case "magic":
        return this.renderMagicTab();
      case "email-otp":
        return this.renderEmailOtpTab();
      case "phone-otp":
        return this.renderPhoneOtpTab();
      case "password":
      default:
        return this.renderPasswordTab();
    }
  }

  /** Email + password (sign-in or sign-up). */
  private renderPasswordTab(): TemplateResult {
    const signingUp = this.accountMode === "sign-up";
    return html`
      <form @submit=${(e: Event) => { e.preventDefault(); void this.submitPassword(); }}>
        ${signingUp
          ? html`
              <div class="field">
                <label for="si-name">Name</label>
                <div class="control">
                  <span class="lead-icon">${icon("user", 16)}</span>
                  <input
                    id="si-name"
                    class="has-lead"
                    data-testid="signup-name"
                    autocomplete="name"
                    placeholder="Ada Lovelace"
                    .value=${this.name}
                    @input=${(e: Event) => (this.name = (e.target as HTMLInputElement).value)}
                  />
                </div>
              </div>
            `
          : null}

        <div class="field">
          <label for="si-email">Email</label>
          <div class="control">
            <span class="lead-icon">${icon("mail", 16)}</span>
            <input
              id="si-email"
              class="has-lead"
              data-testid="email-input"
              type="email"
              autocomplete="email"
              placeholder="you@company.com"
              required
              .value=${this.email}
              @input=${(e: Event) => (this.email = (e.target as HTMLInputElement).value)}
            />
          </div>
        </div>

        <div class="field">
          <label for="si-password">Password</label>
          <div class="control">
            <span class="lead-icon">${icon("lock", 16)}</span>
            <input
              id="si-password"
              class="has-lead has-trail"
              data-testid="password-input"
              type=${this.showPassword ? "text" : "password"}
              autocomplete=${signingUp ? "new-password" : "current-password"}
              placeholder="••••••••"
              minlength="8"
              required
              .value=${this.password}
              @input=${(e: Event) => (this.password = (e.target as HTMLInputElement).value)}
            />
            <button
              class="trail-button"
              type="button"
              data-testid="toggle-password"
              aria-label=${this.showPassword ? "Hide password" : "Show password"}
              @click=${() => (this.showPassword = !this.showPassword)}
            >
              ${icon(this.showPassword ? "eyeOff" : "eye", 16)}
            </button>
          </div>
        </div>

        ${signingUp
          ? html`
              <div class="field">
                <label for="si-confirm">Confirm password</label>
                <div class="control">
                  <span class="lead-icon">${icon("lock", 16)}</span>
                  <input
                    id="si-confirm"
                    class="has-lead has-trail"
                    data-testid="confirm-input"
                    type=${this.showPassword ? "text" : "password"}
                    autocomplete="new-password"
                    placeholder="••••••••"
                    minlength="8"
                    required
                    .value=${this.confirm}
                    @input=${(e: Event) => (this.confirm = (e.target as HTMLInputElement).value)}
                  />
                  <button
                    class="trail-button"
                    type="button"
                    data-testid="toggle-confirm"
                    aria-label=${this.showPassword ? "Hide password" : "Show password"}
                    @click=${() => (this.showPassword = !this.showPassword)}
                  >
                    ${icon(this.showPassword ? "eyeOff" : "eye", 16)}
                  </button>
                </div>
              </div>
            `
          : null}

        <button class="primary" type="submit" data-testid="submit-password" ?disabled=${this.busy}>
          ${this.renderBusyLabel(signingUp ? "Create account" : "Sign in")}
        </button>
      </form>

      <div class="links">
        ${!signingUp
          ? html`
              <button class="link" type="button" data-testid="forgot-password" @click=${() => this.goForgotPassword()}>
                Forgot password?
              </button>
            `
          : html`<span></span>`}
        <button class="link" type="button" data-testid="toggle-account-mode" @click=${() => this.toggleAccountMode()}>
          ${signingUp ? "I already have an account" : "Create an account"}
        </button>
      </div>
    `;
  }

  /** Magic link request + confirmation. */
  private renderMagicTab(): TemplateResult {
    if (this.magicSent) {
      return html`
        <div class="banner success" role="status" data-testid="magic-confirmation">
          ${icon("check", 16)}
          <span>Link sent to <strong>${this.email}</strong>. Open it to sign in.</span>
        </div>
        <div class="links">
          <button class="link" type="button" data-testid="magic-back" @click=${() => this.selectTab("magic")}>
            Use a different email
          </button>
        </div>
      `;
    }
    return html`
      <form @submit=${(e: Event) => { e.preventDefault(); void this.submitMagicLink(); }}>
        <div class="field">
          <label for="ml-email">Email</label>
          <div class="control">
            <span class="lead-icon">${icon("link", 16)}</span>
            <input
              id="ml-email"
              class="has-lead"
              data-testid="magic-email-input"
              type="email"
              autocomplete="email"
              placeholder="you@company.com"
              required
              .value=${this.email}
              @input=${(e: Event) => (this.email = (e.target as HTMLInputElement).value)}
            />
          </div>
        </div>
        <button class="primary" type="submit" data-testid="submit-magic" ?disabled=${this.busy}>
          ${this.renderBusyLabel("Email me a link")}
        </button>
      </form>
      <div class="links">
        <span class="muted-hint">No password required.</span>
      </div>
    `;
  }

  /** Email OTP request form. */
  private renderEmailOtpTab(): TemplateResult {
    return html`
      <form @submit=${(e: Event) => { e.preventDefault(); void this.sendEmailOtp(); }}>
        <div class="field">
          <label for="eo-email">Email</label>
          <div class="control">
            <span class="lead-icon">${icon("mail", 16)}</span>
            <input
              id="eo-email"
              class="has-lead"
              data-testid="email-otp-input"
              type="email"
              autocomplete="email"
              placeholder="you@company.com"
              required
              .value=${this.email}
              @input=${(e: Event) => (this.email = (e.target as HTMLInputElement).value)}
            />
          </div>
        </div>
        <button class="primary" type="submit" data-testid="submit-email-otp" ?disabled=${this.busy}>
          ${this.renderBusyLabel("Email me a code")}
        </button>
      </form>
    `;
  }

  /** Phone OTP request form. */
  private renderPhoneOtpTab(): TemplateResult {
    return html`
      <form @submit=${(e: Event) => { e.preventDefault(); void this.sendPhoneOtp(); }}>
        <div class="field">
          <label for="pp-phone">Phone number</label>
          <div class="control">
            <span class="lead-icon">${icon("smartphone", 16)}</span>
            <input
              id="pp-phone"
              class="has-lead"
              data-testid="phone-input"
              type="tel"
              autocomplete="tel"
              placeholder="+15551234567"
              required
              .value=${this.phone}
              @input=${(e: Event) => (this.phone = (e.target as HTMLInputElement).value)}
            />
          </div>
        </div>
        <button class="primary" type="submit" data-testid="submit-phone-otp" ?disabled=${this.busy}>
          ${this.renderBusyLabel("Text me a code")}
        </button>
      </form>
    `;
  }

  /** MFA challenge — wraps `<auth-otp-verify>` in the sign-in card. */
  private renderMfaChallenge(): TemplateResult {
    return html`
      <div class="card" data-testid="mfa-challenge">
        ${this.renderBrand(
          "Two-factor authentication",
          "Your account is protected by an extra layer of security.",
        )}
        ${this.renderError()} ${this.renderNotice()}
        <auth-otp-verify
          data-testid="mfa-otp"
          embedded
          mode="${this.otpMode}"
          identifier="${this.otpIdentifier}"
          @auth-success=${this.onChildSuccess}
        ></auth-otp-verify>

        <div class="links">
          <button
            class="link"
            type="button"
            data-testid="mfa-use-email"
            ?disabled=${this.busy || this.otpMode === "mfa-otp"}
            @click=${() => void this.sendMfaEmailOtp()}
          >
            Email me a code instead
          </button>
          <button class="link" type="button" data-testid="mfa-cancel" @click=${() => this.selectTab("password")}>
            ${icon("arrowLeft", 16)}<span>Back to sign in</span>
          </button>
        </div>
        ${this.renderFooter()}
      </div>
    `;
  }
}

if (!customElements.get("auth-sign-in")) {
  customElements.define("auth-sign-in", AuthSignIn);
}

declare global {
  interface HTMLElementTagNameMap {
    "auth-sign-in": AuthSignIn;
  }
}
