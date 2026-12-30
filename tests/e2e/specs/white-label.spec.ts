/**
 * Section 6.1 — white-label branding + dynamic feature flags.
 *
 * Proves that a single built bundle adapts to whatever `/api/config/branding`
 * returns: copy, logo, design tokens, available sign-in methods — and that
 * explicit attributes still win over the fetched document.
 */
import { expect, test } from "@playwright/test";
import { AUTH_URL, expectToken, waitForBranding } from "../helpers.js";

/** The branding document the server advertises. */
interface Branding {
  appName: string;
  logoUrl: string;
  heading: string;
  subtext: string;
  footerCopy: string;
  colors: { primary: string; bg: string; surface: string; text: string };
  radius: string;
  authMethods: {
    emailPassword: boolean;
    magicLink: boolean;
    emailOtp: boolean;
    phoneOtp: boolean;
    google: boolean;
    mfa: boolean;
  };
}

test.describe("white-label branding", () => {
  test("branding endpoint exposes only public settings", async ({ request }) => {
    const res = await request.get(`${AUTH_URL}/api/config/branding`);
    expect(res.ok()).toBe(true);

    const body = (await res.json()) as Branding;
    expect(body.appName).toBeTruthy();
    expect(body.logoUrl).toBeTruthy();
    expect(body.heading).toBeTruthy();
    expect(body.colors.primary).toMatch(/^#[0-9a-f]{6}$/i);
    expect(body.authMethods.emailPassword).toBe(true);

    // Secrets must never leak through the public document.
    const raw = JSON.stringify(body);
    expect(raw.toLowerCase()).not.toContain("secret");
    expect(raw.toLowerCase()).not.toContain("clientsecret");
    expect(raw).not.toContain("database_url");
  });

  test("sign-in widget adopts copy, logo and tokens from branding", async ({
    page,
  }) => {
    const branding = (await (
      await page.request.get(`${AUTH_URL}/api/config/branding`)
    ).json()) as Branding;

    await page.goto("/demo?view=sign-in");
    await waitForBranding(page, "auth-sign-in");

    const widget = page.locator("auth-sign-in");

    // Copy comes from the server, not from a hard-coded default: the base
    // element's own fallback for `heading` is the empty string.
    await expect(widget.locator("h1")).toHaveText(branding.heading);
    await expect(widget.locator("h1 + p, .brand p").first()).toHaveText(branding.subtext);

    // Logo resolves through the branding document.
    await expect(widget.locator(".brand img")).toHaveAttribute("src", branding.logoUrl);
    await expect(widget.locator(".brand img")).toBeVisible();

    // Design tokens are written onto the host element as custom properties.
    await expectToken(page, "auth-sign-in", "--auth-primary", branding.colors.primary);
    await expectToken(page, "auth-sign-in", "--auth-bg", branding.colors.bg);
    await expectToken(page, "auth-sign-in", "--auth-surface", branding.colors.surface);
    await expectToken(page, "auth-sign-in", "--auth-radius", branding.radius);

    // Lucide icons are inlined as SVG (no icon font / network request).
    await expect(widget.locator("svg").first()).toBeVisible();
    const iconCount = await widget.locator("svg").count();
    expect(iconCount).toBeGreaterThanOrEqual(2); // field lead icons + password toggle
  });

  test("tabs mirror the enabled authentication methods", async ({ page }) => {
    const branding = (await (
      await page.request.get(`${AUTH_URL}/api/config/branding`)
    ).json()) as Branding;

    await page.goto("/demo?view=sign-in");
    await waitForBranding(page, "auth-sign-in");

    const expectations: Array<[string, boolean]> = [
      ["tab-password", branding.authMethods.emailPassword],
      ["tab-magic", branding.authMethods.magicLink],
      ["tab-email-otp", branding.authMethods.emailOtp],
      ["tab-phone-otp", branding.authMethods.phoneOtp],
    ];

    for (const [testId, enabled] of expectations) {
      const tab = page.getByTestId(testId);
      if (enabled) await expect(tab).toBeVisible();
      else await expect(tab).toHaveCount(0);
    }

    // Google is only advertised when real OAuth credentials are configured —
    // an unconfigured deployment must not render a button that can only fail.
    if (branding.authMethods.google) {
      await expect(page.getByTestId("google-button")).toBeVisible();
    } else {
      await expect(page.getByTestId("google-button")).toHaveCount(0);
    }
  });

  test("all four Web Components render their branded shell", async ({ page }) => {
    await page.goto("/demo?view=sign-in");
    await waitForBranding(page, "auth-sign-in");

    // Sign-in (visible view) + the three off-screen components still upgrade
    // and render — a host app can flip them on without touching the bundle.
    await expect(page.locator("auth-sign-in").getByTestId("auth-sign-in")).toBeVisible();
    await expect(page.locator("auth-forgot-password").getByTestId("auth-forgot-password")).toBeAttached();
    await expect(page.locator("auth-reset-password").getByTestId("auth-reset-password")).toBeAttached();
    await expect(page.locator("auth-otp-verify").getByTestId("otp-panel")).toBeAttached();
  });

  test("explicit attributes override the fetched branding", async ({ page }) => {
    await page.goto("/demo?view=sign-in");
    await waitForBranding(page, "auth-sign-in");

    const widget = page.locator("auth-sign-in");
    await expect(widget.locator("h1")).not.toHaveText("Tenant Override Inc.");

    // One attribute change — the rest of the tenant theme is preserved.
    await widget.evaluate((el) => {
      el.setAttribute("heading", "Tenant Override Inc.");
      el.setAttribute("logo-url", "/logo.svg");
    });

    await expect(widget.locator("h1")).toHaveText("Tenant Override Inc.");
    await expect(widget.locator(".brand img")).toHaveAttribute("src", "/logo.svg");

    // Tokens still come from branding — only the two attributes changed.
    const branding = (await (
      await page.request.get(`${AUTH_URL}/api/config/branding`)
    ).json()) as Branding;
    await expectToken(page, "auth-sign-in", "--auth-primary", branding.colors.primary);
  });

  test("UMD build registers every component without a bundler", async ({ page }) => {
    await page.goto("/demo");
    await page.setContent(
      `<!doctype html><html><body>
         <script src="${AUTH_URL}/ui/auth-ui.umd.cjs"></script>
       </body></html>`,
    );

    const tags = [
      "auth-sign-in",
      "auth-otp-verify",
      "auth-forgot-password",
      "auth-reset-password",
    ];

    await page.waitForFunction(
      (list) => {
        const global = (window as unknown as { AuthUI?: Record<string, unknown> }).AuthUI;
        return !!global && list.every((tag) => customElements.get(tag) !== undefined);
      },
      tags,
    );

    const registered = await page.evaluate(
      (list) => list.filter((tag) => customElements.get(tag) !== undefined),
      tags,
    );

    expect(registered).toEqual([
      "auth-sign-in",
      "auth-otp-verify",
      "auth-forgot-password",
      "auth-reset-password",
    ]);
  });

  test("ESM bundle is served as JavaScript", async ({ request }) => {
    const res = await request.get(`${AUTH_URL}/ui/auth-ui.js`);
    expect(res.ok()).toBe(true);
    expect(res.headers()["content-type"]).toContain("text/javascript");
    const body = await res.text();
    expect(body).toContain("auth-sign-in");
    expect(body.length).toBeGreaterThan(10_000);
  });
});
