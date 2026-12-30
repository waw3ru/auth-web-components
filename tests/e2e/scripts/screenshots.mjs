/**
 * Captures screenshots of every screen this platform renders.
 *
 *   node tests/e2e/scripts/screenshots.mjs
 *
 * Requires the six servers to be listening (auth 3000, examples 3001/4000/
 * 4001/5000/5001) — the same set `npm run test:e2e` boots. Output goes to
 * `docs/screenshots/`.
 */
import { chromium } from "playwright";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const OUT_DIR = path.join(REPO_ROOT, "docs/screenshots");
const AUTH = "http://localhost:3000";
const PASSWORD = "screenshot-passw0rd!";

const VIEWPORT = { width: 1280, height: 940 };
const FULL_PAGE = true;

/** Every protected-API example, in the order they appear in the README. */
const EXAMPLES = [
  ["10-example-node-bun", "http://localhost:3001"],
  ["11-example-fastapi", "http://localhost:4000"],
  ["12-example-flask", "http://localhost:4001"],
  ["13-example-go-fiber", "http://localhost:5000"],
  ["14-example-go-echo", "http://localhost:5001"],
];

const email = `shots-${Date.now()}@example.com`;

async function shot(page, name) {
  const file = path.join(OUT_DIR, `${name}.png`);
  await page.screenshot({ path: file, fullPage: FULL_PAGE });
  console.log(`  ✓ ${path.relative(REPO_ROOT, file)}`);
}

/** Waits for `<auth-sign-in>` to finish fetching its branding. */
async function ready(page, selector = "auth-sign-in") {
  await page.waitForFunction(
    (sel) => {
      const el = document.querySelector(sel);
      return !!el && el.ready === true;
    },
    selector,
    { timeout: 20_000 },
  );
  await page.waitForTimeout(250);
}

/** Signs a fresh account up through the component's own form. */
async function signUpThroughUi(page) {
  await page.getByTestId("toggle-account-mode").click();
  await page.getByTestId("signup-name").fill("Ada Lovelace");
  await page.getByTestId("email-input").fill(email);
  await page.getByTestId("password-input").fill(PASSWORD);
  await page.getByTestId("confirm-input").fill(PASSWORD);
  await page.getByTestId("submit-password").click();
}

/**
 * Mints a real password-reset token out of band (Node fetch, no browser
 * cookies) so the reset screen renders its actual form instead of the
 * "missing token" state.
 */
async function mintResetToken() {
  const resetEmail = `reset-${Date.now()}@example.com`;
  const headers = { "Content-Type": "application/json", Origin: AUTH };

  const signUp = await fetch(`${AUTH}/api/auth/sign-up/email`, {
    method: "POST",
    headers,
    body: JSON.stringify({ name: "Reset Demo", email: resetEmail, password: PASSWORD }),
  });
  if (!signUp.ok) throw new Error(`sign-up failed: ${signUp.status} ${await signUp.text()}`);

  const request = await fetch(`${AUTH}/api/auth/request-password-reset`, {
    method: "POST",
    headers,
    body: JSON.stringify({ email: resetEmail, redirectTo: `${AUTH}/demo?view=reset` }),
  });
  if (!request.ok) throw new Error(`reset request failed: ${request.status}`);

  const record = await (
    await fetch(`${AUTH}/api/dev/last-token?identifier=${encodeURIComponent(resetEmail)}`)
  ).json();
  if (record.type !== "password-reset" || !record.token) {
    throw new Error(`expected a password-reset credential, got ${JSON.stringify(record)}`);
  }
  return record.token;
}

async function main() {
  await fs.mkdir(OUT_DIR, { recursive: true });

  const browser = await chromium.launch({ headless: true });

  // --- anonymous context: every view the demo page can render -------------
  // A signed-in cookie would make the page force the session card over the
  // requested view, so these shots need a clean context.
  const anonContext = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: 2 });
  const page = await anonContext.newPage();

  console.log("\nAuth server demo (:3000/demo)");

  await page.goto(`${AUTH}/demo?view=sign-in`);
  await ready(page);
  await shot(page, "01-auth-sign-in");

  await page.goto(`${AUTH}/demo?view=forgot`);
  await ready(page, "auth-forgot-password");
  await shot(page, "03-auth-forgot-password");

  await page.goto(`${AUTH}/demo?view=reset&token=${await mintResetToken()}`);
  await ready(page, "auth-reset-password");
  await shot(page, "04-auth-reset-password");

  await page.goto(`${AUTH}/demo?view=otp`);
  await ready(page, "auth-otp-verify");
  await shot(page, "05-auth-otp-verify");

  // --- signed-in state ----------------------------------------------------
  await page.goto(`${AUTH}/demo?view=sign-in`);
  await ready(page);
  await signUpThroughUi(page);
  // The success notice only lives until `auth-success` swaps in the session
  // card, so wait for the card itself — the screen we actually want.
  await page.getByTestId("demo-session").waitFor({ state: "visible", timeout: 30_000 });
  await page.waitForTimeout(300);
  await shot(page, "02-auth-session-card");

  await anonContext.close();

  // --- example backends: fresh context, no auth cookies -------------------
  const exampleContext = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: 2 });
  const page2 = await exampleContext.newPage();

  console.log("\nExample backends");
  for (const [name, url] of EXAMPLES) {
    await page2.goto(url);
    await ready(page2);
    await shot(page2, name);
  }
  await exampleContext.close();

  // One example driven all the way through: signed in, protected API answering.
  console.log("\nExample backend, signed in (:4000)");
  const signedInContext = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: 2 });
  const signedIn = await signedInContext.newPage();
  await signedIn.goto("http://localhost:4000/");
  await ready(signedIn);
  await signedIn.getByTestId("email-input").fill(email);
  await signedIn.getByTestId("password-input").fill(PASSWORD);
  await signedIn.getByTestId("submit-password").click();
  await signedIn.getByTestId("me-panel").waitFor({ state: "visible" });
  await signedIn.getByTestId("call-session").click();
  await signedIn.getByTestId("me-out").waitFor({ state: "visible" });
  await signedIn.getByTestId("me-out").waitFor({ text: /HTTP 200/ });
  await shot(signedIn, "15-example-session-cookie");

  await signedIn.getByTestId("call-jwt").click();
  await signedIn.getByTestId("me-out").waitFor({ text: /Bearer JWT/ });
  await shot(signedIn, "16-example-bearer-jwt");

  await browser.close();
  console.log(`\n${await fs.readdir(OUT_DIR).then((f) => f.length)} screenshots in ${path.relative(process.cwd(), OUT_DIR)}/\n`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
