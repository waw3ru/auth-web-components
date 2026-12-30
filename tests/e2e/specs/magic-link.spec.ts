/**
 * Section 6.2 - magic-link sign-in.
 *
 * The link is read from the dev credential store (there is no mailbox in CI)
 * and opened exactly as a mail client would: a plain GET that follows the
 * 302 into the application.
 */
import { expect, test } from "@playwright/test";
import {
  AUTH_URL,
  getSession,
  lastToken,
  signIn,
  signUp,
  uniqueEmail,
  verifyEmail,
  waitForBranding,
} from "../helpers.js";

const PASSWORD = "e2e-passw0rd!";

/** Requests a magic link from the sign-in widget and returns its confirmation. */
async function requestMagicLink(
  page: import("@playwright/test").Page,
  email: string,
): Promise<void> {
  await page.getByTestId("tab-magic").click();
  await page.getByTestId("magic-email-input").fill(email);
  await page.getByTestId("submit-magic").click();
  await expect(page.getByTestId("magic-confirmation")).toBeVisible();
  await expect(page.getByTestId("magic-confirmation")).toContainText(email);
}

test.describe("magic link", () => {
  test("a brand-new address signs in without a password", async ({ page, request }) => {
    const email = uniqueEmail("magic-new");

    await page.goto("/demo?view=sign-in");
    await waitForBranding(page, "auth-sign-in");
    await requestMagicLink(page, email);

    // Nothing has happened yet — the link has to be opened first.
    expect((await getSession(page))?.user).toBeUndefined();

    const record = await lastToken(request, email);
    expect(record.type).toBe("magic-link");
    expect(record.url).toContain("/api/auth/magic-link/verify");
    expect(record.url).toContain("callbackURL");

    await page.goto(record.url as string);

    await expect(page.getByTestId("demo-session")).toBeVisible();
    await expect(page.getByTestId("demo-user")).toContainText(email);

    const session = await getSession(page);
    expect(session?.user?.email).toBe(email);
    // Proving control of the mailbox promotes the account in one step.
    expect(session?.user).toMatchObject({ emailVerified: true });
  });

  test("a verified password user keeps their password after a magic link", async ({
    page,
    request,
  }) => {
    const email = uniqueEmail("magic-verified");
    await signUp(await request, email, PASSWORD);
    await verifyEmail(await request, email);

    await page.goto("/demo?view=sign-in");
    await waitForBranding(page, "auth-sign-in");
    await requestMagicLink(page, email);

    const record = await lastToken(request, email);
    await page.goto(record.url as string);
    await expect(page.getByTestId("demo-session")).toBeVisible();

    // The password credential survives because the mailbox was already proven.
    const passwordSignIn = await request.post(`${AUTH_URL}/api/auth/sign-in/email`, {
      headers: { Origin: AUTH_URL, "Content-Type": "application/json" },
      data: { email, password: PASSWORD },
    });
    expect(passwordSignIn.ok()).toBe(true);
  });

  test("Better Auth strips credentials accrued before the mailbox was proven", async ({
    request,
  }) => {
    // Documented security behaviour of Better Auth 1.7.x: an email-primary
    // proof against an `emailVerified: false` row deletes every account link
    // so a hijacker cannot inherit a pre-planted password. Verify your email
    // first and all methods coexist — see the test above.
    const email = uniqueEmail("magic-unverified");
    await signUp(await request, email, PASSWORD);

    const link = await request.post(`${AUTH_URL}/api/auth/sign-in/magic-link`, {
      headers: { Origin: AUTH_URL, "Content-Type": "application/json" },
      data: { email, callbackURL: "/demo" },
    });
    expect(link.ok()).toBe(true);

    const record = await lastToken(request, email);
    const opened = await request.get(record.url as string);
    expect(opened.ok()).toBe(true);

    const passwordSignIn = await request.post(`${AUTH_URL}/api/auth/sign-in/email`, {
      headers: { Origin: AUTH_URL, "Content-Type": "application/json" },
      data: { email, password: PASSWORD },
    });
    expect(passwordSignIn.status()).toBe(401);
  });

  test("a reused magic link is rejected", async ({ page, request }) => {
    const email = uniqueEmail("magic-reuse");
    await signUp(await request, email, PASSWORD);
    await verifyEmail(await request, email);

    const link = await request.post(`${AUTH_URL}/api/auth/sign-in/magic-link`, {
      headers: { Origin: AUTH_URL, "Content-Type": "application/json" },
      data: { email, callbackURL: "/demo" },
    });
    expect(link.ok()).toBe(true);

    const record = await lastToken(request, email);
    const first = await request.get(record.url as string, { maxRedirects: 0 });
    expect(first.status()).toBe(302);

    const second = await request.get(record.url as string, { maxRedirects: 0 });
    // A spent token may redirect to an error page, but it must not mint a
    // fresh session: no Set-Cookie on the second response.
    expect(second.headers()["set-cookie"] ?? "").not.toContain("session_token");
  });

  test("signing out from the magic-link session ends the session", async ({
    page,
    request,
  }) => {
    const email = uniqueEmail("magic-out");
    await signUp(await request, email, PASSWORD);
    await verifyEmail(await request, email);

    await page.goto("/demo?view=sign-in");
    await waitForBranding(page, "auth-sign-in");
    await requestMagicLink(page, email);

    const record = await lastToken(request, email);
    await page.goto(record.url as string);
    await expect(page.getByTestId("demo-session")).toBeVisible();

    await page.getByTestId("demo-sign-out").click();
    await expect(page.getByTestId("demo-session")).toBeHidden();
    expect((await getSession(page))?.user).toBeUndefined();

    // The form is back and still knows nothing about the previous session.
    await expect(page.getByTestId("auth-sign-in")).toBeVisible();
    await expect(page.getByTestId("email-input")).toHaveValue("");
  });

  test("an unknown address still shows the confirmation", async ({ page }) => {
    const email = uniqueEmail("magic-unknown");
    await page.goto("/demo?view=sign-in");
    await waitForBranding(page, "auth-sign-in");
    await requestMagicLink(page, email);
    // Same copy for existing and unknown addresses — no enumeration oracle.
    await expect(page.getByTestId("magic-confirmation")).toContainText("Link sent to");
  });

  test("signing in with a password first is unaffected by the magic-link tab", async ({
    page,
    request,
  }) => {
    const email = uniqueEmail("magic-tabs");
    await signUp(await request, email, PASSWORD);
    await signIn(await request, email, PASSWORD);

    await page.goto("/demo?view=sign-in");
    await waitForBranding(page, "auth-sign-in");

    // Round-trip through the magic tab, then back to password, then sign in.
    await page.getByTestId("tab-magic").click();
    await expect(page.getByTestId("magic-email-input")).toBeVisible();
    await page.getByTestId("tab-password").click();
    await expect(page.getByTestId("password-input")).toBeVisible();

    await page.getByTestId("email-input").fill(email);
    await page.getByTestId("password-input").fill(PASSWORD);
    await page.getByTestId("submit-password").click();

    await expect(page.getByTestId("demo-session")).toBeVisible();
    await expect(page.getByTestId("demo-user")).toContainText(email);
  });
});
