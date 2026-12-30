/**
 * Section 6.2 - multi-factor authentication.
 *
 * TOTP secrets and backup codes are produced by `POST /two-factor/enable`;
 * the code itself is generated locally with RFC 6238 (no authenticator app).
 */
import { expect, test, type Page } from "@playwright/test";
import {
  AUTH_URL,
  fillOtp,
  getSession,
  lastToken,
  secretFromTotpUri,
  signIn,
  signUp,
  totp,
  uniqueEmail,
  verifyEmail,
  waitForBranding,
} from "../helpers.js";

const PASSWORD = "e2e-passw0rd!";

interface Enabled {
  totpURI: string;
  backupCodes: string[];
}

/** Signs the API request context in and turns on TOTP for the account. */
async function enableTotp(
  request: import("@playwright/test").APIRequestContext,
  email: string,
): Promise<Enabled> {
  await signUp(request, email, PASSWORD);
  await verifyEmail(request, email);
  await signIn(request, email, PASSWORD);

  const enable = await request.post(`${AUTH_URL}/api/auth/two-factor/enable`, {
    headers: { Origin: AUTH_URL, "Content-Type": "application/json" },
    data: { method: "totp", password: PASSWORD },
  });
  expect(enable.ok(), `enable failed: ${enable.status()} ${await enable.text()}`).toBe(
    true,
  );
  const enabled = (await enable.json()) as Enabled;
  expect(enabled.totpURI).toContain("otpauth://totp/");
  expect(enabled.backupCodes.length).toBeGreaterThan(0);

  const confirm = await request.post(`${AUTH_URL}/api/auth/two-factor/verify-totp`, {
    headers: { Origin: AUTH_URL, "Content-Type": "application/json" },
    data: { code: totp(secretFromTotpUri(enabled.totpURI)) },
  });
  expect(confirm.ok(), `verify-totp failed: ${confirm.status()} ${await confirm.text()}`)
    .toBe(true);

  // Drop the API session so only the browser context matters from here on.
  await request.post(`${AUTH_URL}/api/auth/sign-out`, {
    headers: { Origin: AUTH_URL, "Content-Type": "application/json" },
    data: {},
  });
  return enabled;
}

/** Signs in through the widget and waits for the second-factor challenge. */
async function reachChallenge(page: Page, email: string): Promise<void> {
  await page.goto("/demo?view=sign-in");
  await waitForBranding(page, "auth-sign-in");
  await page.getByTestId("email-input").fill(email);
  await page.getByTestId("password-input").fill(PASSWORD);
  await page.getByTestId("submit-password").click();

  await expect(page.getByTestId("mfa-challenge")).toBeVisible();
  await expect(page.getByTestId("demo-session")).toBeHidden();
  expect((await getSession(page))?.user).toBeUndefined();
}

test.describe("multi-factor authentication", () => {
  test("enable TOTP, then sign in with the authenticator code", async ({
    page,
    request,
  }) => {
    const email = uniqueEmail("mfa-totp");
    const enabled = await enableTotp(await request, email);
    const secret = secretFromTotpUri(enabled.totpURI);

    await reachChallenge(page, email);
    await expect(
      page.locator("auth-sign-in").getByTestId("mfa-otp"),
    ).toBeVisible();

    // A wrong code must not open the session.
    const wrong = String((Number(totp(secret)) + 1) % 1_000_000).padStart(6, "0");
    await fillOtp(page, wrong);
    await expect(page.locator("auth-sign-in").getByTestId("auth-error")).toBeVisible();
    await expect(page.getByTestId("demo-session")).toBeHidden();
    expect((await getSession(page))?.user).toBeUndefined();

    // The correct code completes the sign-in without a page reload.
    await fillOtp(page, totp(secret));
    await expect(page.getByTestId("demo-session")).toBeVisible();
    await expect(page.getByTestId("demo-user")).toContainText(email);

    const session = await getSession(page);
    expect(session?.user?.email).toBe(email);
  });

  test("a backup code completes the challenge", async ({ page, request }) => {
    const email = uniqueEmail("mfa-backup");
    const enabled = await enableTotp(await request, email);
    const backup = enabled.backupCodes[0];
    expect(backup).toMatch(/^[A-Za-z0-9]+-[A-Za-z0-9]+$/);

    await reachChallenge(page, email);

    const scope = page.locator("auth-sign-in");
    await scope.getByTestId("otp-use-backup").click();
    await expect(scope.getByTestId("backup-input")).toBeVisible();

    await scope.getByTestId("backup-input").fill(backup);
    await scope.getByTestId("otp-submit").click();

    await expect(page.getByTestId("demo-session")).toBeVisible();
    await expect(page.getByTestId("demo-user")).toContainText(email);
  });

  test("an emailed one-time code is accepted as the second factor", async ({
    page,
    request,
  }) => {
    const email = uniqueEmail("mfa-email");
    await enableTotp(await request, email);

    await reachChallenge(page, email);

    const scope = page.locator("auth-sign-in");
    await scope.getByTestId("mfa-use-email").click();
    await expect(scope.getByTestId("auth-notice")).toContainText(/emailed/i);

    const record = await lastToken(await request, email);
    expect(record.type).toBe("mfa-otp");
    expect(record.token).toMatch(/^\d{6}$/);

    await fillOtp(page, record.token);

    await expect(page.getByTestId("demo-session")).toBeVisible();
    await expect(page.getByTestId("demo-user")).toContainText(email);
  });

  test("the challenge can be abandoned and the form restored", async ({
    page,
    request,
  }) => {
    const email = uniqueEmail("mfa-cancel");
    await enableTotp(await request, email);

    await reachChallenge(page, email);
    await page.locator("auth-sign-in").getByTestId("mfa-cancel").click();

    await expect(page.getByTestId("mfa-challenge")).toHaveCount(0);
    await expect(page.getByTestId("password-input")).toBeVisible();
    expect((await getSession(page))?.user).toBeUndefined();
  });

  test("an account without MFA never sees the challenge", async ({ page, request }) => {
    const email = uniqueEmail("mfa-off");
    await signUp(await request, email, PASSWORD);
    await verifyEmail(await request, email);

    await page.goto("/demo?view=sign-in");
    await waitForBranding(page, "auth-sign-in");
    await page.getByTestId("email-input").fill(email);
    await page.getByTestId("password-input").fill(PASSWORD);
    await page.getByTestId("submit-password").click();

    await expect(page.getByTestId("mfa-challenge")).toHaveCount(0);
    await expect(page.getByTestId("demo-session")).toBeVisible();
  });

  test("enabling TOTP without the account password is refused", async ({
    request,
  }) => {
    const email = uniqueEmail("mfa-nopass");
    await signUp(await request, email, PASSWORD);
    await verifyEmail(await request, email);
    await signIn(await request, email, PASSWORD);

    const res = await request.post(`${AUTH_URL}/api/auth/two-factor/enable`, {
      headers: { Origin: AUTH_URL, "Content-Type": "application/json" },
      data: { method: "totp" },
    });
    expect(res.status()).toBeGreaterThanOrEqual(400);
    const body = (await res.json()) as { code?: string };
    expect(body.code).toBe("VALIDATION_ERROR");
  });
});
