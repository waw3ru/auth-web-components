/**
 * Server-rendered HTML used by the auth server's static routes.
 *
 * These pages exist so the platform can be inspected and E2E-tested from a
 * single origin (`BETTER_AUTH_URL`) with zero extra tooling:
 *
 *   GET /       — landing page with links
 *   GET /demo   — playground mounting all four Web Components
 *   GET /logo.svg — default brand mark (recoloured from BRAND_PRIMARY_COLOR)
 *
 * Styling and behaviour live in separate files (`/demo.css` compiled from
 * SCSS, `/demo.js`, `/sw-register.js`) — the markup carries no inline
 * `<style>` or `<script>` blocks. Icons are inline Lucide SVGs.
 */
import { env } from "./env.js";
import { getBrandingConfig } from "./branding.js";

/** Default brand mark — a rounded badge containing the app initials. */
export function renderLogoSvg(): string {
  const brand = getBrandingConfig();
  const initials = brand.appName
    .split(/\s+/)
    .map((word) => word[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96" role="img" aria-label="${brand.appName} logo">
  <rect width="96" height="96" rx="22" fill="${brand.colors.primary}"/>
  <path d="M48 22 L70 34 L70 58 L48 70 L26 58 L26 34 Z" fill="none" stroke="#ffffff" stroke-width="5" stroke-linejoin="round"/>
  <circle cx="48" cy="46" r="9" fill="#ffffff"/>
</svg>`;
}

const ICON = {
  sun: '<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><circle cx="12" cy="12" r="4"></circle><path d="M12 2v2"></path><path d="M12 20v2"></path><path d="m4.93 4.93 1.41 1.41"></path><path d="m17.66 17.66 1.41 1.41"></path><path d="M2 12h2"></path><path d="M20 12h2"></path><path d="m6.34 17.66-1.41 1.41"></path><path d="m19.07 4.93-1.41 1.41"></path></svg>',
  moon: '<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M20.985 12.486a9 9 0 1 1-9.473-9.472c.405-.022.617.46.402.803a6 6 0 0 0 8.268 8.268c.344-.215.825-.004.803.401"></path></svg>',
  layoutDashboard: '<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><rect width="7" height="9" x="3" y="3" rx="1"></rect><rect width="7" height="5" x="14" y="3" rx="1"></rect><rect width="7" height="9" x="14" y="12" rx="1"></rect><rect width="7" height="5" x="3" y="16" rx="1"></rect></svg>',
  braces: '<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M8 3H7a2 2 0 0 0-2 2v5a2 2 0 0 1-2 2 2 2 0 0 1 2 2v5c0 1.1.9 2 2 2h1"></path><path d="M16 21h1a2 2 0 0 0 2-2v-5c0-1.1.9-2 2-2a2 2 0 0 1-2-2V5a2 2 0 0 0-2-2h-1"></path></svg>',
  heartPulse: '<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M2 9.5a5.5 5.5 0 0 1 9.591-3.676.56.56 0 0 0 .818 0A5.49 5.49 0 0 1 22 9.5c0 2.29-1.5 4-3 5.5l-5.492 5.313a2 2 0 0 1-3 .019L5 15c-1.5-1.5-3-3.2-3-5.5"></path><path d="M3.22 13H9.5l.5-1 2 4.5 2-7 1.5 3.5h5.27"></path></svg>',
  shieldCheck: '<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"></path><path d="m9 12 2 2 4-4"></path></svg>',
  lock: '<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><rect width="18" height="11" x="3" y="11" rx="2" ry="2"></rect><path d="M7 11V7a5 5 0 0 1 10 0v4"></path></svg>',
  keyRound: '<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M2.586 17.414A2 2 0 0 0 2 18.828V21a1 1 0 0 0 1 1h3a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h1a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h.172a2 2 0 0 0 1.414-.586l.814-.814a6.5 6.5 0 1 0-4-4z"></path><circle cx="16.5" cy="7.5" r=".5" fill="currentColor"></circle></svg>',
  mail: '<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="m22 7-8.991 5.727a2 2 0 0 1-2.009 0L2 7"></path><rect x="2" y="4" width="20" height="16" rx="2"></rect></svg>',
  logOut: '<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="m16 17 5-5-5-5"></path><path d="M21 12H9"></path><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"></path></svg>',
};

/** Sun/moon theme toggle (the visible icon swaps via CSS on `[data-state]`). */
function themeToggle(): string {
  return `<button class="icon-btn" type="button" data-theme-toggle data-state="light" aria-label="Switch color scheme">${ICON.sun.replace("<svg ", '<svg class="icon-sun" ') + ICON.moon.replace("<svg ", '<svg class="icon-moon" ')}</button>`;
}

function navLink(href: string, icon: string, label: string, extra = ""): string {
  return `<a href="${href}" aria-label="${label}" ${extra}>${icon}<span class="nav-label">${label}</span></a>`;
}

/** Shared document shell — branding, stylesheet and deferred scripts. */
function shell(title: string, body: string, script = "/demo.js"): string {
  const brand = getBrandingConfig();
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
<meta name="theme-color" content="${brand.colors.primary}" />
<title>${title}</title>
<link rel="stylesheet" href="/demo.css">
</head>
<body>
${body}
<script src="/sw-register.js" defer></script>
${script ? `<script type="module" src="${script}"></script>` : ""}
</body>
</html>`;
}

/** Landing page — links to the playground, branding JSON and health probe. */
export function renderIndexPage(): string {
  const brand = getBrandingConfig();
  return shell(
    `${brand.appName} — Auth`,
    `<main>
  <header class="page-header">
    <div class="brand-lockup">
      <img src="/logo.svg" alt="${brand.appName} logo" />
      <h1>${brand.appName}</h1>
      <p class="muted">${brand.subtext}</p>
    </div>
    ${themeToggle()}
  </header>
  <nav>
    ${navLink("/demo", ICON.layoutDashboard, "Open demo UI", 'id="open-demo"')}
    ${navLink("/api/config/branding", ICON.braces, "/api/config/branding", 'id="open-branding"')}
    ${navLink("/health", ICON.heartPulse, "/health", 'id="open-health"')}
    ${navLink("/.well-known/jwks.json", ICON.shieldCheck, "JWKS", 'id="open-jwks"')}
  </nav>
  </main>`,
  );
}

/**
 * Playground mounting every Web Component shipped by `packages/auth-ui`.
 *
 *   /demo                 → <auth-sign-in>            (default)
 *   /demo?view=forgot     → <auth-forgot-password>
 *   /demo?view=reset      → <auth-reset-password>
 *   /demo?view=otp        → <auth-otp-verify> (email OTP demo)
 */
export function renderDemoPage(): string {
  const brand = getBrandingConfig();
  return shell(
    `${brand.appName} — Demo`,
    `<header class="page-header">
    <div class="brand-lockup">
      <img src="${brand.logoUrl}" alt="${brand.appName} logo" id="demo-logo" />
      <h1 id="demo-title">${brand.appName}</h1>
      <p class="muted" id="demo-subtext">${brand.subtext}</p>
    </div>
    ${themeToggle()}
  </header>

  <nav>
    ${navLink("/demo?view=sign-in", ICON.lock, "Sign in", 'data-nav="sign-in"')}
    ${navLink("/demo?view=forgot", ICON.keyRound, "Forgot password", 'data-nav="forgot"')}
    ${navLink("/demo?view=reset", ICON.mail, "Reset password", 'data-nav="reset"')}
    ${navLink("/demo?view=otp", ICON.shieldCheck, "OTP", 'data-nav="otp"')}
    ${navLink("/api/config/branding", ICON.braces, "Branding JSON")}
  </nav>

  <main>
  <!-- Shown after a successful sign-in; demonstrates the session cookie. -->
  <section id="demo-session" data-testid="demo-session" hidden>
    <h2>Signed in</h2>
    <p class="muted" id="demo-user" data-testid="demo-user"></p>
    <button id="demo-sign-out" data-testid="demo-sign-out" type="button">${ICON.logOut}<span>Sign out</span></button>
  </section>

  <!-- The four white-labeled Web Components; visibility is switched by demo.js. -->
  <auth-sign-in
    id="sign-in"
    view-component="sign-in"
    forgot-password-url="/demo?view=forgot"
    redirect-to="/demo?view=sign-in"
  ></auth-sign-in>
  <auth-forgot-password
    id="forgot"
    view-component="forgot"
    forgot-password-url="/demo?view=sign-in"
    redirect-to="/demo?view=reset"
  ></auth-forgot-password>
  <auth-reset-password
    id="reset"
    view-component="reset"
    sign-in-url="/demo?view=sign-in"
  ></auth-reset-password>
  <auth-otp-verify
    id="otp"
    view-component="otp"
    mode="email-otp"
    identifier="demo@example.com"
    redirect-to="/demo?view=sign-in"
  ></auth-otp-verify>
  </main>`,
  );
}

/** Exposed so tests can assert the runtime mode without guessing. */
export const runtimeInfo = {
  nodeEnv: env.nodeEnv,
  dbProvider: env.dbProvider,
};
