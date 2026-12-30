import "/auth-ui.js";

// Go (htmx) demo bootstrap — all server state flows through htmx fragments:
//   - `#state` polls `GET /session-state` on load and on `auth-success`
//     (fired by the Web Component); the returned fragment carries
//     `data-signed-in` / `data-email`, and `showSession` below toggles the
//     widget vs. the protected-API panel.
//   - "Call …" buttons are `hx-get` against `/me-fragment`, which verifies
//     the session/JWT server-side and swaps formatted JSON into `#me-out`.
//   - Sign-out is an `hx-post` to `/auth/sign-out` (proxied to the auth
//     server, Set-Cookie forwarded), swapping a signed-out fragment.
//
// This file only owns the theme toggle + panel visibility.
(() => {
  const signIn = document.getElementById("sign-in");
  const panel = document.getElementById("me-panel");
  const out = document.getElementById("me-out");

  /* Light / dark ------------------------------------------------------- */
  const toggle = document.querySelector("[data-theme-toggle]");
  const darkQuery = window.matchMedia("(prefers-color-scheme: dark)");

  function applyTheme(scheme) {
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
    if (toggle) {
      toggle.dataset.state = effective;
      toggle.setAttribute(
        "aria-label",
        `Switch to ${effective === "dark" ? "light" : "dark"} mode`,
      );
    }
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

  /* Panel visibility from the htmx session-state fragment -------------- */
  function showSession(fragment) {
    const marker = fragment?.querySelector?.("[data-signed-in]");
    if (!marker || marker.dataset.signedIn !== "true") {
      signIn?.classList.remove("hidden");
      panel?.classList.add("hidden");
      return;
    }
    signIn?.classList.add("hidden");
    panel?.classList.remove("hidden");
    if (out) {
      out.textContent =
        `signed in as ${marker.dataset.email} (${marker.dataset.id})\n\nPick a call below.`;
    }
  }

  document.body.addEventListener("htmx:afterSwap", (event) => {
    if (event.detail?.target?.id === "state") showSession(event.detail.target);
  });

  // Initial state comes from the `load` trigger on #state; also handle the
  // case where htmx already swapped before this listener attached.
  showSession(document.getElementById("state"));
})();
