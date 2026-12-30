/**
 * `<auth-otp-verify>` — reusable 6-digit segmented OTP input.
 *
 * Modes:
 *   `email-otp`   sign in / verify with an email one-time code
 *   `phone-otp`   verify a phone number with an SMS one-time code
 *   `mfa-totp`    second factor using an authenticator app (TOTP)
 *   `mfa-otp`     second factor using an emailed one-time code
 *   `mfa-backup`  second factor using a static backup code
 *
 * Features: paste support, auto-advance, arrow-key navigation, automatic
 * submission once the code is complete, a resend countdown, and Lucide icons.
 * Emits `auth-success` on completion and `auth-error` on failure.
 */
import { css, html, type TemplateResult } from "lit";
import { AuthBaseElement } from "../base.js";
import { sharedStyles } from "../theme.js";
import { icon } from "../icon.js";

/** Layout specific to the segmented code input. */
const otpStyles = css`
  .otp-head {
    display: flex;
    gap: 0.75rem;
    align-items: flex-start;
    margin-bottom: 1rem;
  }

  .otp-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 2.25rem;
    height: 2.25rem;
    flex: none;
    border-radius: calc(var(--auth-radius) - 6px);
    background: color-mix(in srgb, var(--auth-primary) 18%, transparent);
    color: var(--auth-primary);
  }

  .otp-head h2 {
    margin: 0 0 0.2rem;
    font-size: 1.05rem;
    font-weight: 650;
  }

  .otp-head p {
    margin: 0;
    font-size: 0.86rem;
    line-height: 1.45;
    color: var(--auth-muted);
    word-break: break-word;
  }

  .otp-cells {
    display: flex;
    gap: 0.45rem;
    justify-content: space-between;
    margin-bottom: 1rem;
  }

  .otp-cells input {
    width: 100%;
    min-width: 0;
    aspect-ratio: 3 / 4;
    text-align: center;
    font-size: 1.35rem;
    font-weight: 700;
    letter-spacing: 0.04em;
    padding: 0.4rem 0;
    font-variant-numeric: tabular-nums;
  }

  .otp-actions {
    display: flex;
    flex-direction: column;
    gap: 0.6rem;
    align-items: stretch;
  }

  .otp-actions .link {
    align-self: center;
    font-size: 0.84rem;
  }
`;

/** Supported verification modes. */
export type OtpMode =
  | "email-otp"
  | "phone-otp"
  | "mfa-totp"
  | "mfa-otp"
  | "mfa-backup";

/** Copy + endpoints for each mode. */
const MODE_CONFIG: Record<
  OtpMode,
  {
    title: string;
    subtitle: (identifier: string) => string;
    icon: "mail" | "smartphone" | "shield" | "key";
    submitPath: string;
    submitBody: (identifier: string, code: string) => Record<string, unknown>;
    resendPath?: string;
    resendBody?: (identifier: string) => Record<string, unknown>;
    codeLength: number;
    canResend: boolean;
  }
> = {
  "email-otp": {
    title: "Enter the email code",
    subtitle: (id) => `We sent a 6-digit code to ${id || "your inbox"}.`,
    icon: "mail",
    submitPath: "/api/auth/sign-in/email-otp",
    submitBody: (email, otp) => ({ email, otp }),
    resendPath: "/api/auth/email-otp/send-verification-otp",
    resendBody: (email) => ({ email, type: "sign-in" }),
    codeLength: 6,
    canResend: true,
  },
  "phone-otp": {
    title: "Enter the SMS code",
    subtitle: (id) => `We sent a 6-digit code to ${id || "your phone"}.`,
    icon: "smartphone",
    submitPath: "/api/auth/phone-number/verify",
    submitBody: (phoneNumber, code) => ({ phoneNumber, code }),
    resendPath: "/api/auth/phone-number/send-otp",
    resendBody: (phoneNumber) => ({ phoneNumber }),
    codeLength: 6,
    canResend: true,
  },
  "mfa-totp": {
    title: "Two-factor authentication",
    subtitle: () => "Enter the 6-digit code from your authenticator app.",
    icon: "shield",
    submitPath: "/api/auth/two-factor/verify-totp",
    submitBody: (_id, code) => ({ code }),
    codeLength: 6,
    canResend: false,
  },
  "mfa-otp": {
    title: "Two-factor authentication",
    subtitle: (id) => `Enter the 6-digit code we emailed to ${id || "you"}.`,
    icon: "shield",
    submitPath: "/api/auth/two-factor/verify-otp",
    submitBody: (_id, code) => ({ code }),
    resendPath: "/api/auth/two-factor/send-otp",
    resendBody: () => ({}),
    codeLength: 6,
    canResend: true,
  },
  "mfa-backup": {
    title: "Use a backup code",
    subtitle: () => "Enter one of the recovery codes you saved when enabling 2FA.",
    icon: "key",
    submitPath: "/api/auth/two-factor/verify-backup-code",
    submitBody: (_id, code) => ({ code }),
    codeLength: 10,
    canResend: false,
  },
};

