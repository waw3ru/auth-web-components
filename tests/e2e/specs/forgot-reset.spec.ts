/**
 * Section 6.2 - forgot-password and reset-password end to end.
 *
 * The reset link is delivered through the dev credential store (there is no
 * real mailbox in CI), then followed exactly as a user's mail client would.
 */
import { expect, test } from "@playwright/test";
import {
  AUTH_URL,
  lastToken,
  getSession,
  signUp,
  uniqueEmail,
  waitForBranding,
} from "../helpers.js";

const OLD_PASSWORD = "old-passw0rd-1";
const NEW_PASSWORD = "brand-new-pass-9";

test.describe("forgot / reset password", () => {
  test("request a link, follow it, set a new password, sign in", async ({
    page,
    request,
  }) => {
    const email = uniqueEmail("reset");
    await signUp(await request, email, OLD_PASSWORD);

    // ---- request the link ----------------------------------------------
    await page.goto("/demo?view=forgot");
    await waitForBranding(page, "auth-forgot-password");

    await page.getByTestId("forgot-email-input").fill(email);
    await page.getByTestId("forgot-submit").click();

    // Always the same message for existing and unknown addresses.
    await expect(page.getByTestId("forgot-confirmation")).toBeVisible();
    await expect(page.getByTestId("forgot-confirmation")).toContainText(email);
    await expect(page.getByTestId("forgot-back")).toBeVisible();

    // ---- open the emailed link -----------------------------------------
    const record = await lastToken(request, email);
    expect(record.type).toBe("password-reset");
    expect(record.url).toContain("/api/auth/reset-password/");

    const redirect = await request.get(record.url as string, { maxRedirects: 0 });
    expect(redirect.status()).toBe(302);
    const location = redirect.headers()["location"];
    expect(location).toContain("token=");
    expect(location).toContain("view=reset");

    await page.goto(location as string);
    await waitForBranding(page, "auth-reset-password");
    await expect(page.getByTestId("auth-reset-password")).toBeVisible();
    await expect(page.getByTestId("reset-missing-token")).toHaveCount(0);

    // ---- set the new password ------------------------------------------
    await page.getByTestId("reset-password-input").fill(NEW_PASSWORD);
    await page.getByTestId("reset-confirm-input").fill(NEW_PASSWORD);
    await page.getByTestId("reset-submit").click();

    await expect(page.getByTestId("reset-success")).toBeVisible();
    await expect(page.getByTestId("reset-continue")).toBeVisible();

    // ---- the old password no longer works, the new one does -------------
    const oldTry = await request.post(`${AUTH_URL}/api/auth/sign-in/email`, {
      headers: { Origin: AUTH_URL, "Content-Type": "application/json" },
      data: { email, password: OLD_PASSWORD },
    });
    expect(oldTry.status()).toBeGreaterThanOrEqual(400);

    const newTry = await request.post(`${AUTH_URL}/api/auth/sign-in/email`, {
      headers: { Origin: AUTH_URL, "Content-Type": "application/json" },
      data: { email, password: NEW_PASSWORD },
    });
    expect(newTry.ok()).toBe(true);
    const body = (await newTry.json()) as { user?: { email?: string } };
    expect(body.user?.email).toBe(email);
  });

  test("a reset page without a token explains what to do", async ({ page }) => {
    await page.goto("/demo?view=reset");
    await waitForBranding(page, "auth-reset-password");

    await expect(page.getByTestId("reset-missing-token")).toBeVisible();
    await expect(page.getByTestId("reset-submit")).toHaveCount(0);
    await expect(page.getByTestId("reset-request-new")).toBeVisible();
  });

  test("a used token cannot be replayed", async ({ page, request }) => {
    const email = uniqueEmail("reset-replay");
    await signUp(await request, email, OLD_PASSWORD);

    const req = await request.post(`${AUTH_URL}/api/auth/request-password-reset`, {
      headers: { Origin: AUTH_URL, "Content-Type": "application/json" },
      data: { email, redirectTo: "/demo?view=reset" },
    });
    expect(req.ok()).toBe(true);

    const record = await lastToken(request, email);
    const token = record.url?.split("/reset-password/")[1]?.split("?")[0] as string;
    expect(token).toBeTruthy();

    const first = await request.post(`${AUTH_URL}/api/auth/reset-password`, {
      headers: { Origin: AUTH_URL, "Content-Type": "application/json" },
      data: { newPassword: NEW_PASSWORD, token },
    });
    expect(first.ok()).toBe(true);

    const replay = await request.post(`${AUTH_URL}/api/auth/reset-password`, {
      headers: { Origin: AUTH_URL, "Content-Type": "application/json" },
      data: { newPassword: "another-passw0rd-2", token },
    });
    expect(replay.status()).toBeGreaterThanOrEqual(400);

    // The first password still works, proving the replay changed nothing.
    const check = await request.post(`${AUTH_URL}/api/auth/sign-in/email`, {
      headers: { Origin: AUTH_URL, "Content-Type": "application/json" },
      data: { email, password: NEW_PASSWORD },
    });
    expect(check.ok()).toBe(true);
  });

  test("unknown addresses get the same confirmation (no user enumeration)", async ({
    page,
    request,
  }) => {
    const known = uniqueEmail("enum-yes");
    const unknown = uniqueEmail("enum-no");
    await signUp(await request, known, OLD_PASSWORD);

    await page.goto("/demo?view=forgot");
    await waitForBranding(page, "auth-forgot-password");

    await page.getByTestId("forgot-email-input").fill(known);
    await page.getByTestId("forgot-submit").click();
    await expect(page.getByTestId("forgot-confirmation")).toBeVisible();
    const knownText = (await page.getByTestId("forgot-confirmation").innerText()).replace(
      known,
      "",
    );

    await page.getByTestId("forgot-resend").click();
    await page.getByTestId("forgot-email-input").fill(unknown);
    await page.getByTestId("forgot-submit").click();
    await expect(page.getByTestId("forgot-confirmation")).toBeVisible();
    const unknownText = (await page.getByTestId("forgot-confirmation").innerText()).replace(
      unknown,
      "",
    );

    expect(unknownText.trim()).toBe(knownText.trim());

    // No credential may exist for an address that has no account.
    const leaked = await request
      .get(`${AUTH_URL}/api/dev/last-token?identifier=${unknown}`)
      .catch(() => null);
    if (leaked && leaked.ok()) {
      const body = (await leaked.json()) as { type?: string };
      expect(body.type).toBeUndefined();
    }
  });

  test("sign-in widget routes to the forgot-password view", async ({ page }) => {
    await page.goto("/demo?view=sign-in");
    await waitForBranding(page, "auth-sign-in");

    await page.getByTestId("forgot-password").click();
    await page.waitForURL(/view=forgot/);
    await waitForBranding(page, "auth-forgot-password");
    await expect(page.getByTestId("auth-forgot-password")).toBeVisible();
    expect((await getSession(page))?.user).toBeUndefined();
  });
});
