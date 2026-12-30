/**
 * `<auth-forgot-password>` — requests a password-reset link.
 *
 * Attributes: `base-url`, `logo-url`, `app-name`, `heading`, `subtext`,
 * `redirect-to` (where the emailed link returns the user; defaults to the
 * current page path), `forgot-password-url` (link back to sign-in).
 *
 * Emits `auth-success` once the request is accepted and `auth-error` on failure.
 */
import { html, type TemplateResult } from "lit";
import { AuthBaseElement } from "../base.js";
import { sharedStyles } from "../theme.js";
import { icon } from "../icon.js";

export class AuthForgotPassword extends AuthBaseElement {
  static styles = [sharedStyles];

  static properties = {
    ...AuthBaseElement.properties,
    forgotPasswordUrl: { attribute: "forgot-password-url" },
    requested: { state: true },
    email: { state: true },
  };

  /** Where the "Back to sign in" link points. */
  forgotPasswordUrl = "/forgot-password";
  /** `true` once the server accepted the request. */
  requested = false;
  /** Bound email field. */
  email = "";

  override updated(changed: Map<string, unknown>): void {
    super.updated(changed);
    if (changed.has("baseUrl")) this.requested = false;
  }

  /** POSTs the reset request to Better Auth. */
  private async submit(): Promise<void> {
    const email = this.email.trim();
    const result = await this.run("forgot-password", () =>
      this.api.post("/api/auth/request-password-reset", {
        email,
        redirectTo: this.resolvedRedirectTo,
      }),
    );
    if (result === undefined) return;
    this.requested = true;
    this.notice = `If an account exists for ${email}, a reset link is on its way.`;
    this.emitSuccess("forgot-password", result);
  }

  override render(): TemplateResult {
    return html`
      <div class="card" data-testid="auth-forgot-password">
        ${this.renderBrand(
          this.heading ?? "Reset your password",
          this.subtext ?? "Enter your email and we'll send you a reset link.",
        )}

        ${this.renderError()}
        ${this.requested
          ? html`
              <div class="banner success" role="status" data-testid="forgot-confirmation">
                ${icon("check", 16)}
                <span>${this.notice}</span>
              </div>
              <div class="links mt">
                <button
                  class="link"
                  type="button"
                  data-testid="forgot-resend"
                  @click=${() => {
                    this.requested = false;
                    this.notice = "";
                  }}
                >
                  Use a different email
                </button>
                <a data-testid="forgot-back" href="${this.forgotPasswordUrl}">Back to sign in</a>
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
                  <label for="fp-email">Email</label>
                  <div class="control">
                    <span class="lead-icon">${icon("mail", 16)}</span>
                    <input
                      id="fp-email"
                      class="has-lead"
                      data-testid="forgot-email-input"
                      type="email"
                      autocomplete="email"
                      placeholder="you@company.com"
                      required
                      .value=${this.email}
                      @input=${(e: Event) =>
                        (this.email = (e.target as HTMLInputElement).value)}
                    />
                  </div>
                </div>
                <button
                  class="primary"
                  type="submit"
                  data-testid="forgot-submit"
                  ?disabled=${this.busy}
                >
                  ${this.renderBusyLabel("Send reset link")}
                </button>
              </form>
              <div class="links">
                <a data-testid="forgot-back" href="${this.forgotPasswordUrl}">Back to sign in</a>
              </div>
            `}

        ${this.renderFooter()}
      </div>
    `;
  }
}

if (!customElements.get("auth-forgot-password")) {
  customElements.define("auth-forgot-password", AuthForgotPassword);
}

declare global {
  interface HTMLElementTagNameMap {
    "auth-forgot-password": AuthForgotPassword;
  }
}