export class AuthOtpVerify extends AuthBaseElement {
  static styles = [sharedStyles, otpStyles];

  static properties = {
    ...AuthBaseElement.properties,
    mode: { attribute: "mode" },
    identifier: { attribute: "identifier" },
    embedded: { attribute: "embedded", type: Boolean },
    otpLength: { attribute: "otp-length", type: Number },
    resendAfter: { attribute: "resend-after", type: Number },
    digits: { state: true },
    backupCode: { state: true },
    countdown: { state: true },
    submitted: { state: true },
  };

  /** Which verification flow to run. */
  mode: OtpMode = "email-otp";
  /** Email address or phone number the code was sent to. */
  identifier = "";
  /**
   * When `true` the component drops its own card chrome and brand header so
   * it can be embedded inside another card (e.g. `<auth-sign-in>`).
   */
  embedded = false;
  /** Number of code cells (ignored by `mfa-backup`, which uses `codeLength`). */
  otpLength = 6;
  /** Seconds before "Resend" becomes clickable again. */
  resendAfter = 30;

  /** Per-cell values for the segmented input. */
  digits: string[] = [];
  /** Raw value of the single backup-code field. */
  backupCode = "";
  /** Seconds remaining on the resend countdown (`-1` = idle). */
  countdown = -1;
  /** `true` once the code was accepted. */
  submitted = false;

  private timer: ReturnType<typeof setInterval> | null = null;

  override connectedCallback(): void {
    super.connectedCallback();
    this.resetCells();
    this.startCountdown();
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this.stopCountdown();
  }

  override updated(changed: Map<string, unknown>): void {
    super.updated(changed);
    if (changed.has("mode")) {
      this.resetCells();
      this.error = "";
      this.notice = "";
      if (MODE_CONFIG[this.mode].canResend) this.startCountdown();
      else this.stopCountdown();
      if (changed.get("mode") !== undefined) this.focusFirstCell();
    }
    if (changed.has("identifier")) {
      // A fresh identifier invalidates the previous countdown.
      if (MODE_CONFIG[this.mode].canResend) this.startCountdown();
    }
  }

  /** Current mode configuration (falls back to email-otp for unknown values). */
  private get config() {
    return MODE_CONFIG[this.mode] ?? MODE_CONFIG["email-otp"];
  }

  /** Number of cells to render. */
  private get cellCount(): number {
    return this.config.codeLength;
  }

  private resetCells(): void {
    this.digits = Array.from({ length: this.cellCount }, () => "");
    this.backupCode = "";
    this.submitted = false;
  }

  /* ------------------------------------------------------------------ *
   * Countdown
   * ------------------------------------------------------------------ */

  private startCountdown(): void {
    this.stopCountdown();
    if (!this.config.canResend) return;
    this.countdown = this.resendAfter;
    this.timer = setInterval(() => {
      if (this.countdown <= 0) {
        this.stopCountdown();
        return;
      }
      this.countdown -= 1;
    }, 1000);
  }

  private stopCountdown(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.countdown = -1;
  }

  /* ------------------------------------------------------------------ *
   * Cell interaction
   * ------------------------------------------------------------------ */

