/**
 * Section 6.2 - email + password sign-up / sign-in against the example app.
 *
 * Covers: UI registration, session cookie, the protected /api/me endpoint
 * (cookie and bearer-JWT variants) and sign-out.
 */
import { expect, test } from "@playwright/test";
import {
  APP_URL,
  AUTH_URL,
  getSession,
  lastToken,
  signUp,
  uniqueEmail,
  waitForBranding,
} from "../helpers.js";

const PASSWORD = "e2e-passw0rd!";

test.describe("email + password", () => {
  test("sign up, sign in, call /api/me, sign out", async ({ page }) => {
    const email = uniqueEmail("pw");
    await page.goto("/demo?view=sign-in");
    await waitForBranding(page, "auth-sign-in");

    // ---- register -------------------------------------------------------
    await page.getByTestId("toggle-account-mode").click();
    await page.getByTestId("signup-name").fill("Ada Lovelace");
    await page.getByTestId("email-input").fill(email);
    await page.getByTestId("password-input").fill(PASSWORD);
    await page.getByTestId("confirm-input").fill(PASSWORD);
    await page.getByTestId("submit-password").click();

    // The widget reports success and a session cookie is minted immediately.
    await expect(page.getByTestId("auth-notice")).toContainText("Account created");
    await expect(page.getByTestId("demo-session")).toBeVisible();
    await expect(page.getByTestId("demo-user")).toContainText(email);

    const session = await getSession(page);
    expect(session?.user?.email).toBe(email);

    // ---- sign out -------------------------------------------------------
    await page.getByTestId("demo-sign-out").click();
    await expect(page.getByTestId("demo-session")).toBeHidden();
    await expect(page.getByTestId("auth-sign-in")).toBeVisible();
    expect((await getSession(page))?.user).toBeUndefined();

    // ---- sign in --------------------------------------------------------
    await page.getByTestId("email-input").fill(email);
    await page.getByTestId("password-input").fill(PASSWORD);
    await page.getByTestId("submit-password").click();

    await expect(page.getByTestId("demo-session")).toBeVisible();
    await expect(page.getByTestId("demo-user")).toContainText(email);
    expect((await getSession(page))?.user?.email).toBe(email);

    // ---- protected /api/me (session cookie) -----------------------------
    const withCookie = await page.request.get(`${APP_URL}/api/me`, {
      headers: { Origin: AUTH_URL },
    });
    expect(withCookie.status()).toBe(200);
    const cookieUser = (await withCookie.json()) as Record<string, unknown>;
    expect(cookieUser.email).toBe(email);
    expect(cookieUser.id).toBeTruthy();
    expect(Array.isArray(cookieUser.roles)).toBe(true);
    expect(cookieUser.verifiedVia).toBe("session");

    // ---- protected /api/me (bearer JWT) ---------------------------------
    const tokenRes = await page.request.get(`${AUTH_URL}/api/auth/token`, {
      headers: { Origin: AUTH_URL },
    });
    expect(tokenRes.ok()).toBe(true);
    const { token } = (await tokenRes.json()) as { token: string };
    expect(token.split(".")).toHaveLength(3);

    const withJwt = await page.request.get(`${APP_URL}/api/me`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(withJwt.status()).toBe(200);
    const jwtUser = (await withJwt.json()) as Record<string, unknown>;
    expect(jwtUser.email).toBe(email);
    expect(jwtUser.verifiedVia).toBe("jwt");

    // ---- sign out, then the protected route rejects the cookie ----------
    await page.getByTestId("demo-sign-out").click();
    await expect(page.getByTestId("demo-session")).toBeHidden();

    const afterSignOut = await page.request.get(`${APP_URL}/api/me`, {
      headers: { Origin: AUTH_URL },
    });
    expect(afterSignOut.status()).toBe(401);
  });

  test("wrong password is rejected with a visible error", async ({ page, request }) => {
    // Seed through the isolated API context: `page.request` shares cookies with
    // the browser and would arrive already signed in (hiding the form).
    const email = uniqueEmail("pw-bad");
    await signUp(await request, email, PASSWORD);

    await page.goto("/demo?view=sign-in");
    await waitForBranding(page, "auth-sign-in");

    await page.getByTestId("email-input").fill(email);
    await page.getByTestId("password-input").fill("definitely-not-it");
    await page.getByTestId("submit-password").click();

    await expect(page.getByTestId("auth-error")).toBeVisible();
    await expect(page.getByTestId("auth-error")).toContainText(
      /invalid|incorrect|password/i,
    );
    await expect(page.getByTestId("demo-session")).toBeHidden();
    expect((await getSession(page))?.user).toBeUndefined();
  });

  test("mismatched confirmation never reaches the network", async ({ page }) => {
    const email = uniqueEmail("pw-mismatch");
    let signUps = 0;
    page.on("request", (req) => {
      if (req.url().includes("/api/auth/sign-up/email")) signUps += 1;
    });

    await page.goto("/demo?view=sign-in");
    await waitForBranding(page, "auth-sign-in");

    await page.getByTestId("toggle-account-mode").click();
    await page.getByTestId("email-input").fill(email);
    await page.getByTestId("password-input").fill(PASSWORD);
    await page.getByTestId("confirm-input").fill("different-passw0rd");
    await page.getByTestId("submit-password").click();

    await expect(page.getByTestId("auth-error")).toContainText("do not match");
    expect(signUps).toBe(0);
  });

  test("the password is masked and never reflected into the page", async ({
    page,
    request,
  }) => {
    const email = uniqueEmail("pw-mask");
    await signUp(await request, email, PASSWORD);

    await page.goto("/demo?view=sign-in");
    await waitForBranding(page, "auth-sign-in");

    // The field starts masked; the eye toggle flips it and flips it back.
    await expect(page.getByTestId("password-input")).toHaveAttribute("type", "password");
    await page.getByTestId("toggle-password").click();
    await expect(page.getByTestId("password-input")).toHaveAttribute("type", "text");
    await page.getByTestId("toggle-password").click();
    await expect(page.getByTestId("password-input")).toHaveAttribute("type", "password");

    // The served document is static and carries no per-user data.
    const source = await (await page.request.get("/demo")).text();
    expect(source).not.toContain(email);
    expect(source).not.toContain(PASSWORD);

    // After a successful sign-in the password still appears nowhere in the DOM.
    await page.getByTestId("email-input").fill(email);
    await page.getByTestId("password-input").fill(PASSWORD);
    await page.getByTestId("submit-password").click();
    await expect(page.getByTestId("demo-session")).toBeVisible();
    expect(await page.content()).not.toContain(PASSWORD);
  });
});
