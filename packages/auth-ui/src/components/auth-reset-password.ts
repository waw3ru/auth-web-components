/**
 * `<auth-reset-password>` — sets a new password from an emailed reset link.
 *
 * The token is resolved in this order:
 *   1. the `token` attribute (explicit)
 *   2. the `token` query-string parameter (`?token=…`)
 *
 * Attributes: `base-url`, `logo-url`, `app-name`, `heading`, `subtext`,
 * `token`, `sign-in-url` (where to go after a successful reset).
 *
 * Emits `auth-success` on completion and `auth-error` on failure.
 */
import { html, type TemplateResult } from "lit";
import { AuthBaseElement } from "../base.js";
import { sharedStyles } from "../theme.js";
import { icon } from "../icon.js";

export class AuthResetPassword extends AuthBaseElement {
  static styles = [sharedStyles];

  static properties = {
    ...AuthBaseElement.properties,
    token: { attribute: "token" },
    signInUrl: { attribute: "sign-in-url" },
    newPassword: { state: true },
    confirm: { state: true },
    showPassword: { state: true },
    done: { state: true },
  };

  /** Reset token from the link (attribute or `?token=`). */
  token?: string;
  /** Destination of the "Continue to sign in" link. */
  signInUrl = "/";

  newPassword = "";
  confirm = "";
  showPassword = false;
  done = false;

  override connectedCallback(): void {
    super.connectedCallback();
    if (!this.token) this.token = this.tokenFromUrl();
  }

  /** Reads `?token=` from the current location (attribute wins if present). */
  private tokenFromUrl(): string | undefined {
    if (typeof window === "undefined") return undefined;
    const value = new URLSearchParams(window.location.search).get("token");
    return value ?? undefined;
  }

  /** The token in force: attribute first, then the query string. */
  private get resolvedToken(): string {
    return (this.token ?? this.tokenFromUrl() ?? "").trim();
  }

  /** Submits the new password to Better Auth. */
  private async submit(): Promise<void> {
    if (this.newPassword !== this.confirm) {
      this.error = "Passwords do not match.";
      this.emitError("reset-password", this.error, "PASSWORD_MISMATCH");
      return;
    }
    const token = this.resolvedToken;
    if (!token) {
      this.error = "This reset link is missing its token. Please request a new one.";
      this.emitError("reset-password", this.error, "MISSING_TOKEN");
      return;
    }
    const result = await this.run("reset-password", () =>
      this.api.post("/api/auth/reset-password", {
        newPassword: this.newPassword,
        token,
      }),
    );
    if (result === undefined) return;
    this.done = true;
    this.notice = "Your password has been updated.";
    this.emitSuccess("reset-password", result);
  }

  override render(): TemplateResult {
    if (this.done) {
      return html`
        <div class="card" data-testid="auth-reset-password">
          ${this.renderBrand("Password updated", "You can now sign in with your new password.")}
          <div class="banner success" role="status" data-testid="reset-success">
            ${icon("check", 16)}<span>${this.notice}</span>
          </div>
          <div class="mt">
            <a class="primary" data-testid="reset-continue" href="${this.signInUrl}"
              >Continue to sign in</a
            >
          </div>
          ${this.renderFooter()}
        </div>
      `;
    }

    const hasToken = this.resolvedToken.length > 0;

    return html`
      <div class="card" data-testid="auth-reset-password">
        ${this.renderBrand(
          this.heading ?? "Choose a new password",
          this.subtext ?? "Pick something you haven't used before.",
        )}

        ${this.renderError()} ${this.renderNotice()}

        ${!hasToken
          ? html`
              <div class="banner error" role="alert" data-testid="reset-missing-token">
                ${icon("alert", 16)}
                <span>
                  This page needs a reset token. Open the link from your email, or
                  request a new one.
                </span>
              </div>
              <div class="links mt">
                <a data-testid="reset-request-new" href="/forgot-password">Request a new link</a>
              </div>
            `
          : html`
              <form
                @submit=${(e: Event) => {
                  e.preventDefault();
                  void this.submit();
                }}
              >
                <div class="field">
                  <label for="rp-password">New password</label>
                  <div class="control">
                    <span class="lead-icon">${icon("lock", 16)}</span>
                    <input
                      id="rp-password"
                      class="has-lead has-trail"
                      data-testid="reset-password-input"
                      type=${this.showPassword ? "text" : "password"}
                      autocomplete="new-password"
                      placeholder="••••••••"
                      minlength="8"
                      required
                      .value=${this.newPassword}
                      @input=${(e: Event) =>
                        (this.newPassword = (e.target as HTMLInputElement).value)}
                    />
                    <button
                      class="trail-button"
                      type="button"
                      data-testid="reset-toggle-password"
                      aria-label=${this.showPassword ? "Hide password" : "Show password"}
                      @click=${() => (this.showPassword = !this.showPassword)}
                    >
                      ${icon(this.showPassword ? "eyeOff" : "eye", 16)}
                    </button>
                  </div>
                </div>

                <div class="field">
                  <label for="rp-confirm">Confirm new password</label>
                  <div class="control">
                    <span class="lead-icon">${icon("lock", 16)}</span>
                    <input
                      id="rp-confirm"
                      class="has-lead has-trail"
                      data-testid="reset-confirm-input"
                      type=${this.showPassword ? "text" : "password"}
                      autocomplete="new-password"
                      placeholder="••••••••"
                      minlength="8"
                      required
                      .value=${this.confirm}
                      @input=${(e: Event) =>
                        (this.confirm = (e.target as HTMLInputElement).value)}
                    />
                    <button
                      class="trail-button"
                      type="button"
                      data-testid="reset-toggle-confirm"
                      aria-label=${this.showPassword ? "Hide password" : "Show password"}
                      @click=${() => (this.showPassword = !this.showPassword)}
                    >
                      ${icon(this.showPassword ? "eyeOff" : "eye", 16)}
                    </button>
                  </div>
                </div>

                <button
                  class="primary"
                  type="submit"
                  data-testid="reset-submit"
                  ?disabled=${this.busy}
                >
                  ${this.renderBusyLabel("Update password")}
                </button>
              </form>
            `}

        ${this.renderFooter()}
      </div>
    `;
  }
}

if (!customElements.get("auth-reset-password")) {
  customElements.define("auth-reset-password", AuthResetPassword);
}

declare global {
  interface HTMLElementTagNameMap {
    "auth-reset-password": AuthResetPassword;
  }
}