  /** All rendered cells, in visual order. */
  private cells(): HTMLInputElement[] {
    return Array.from(
      this.renderRoot.querySelectorAll<HTMLInputElement>("input[data-seg]"),
    );
  }

  private focusFirstCell(): void {
    queueMicrotask(() => this.cells()[0]?.focus());
  }

  /**
   * The value that will be submitted: the concatenated cells for segmented
   * modes, or the raw backup-code string for `mfa-backup`.
   */
  private get code(): string {
    return this.mode === "mfa-backup" ? this.backupCode.trim() : this.digits.join("");
  }

  /** Minimum length accepted by `submit()` for the current mode. */
  private get minCodeLength(): number {
    return this.mode === "mfa-backup" ? 8 : this.cellCount;
  }

  private onCellInput(event: Event, index: number): void {
    const input = event.target as HTMLInputElement;
    // Keep only the last typed digit — supports paste into a single cell too.
    const value = input.value.replace(/\D/g, "").slice(-1);
    this.digits = this.digits.map((d, i) => (i === index ? value : d));
    input.value = value;

    if (value && index < this.cellCount - 1) {
      this.cells()[index + 1]?.focus();
    }
    if (this.code.length === this.cellCount && this.code !== "") {
      void this.submit();
    }
  }

  private onCellKeydown(event: KeyboardEvent, index: number): void {
    const cells = this.cells();
    if (event.key === "Backspace") {
      event.preventDefault();
      if (this.digits[index]) {
        this.digits = this.digits.map((d, i) => (i === index ? "" : d));
        cells[index].value = "";
      } else if (index > 0) {
        const prev = index - 1;
        this.digits = this.digits.map((d, i) => (i === prev ? "" : d));
        cells[prev].value = "";
        cells[prev].focus();
      }
      return;
    }
    if (event.key === "ArrowLeft" && index > 0) {
      event.preventDefault();
      cells[index - 1]?.focus();
      return;
    }
    if (event.key === "ArrowRight" && index < this.cellCount - 1) {
      event.preventDefault();
      cells[index + 1]?.focus();
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      void this.submit();
    }
  }

  /** Distributes pasted text across the cells (accepts `123 456`, `123456`, …). */
  private onPaste(event: ClipboardEvent): void {
    const text = (event.clipboardData?.getData("text") ?? "").replace(/\D/g, "");
    if (!text) return;
    event.preventDefault();
    const cells = this.cells();
    const next = Array.from({ length: this.cellCount }, (_, i) => text[i] ?? "");
    this.digits = next;
    cells.forEach((cell, i) => {
      cell.value = next[i] ?? "";
    });
    const focusIndex = Math.min(text.length, this.cellCount - 1);
    cells[focusIndex]?.focus();
    if (this.code.length === this.cellCount) void this.submit();
  }

  /* ------------------------------------------------------------------ *
   * Actions
   * ------------------------------------------------------------------ */

  /** Submits the code to the endpoint configured for the current mode. */
  async submit(): Promise<void> {
    const code = this.code;
    if (code.length < this.minCodeLength) {
      this.error =
        this.mode === "mfa-backup"
          ? "Please enter a complete backup code."
          : `Please enter all ${this.cellCount} digits.`;
      this.emitError(this.mode, this.error, "INCOMPLETE_CODE");
      return;
    }
    const config = this.config;
    const result = await this.run(this.mode, () =>
      this.api.post(config.submitPath, config.submitBody(this.identifier, code)),
    );
    if (result === undefined) return;
    this.submitted = true;
    this.error = "";
    this.notice = "Verified.";
    this.emitSuccess(this.mode, result);
  }

  /** Re-sends the code and restarts the countdown. */
  async resend(): Promise<void> {
    const config = this.config;
    if (!config.resendPath) return;
    const result = await this.run(`${this.mode}:resend`, () =>
      this.api.post(
        config.resendPath as string,
        config.resendBody ? config.resendBody(this.identifier) : {},
      ),
    );
    if (result === undefined) return;
    this.error = "";
    this.notice = "A new code is on its way.";
    this.startCountdown();
  }

