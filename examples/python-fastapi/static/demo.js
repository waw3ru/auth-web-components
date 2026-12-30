import "/auth-ui.js";

// Shared demo bootstrap for the Node/Python examples (separate file — the
// HTML carries no inline scripts). Responsibilities:
//   - light/dark theme toggle (persisted, mirrored onto the Web Component)
//   - session bootstrap: show the sign-in widget or the protected-API panel
//   - "Call with session cookie" / "Call with bearer JWT" / sign-out actions
//   - refresh on the components' bubbling `auth-success` event
(() => {
  const AUTH = document.documentElement.dataset.authUrl || "http://localhost:3000";
  const signIn = document.getElementById("sign-in");
  const panel = document.getElementById("me-panel");
  const out = document.getElementById("me-out");

  /* Light / dark ------------------------------------------------------- */
  const toggle = document.querySelector("[data-theme-toggle]");
  const darkQuery = window.matchMedia("(prefers-color-scheme: dark)");

  function applyTheme(scheme) {
    // scheme: "light" | "dark" | "system"
    const root = document.documentElement;
    if (scheme === "system") {
      delete root.dataset.theme;
      localStorage.removeItem("auth-theme");
    } else {
      root.dataset.theme = scheme;
      localStorage.setItem("auth-theme", scheme);
    }
    const effective =
      scheme === "system" ? (darkQuery.matches ? "dark" : "light") : scheme;
    if (toggle) toggle.dataset.state = effective;
    if (toggle) toggle.setAttribute("aria-label", `Switch to ${effective === "dark" ? "light" : "dark"} mode`);
    document
      .querySelectorAll("auth-sign-in, auth-forgot-password, auth-reset-password, auth-otp-verify")
      .forEach((el) => el.setAttribute("theme", effective));
  }

  const stored = localStorage.getItem("auth-theme");
  applyTheme(stored === "light" || stored === "dark" ? stored : "system");
  darkQuery.addEventListener?.("change", () => {
    if (!localStorage.getItem("auth-theme")) applyTheme("system");
  });
  toggle?.addEventListener("click", () => {
    const current = document.documentElement.dataset.theme;
    const effective = current ?? (darkQuery.matches ? "dark" : "light");
    applyTheme(effective === "dark" ? "light" : "dark");
  });

  /* Session state ------------------------------------------------------ */
  async function showSession() {
    if (!panel || !out) return;
    const res = await fetch(`${AUTH}/api/auth/get-session`, { credentials: "include" });
    const body = res.ok ? await res.json() : null;
    if (!body?.user) {
      signIn?.classList.remove("hidden");
      panel.classList.add("hidden");
      return;
    }
    signIn?.classList.add("hidden");
    panel.classList.remove("hidden");
    out.textContent = `signed in as ${body.user.email} (${body.user.id})\n\nPick a call below.`;
  }

  async function callMe(mode) {
    const init = { credentials: "include", headers: {} };
    if (mode === "jwt") {
      // Mint a short-lived JWT from the auth server, then present it as a
      // bearer token — exactly what a stateless backend would verify.
      const tokenRes = await fetch(`${AUTH}/api/auth/token`, {
        credentials: "include",
        headers: { Accept: "application/json" },
      });
      if (!tokenRes.ok) {
        out.textContent = `minting a JWT failed: HTTP ${tokenRes.status}`;
        return;
      }
      const { token } = await tokenRes.json();
      init.headers.Authorization = `Bearer ${token}`;
    }
    try {
      const res = await fetch("/api/me", init);
      const body = await res.json();
      out.textContent =
        `${mode === "jwt" ? "Bearer JWT" : "Session cookie"} → HTTP ${res.status}\n\n` +
        JSON.stringify(body, null, 2);
    } catch (error) {
      out.textContent = String(error);
    }
  }

  document.getElementById("call-session")?.addEventListener("click", () => void callMe("session"));
  document.getElementById("call-jwt")?.addEventListener("click", () => void callMe("jwt"));
  document.getElementById("sign-out")?.addEventListener("click", async () => {
    await fetch(`${AUTH}/api/auth/sign-out`, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    await showSession();
  });

  // One listener covers every flow — the host app never has to know which
  // of password / magic link / OTP / MFA just finished.
  document.addEventListener("auth-success", () => void showSession());

  void showSession();
})();
