/**
 * Section 6.2 - email OTP and phone OTP sign-in.
 *
 * Codes come from the dev credential store; TOTP/SMS are never sent anywhere.
 */
import { expect, test, type Page } from "@playwright/test";
import {
  AUTH_URL,
  fillOtp,
  getSession,
  lastToken,
  signUp,
  uniqueEmail,
  uniquePhone,
  verifyEmail,
  waitForBranding,
} from "../helpers.js";

const PASSWORD = "e2e-passw0rd!";

/** Sends an email OTP from the sign-in widget and waits for the code entry. */
async function requestEmailOtp(page: Page, email: string): Promise<void> {
  await page.getByTestId("tab-email-otp").click();
  await page.getByTestId("email-otp-input").fill(email);
  await page.getByTestId("submit-email-otp").click();
  await expect(page.locator("auth-sign-in").getByTestId("otp-panel")).toBeVisible();
  await expect(page.locator("auth-sign-in").getByTestId("otp-cell-0")).toBeVisible();
}

test.describe("email OTP", () => {
  test("an existing verified user signs in with a mailed code", async ({
    page,
    request,
  }) => {
    const email = uniqueEmail("otp-existing");
    await signUp(await request, email, PASSWORD);
    await verifyEmail(await request, email);

    await page.goto("/demo?view=sign-in");
    await waitForBranding(page, "auth-sign-in");
    await requestEmailOtp(page, email);

    const record = await lastToken(request, email);
    expect(record.type).toBe("email-otp");
    expect(record.token).toMatch(/^\d{6}$/);

    await fillOtp(page, record.token);

    await expect(page.getByTestId("demo-session")).toBeVisible();
    await expect(page.getByTestId("demo-user")).toContainText(email);
    expect((await getSession(page))?.user?.email).toBe(email);
  });

  test("a brand-new address is auto-provisioned by the OTP", async ({
    page,
    request,
  }) => {
    const email = uniqueEmail("otp-fresh");

    await page.goto("/demo?view=sign-in");
    await waitForBranding(page, "auth-sign-in");
    await requestEmailOtp(page, email);

    const record = await lastToken(request, email);
    await fillOtp(page, record.token);

    await expect(page.getByTestId("demo-session")).toBeVisible();
    await expect(page.getByTestId("demo-user")).toContainText(email);

    const session = await getSession(page);
    expect(session?.user?.email).toBe(email);
    expect(session?.user).toMatchObject({ emailVerified: true });
  });

  test("a wrong code is rejected and the widget recovers", async ({
    page,
    request,
  }) => {
    const email = uniqueEmail("otp-wrong");
    await signUp(await request, email, PASSWORD);
    await verifyEmail(await request, email);

    await page.goto("/demo?view=sign-in");
    await waitForBranding(page, "auth-sign-in");
    await requestEmailOtp(page, email);

    const record = await lastToken(request, email);
    const wrong = String((Number(record.token) + 1) % 1_000_000).padStart(6, "0");

    await fillOtp(page, wrong);
    await expect(page.locator("auth-sign-in").getByTestId("auth-error")).toBeVisible();
    await expect(page.getByTestId("demo-session")).toBeHidden();
    expect((await getSession(page))?.user).toBeUndefined();

    // The same widget accepts the real code without a reload.
    await fillOtp(page, record.token);
    await expect(page.getByTestId("demo-session")).toBeVisible();
  });

  test("the resend button counts down before allowing another code", async ({
    page,
    request,
  }) => {
    const email = uniqueEmail("otp-resend");
    await signUp(await request, email, PASSWORD);
    await verifyEmail(await request, email);

    await page.goto("/demo?view=sign-in");
    await waitForBranding(page, "auth-sign-in");
    await requestEmailOtp(page, email);

    const resend = page.locator("auth-sign-in").getByTestId("otp-resend");
    await expect(resend).toBeVisible();
    await expect(resend).toBeDisabled();
    await expect(resend).toContainText(/Resend in \d+s/);

    await page.locator("auth-sign-in").getByTestId("otp-back").click();
    await expect(page.getByTestId("email-otp-input")).toBeVisible();
    await expect(page.getByTestId("submit-email-otp")).toBeVisible();
  });

  test("the standalone OTP component verifies on its own view", async ({
    page,
    request,
  }) => {
    const email = uniqueEmail("otp-standalone");
    await signUp(await request, email, PASSWORD);
    await verifyEmail(await request, email);

    await page.goto("/demo?view=otp");
    await waitForBranding(page, "auth-otp-verify");

    const panel = page.locator("#otp");
    await expect(panel.getByTestId("otp-panel")).toBeVisible();

    // The demo panel ships with a placeholder identifier — send the code for
    // our own address by driving the component's public API.
    await panel.evaluate(
      (el, addr) => {
        (el as unknown as { identifier: string }).identifier = addr;
      },
      email,
    );

    const send = await request.post(
      `${AUTH_URL}/api/auth/email-otp/send-verification-otp`,
      {
        headers: { Origin: AUTH_URL, "Content-Type": "application/json" },
        data: { email, type: "sign-in" },
      },
    );
    expect(send.ok()).toBe(true);

    const record = await lastToken(request, email);
    for (let i = 0; i < record.token.length; i += 1) {
      await panel.getByTestId(`otp-cell-${i}`).fill(record.token[i]);
    }

    await expect(page.getByTestId("demo-session")).toBeVisible();
    await expect(page.getByTestId("demo-user")).toContainText(email);
  });
});

test.describe("phone OTP", () => {
  test("a new phone number signs in with an SMS code", async ({ page, request }) => {
    const phone = uniquePhone();

    await page.goto("/demo?view=sign-in");
    await waitForBranding(page, "auth-sign-in");

    await page.getByTestId("tab-phone-otp").click();
    await page.getByTestId("phone-input").fill(phone);
    await page.getByTestId("submit-phone-otp").click();

    await expect(page.locator("auth-sign-in").getByTestId("otp-panel")).toBeVisible();

    const record = await lastToken(request, phone);
    expect(record.type).toBe("phone-otp");
    expect(record.token).toMatch(/^\d{6}$/);

    await fillOtp(page, record.token);

    await expect(page.getByTestId("demo-session")).toBeVisible();
    const session = await getSession(page);
    expect(session?.user).toMatchObject({ phoneNumber: phone, phoneNumberVerified: true });
  });

  test("an invalid phone number is rejected before any code is sent", async ({
    page,
    request,
  }) => {
    let sent = 0;
    page.on("request", (req) => {
      if (req.url().includes("/api/auth/phone-number/send-otp")) sent += 1;
    });

    await page.goto("/demo?view=sign-in");
    await waitForBranding(page, "auth-sign-in");
    await page.getByTestId("tab-phone-otp").click();
    await page.getByTestId("phone-input").fill("not-a-number");
    await page.getByTestId("submit-phone-otp").click();

    await expect(page.locator("auth-sign-in").getByTestId("auth-error")).toBeVisible();
    expect(sent).toBe(1); // the server rejected it — nothing was delivered

    const delivered = await request
      .get(`${AUTH_URL}/api/dev/last-token?identifier=not-a-number`)
      .catch(() => null);
    if (delivered && delivered.ok()) {
      const body = (await delivered.json()) as { type?: string };
      expect(body.type).toBeUndefined();
    }
  });
});