  /* ------------------------------------------------------------------ *
   * Rendering
   * ------------------------------------------------------------------ */

  override render(): TemplateResult {
    const config = this.config;
    const isMfa = this.mode.startsWith("mfa");
    const showHeader = !isMfa && !this.embedded;

    return html`
      <div
        class="${this.embedded ? "otp-panel" : "card"}"
        data-mode="${this.mode}"
        data-testid="otp-panel"
      >
        ${showHeader ? this.renderBrand() : null}

        <div class="otp-head">
          <span class="otp-icon" aria-hidden="true">${icon(config.icon, 20)}</span>
          <div>
            <h2>${config.title}</h2>
            <p>${config.subtitle(this.identifier)}</p>
          </div>
        </div>

        ${this.renderError()} ${this.renderNotice()}

        ${this.mode === "mfa-backup"
          ? this.renderBackupInput()
          : this.renderCells()}

        <div class="otp-actions">
          <button
            class="primary"
            type="button"
            data-testid="otp-submit"
            ?disabled=${this.busy || this.code.length < this.minCodeLength}
            @click=${() => void this.submit()}
          >
            ${this.renderBusyLabel(isMfa ? "Verify" : "Continue")}
          </button>

          ${config.canResend
            ? html`
                <button
                  class="secondary"
                  type="button"
                  data-testid="otp-resend"
                  ?disabled=${this.busy || this.countdown > 0}
                  @click=${() => void this.resend()}
                >
                  ${this.countdown > 0
                    ? `Resend in ${this.countdown}s`
                    : "Resend code"}
                </button>
              `
            : null}

          ${this.mode === "mfa-totp"
            ? html`
                <button
                  class="link"
                  type="button"
                  data-testid="otp-use-backup"
                  @click=${() => {
                    this.mode = "mfa-backup";
                  }}
                >
                  Use a backup code
                </button>
              `
            : null}

          ${this.mode === "mfa-backup"
            ? html`
                <button
                  class="link"
                  type="button"
                  data-testid="otp-use-totp"
                  @click=${() => {
                    this.mode = "mfa-totp";
                  }}
                >
                  Use authenticator app
                </button>
              `
            : null}
        </div>
      </div>
    `;
  }

  /** Segmented numeric cells. */
  private renderCells(): TemplateResult {
    return html`
      <div
        class="otp-cells"
        role="group"
        aria-label="One-time code"
        @paste=${this.onPaste}
      >
        ${this.digits.map(
          (value, index) => html`
            <input
              data-seg
              data-testid="otp-cell-${index}"
              inputmode="numeric"
              autocomplete="${index === 0 ? "one-time-code" : "off"}"
              maxlength="1"
              aria-label="Digit ${index + 1} of ${this.cellCount}"
              .value=${value}
              ?disabled=${this.busy || this.submitted}
              @input=${(e: Event) => this.onCellInput(e, index)}
              @keydown=${(e: KeyboardEvent) => this.onCellKeydown(e, index)}
            />
          `,
        )}
      </div>
    `;
  }

  /** Single-line input for backup codes (alphanumeric with dashes). */
  private renderBackupInput(): TemplateResult {
    return html`
      <div class="field">
        <label for="backup-code">Backup code</label>
        <div class="control">
          <span class="lead-icon">${icon("key", 16)}</span>
          <input
            id="backup-code"
            class="has-lead"
            data-testid="backup-input"
            placeholder="xxxx-xxxx-xx"
            autocomplete="off"
            ?disabled=${this.busy || this.submitted}
            .value=${this.backupCode}
            @input=${(e: Event) => {
              this.backupCode = (e.target as HTMLInputElement).value;
              this.requestUpdate();
            }}
            @keydown=${(e: KeyboardEvent) => {
              if (e.key === "Enter") void this.submit();
            }}
          />
        </div>
      </div>
    `;
  }
}

if (!customElements.get("auth-otp-verify")) {
  customElements.define("auth-otp-verify", AuthOtpVerify);
}

declare global {
  interface HTMLElementTagNameMap {
    "auth-otp-verify": AuthOtpVerify;
  }
}
