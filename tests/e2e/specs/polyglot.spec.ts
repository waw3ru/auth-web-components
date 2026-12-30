/**
 * Section 5 - polyglot example backends.
 *
 * Every example exposes the same contract: `GET /health`, a protected
 * `GET /api/me` that accepts either a bearer JWT (verified locally against the
 * auth server's JWKS) or the Better Auth session cookie, and the white-labeled
 * Web Component bundle. The assertions below prove that Node/Bun, FastAPI,
 * Flask, Fiber and Echo are interchangeable behind one auth server.
 */
import { expect, test } from "@playwright/test";
import {
  AUTH_URL,
  signIn,
  signUp,
  uniqueEmail,
  waitForBranding,
} from "../helpers.js";

const PASSWORD = "e2e-passw0rd!";

/** Every backend under test, with the port it is served on. */
const BACKENDS = [
  { name: "node-bun-app", url: process.env.APP_URL ?? "http://localhost:3001" },
  { name: "python-fastapi", url: "http://localhost:4000" },
  { name: "python-flask", url: "http://localhost:4001" },
  { name: "go-fiber", url: "http://localhost:5000" },
  { name: "go-echo", url: "http://localhost:5001" },
] as const;

/** The one browser-driven backend (demo page + `<auth-sign-in>`). */
const UI_BACKEND = BACKENDS[1];

test.describe("polyglot examples", () => {
  test.describe("health endpoints", () => {
    for (const backend of BACKENDS) {
      test(`${backend.name} reports healthy`, async ({ request }) => {
        const res = await request.get(`${backend.url}/health`);
        expect(res.ok(), `${backend.name} /health → ${res.status()}`).toBe(true);
        const body = (await res.json()) as Record<string, unknown>;
        expect(body.status).toBe("ok");
      });
    }
  });

  test.describe("protected /api/me", () => {
    let email: string;
    let token: string;

    // One seeded identity is enough: all backends trust the same auth server.
    test.beforeAll(async ({ playwright }) => {
      const ctx = await playwright.request.newContext();
      email = uniqueEmail("poly");
      await signUp(ctx, email, PASSWORD);
      await signIn(ctx, email, PASSWORD);

      const tokenRes = await ctx.get(`${AUTH_URL}/api/auth/token`, {
        headers: { Origin: AUTH_URL },
      });
      expect(tokenRes.ok()).toBe(true);
      token = ((await tokenRes.json()) as { token: string }).token;
      await ctx.dispose();
    });

    test("rejects anonymous requests with 401", async ({ request }) => {
      for (const backend of BACKENDS) {
        const res = await request.get(`${backend.url}/api/me`);
        expect(res.status(), `${backend.name} anonymous → ${res.status()}`).toBe(401);
        const body = (await res.json()) as Record<string, unknown>;
        expect(body.error, backend.name).toBe("unauthorized");
      }
    });

    test("rejects a malformed bearer token with 401", async ({ request }) => {
      for (const backend of BACKENDS) {
        const res = await request.get(`${backend.url}/api/me`, {
          headers: { Authorization: "Bearer not.a.jwt" },
        });
        expect(res.status(), `${backend.name} bad jwt → ${res.status()}`).toBe(401);
      }
    });

    test("accepts a bearer JWT and reports verifiedVia=jwt", async ({ request }) => {
      expect(token.split(".")).toHaveLength(3);
      for (const backend of BACKENDS) {
        const res = await request.get(`${backend.url}/api/me`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        expect(res.status(), `${backend.name} jwt → ${res.status()}`).toBe(200);
        const body = (await res.json()) as Record<string, unknown>;
        expect(body.email, backend.name).toBe(email);
        expect(body.verifiedVia, backend.name).toBe("jwt");
        expect(body.id, backend.name).toBeTruthy();
        expect(Array.isArray(body.roles), backend.name).toBe(true);
        expect(body.name, backend.name).toContain("E2E");
      }
    });

    test("accepts the session cookie and reports verifiedVia=session", async ({
      playwright,
    }) => {
      const ctx = await playwright.request.newContext();
      await signIn(ctx, email, PASSWORD);

      for (const backend of BACKENDS) {
        const res = await ctx.get(`${backend.url}/api/me`);
        expect(res.status(), `${backend.name} cookie → ${res.status()}`).toBe(200);
        const body = (await res.json()) as Record<string, unknown>;
        expect(body.email, backend.name).toBe(email);
        expect(body.verifiedVia, backend.name).toBe("session");
      }
      await ctx.dispose();
    });
  });

  test.describe("static assets", () => {
    for (const backend of BACKENDS) {
      test(`${backend.name} serves the demo page and the UI bundle`, async ({ request }) => {
        const page = await request.get(`${backend.url}/`);
        expect(page.ok(), `${backend.name} / → ${page.status()}`).toBe(true);
        expect(page.headers()["content-type"]).toContain("text/html");
        const html = await page.text();
        expect(html).toContain("auth-sign-in");

        const bundle = await request.get(`${backend.url}/auth-ui.js`);
        expect(bundle.ok(), `${backend.name} bundle → ${bundle.status()}`).toBe(true);
        expect(bundle.headers()["content-type"]).toContain("javascript");
        const js = await bundle.text();
        expect(js).toContain('customElements.define("auth-sign-in"');
      });

      test(`${backend.name} returns JSON 404 for unknown routes`, async ({ request }) => {
        const res = await request.get(`${backend.url}/definitely-not-a-route`);
        expect(res.status(), `${backend.name} 404 → ${res.status()}`).toBe(404);
        const body = (await res.json()) as Record<string, unknown>;
        expect(body.error).toBe("not_found");
      });
    }
  });

  test("the white-labeled component signs in against a polyglot backend", async ({
    page,
    request,
  }) => {
    // Seed through the isolated API context so the browser starts signed out.
    const email = uniqueEmail("poly-ui");
    await signUp(await request, email, PASSWORD);

    await page.goto(`${UI_BACKEND.url}/`);
    await waitForBranding(page, "auth-sign-in");

    await expect(page.getByTestId("me-panel")).toBeHidden();
    await page.getByTestId("email-input").fill(email);
    await page.getByTestId("password-input").fill(PASSWORD);
    await page.getByTestId("submit-password").click();

    // The component talks to the auth server; the host page then reads its own
    // protected API with the resulting session cookie.
    await expect(page.getByTestId("me-panel")).toBeVisible();
    await expect(page.getByTestId("me-out")).toContainText(email);

    await page.getByTestId("call-session").click();
    await expect(page.getByTestId("me-out")).toContainText("HTTP 200");
    await expect(page.getByTestId("me-out")).toContainText('"verifiedVia": "session"');

    // The same page can present a freshly minted bearer JWT instead.
    await page.getByTestId("call-jwt").click();
    await expect(page.getByTestId("me-out")).toContainText("Bearer JWT → HTTP 200");
    await expect(page.getByTestId("me-out")).toContainText('"verifiedVia": "jwt"');
    await expect(page.getByTestId("me-out")).toContainText(email);

    // Sign-out clears the cookie and brings the widget back.
    await page.getByTestId("sign-out").click();
    await expect(page.getByTestId("me-panel")).toBeHidden();
    await expect(page.locator("auth-sign-in")).toBeVisible();
  });
});
