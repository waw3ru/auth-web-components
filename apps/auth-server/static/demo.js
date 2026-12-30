// Auth-server demo playground bootstrap (separate file — no inline scripts).
// Mounts the view-switching logic, session readout and light/dark toggle.
import "/ui/auth-ui.js";

/* Light / dark --------------------------------------------------------- */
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

/* View switching ------------------------------------------------------- */
const params = new URLSearchParams(location.search);
const allowed = new Set(["sign-in", "forgot", "reset", "otp"]);
const view = allowed.has(params.get("view")) ? params.get("view") : "sign-in";

for (const el of document.querySelectorAll("[view-component]")) {
  const active = el.getAttribute("view-component") === view;
  el.classList.toggle("hidden", !active);
  el.toggleAttribute("hidden", !active);
}
document.title = document.title.replace(/ — .*$/, " — " + view);

const sessionBox = document.getElementById("demo-session");
const userLabel = document.getElementById("demo-user");

const widgets = () => [...document.querySelectorAll("[view-component]")];

function showSession(user) {
  if (!sessionBox || !userLabel) return;
  userLabel.textContent = [user.email, user.id].filter(Boolean).join(" · ");
  sessionBox.hidden = false;
  for (const el of widgets()) {
    el.classList.add("hidden");
    el.setAttribute("hidden", "");
  }
  document.body.dataset.signedIn = "true";
}

function remountSignIn() {
  const old = document.getElementById("sign-in");
  if (!old) return;
  const fresh = document.createElement("auth-sign-in");
  fresh.id = "sign-in";
  fresh.setAttribute("view-component", "sign-in");
  fresh.setAttribute("forgot-password-url", "/demo?view=forgot");
  fresh.setAttribute("redirect-to", "/demo?view=sign-in");
  fresh.setAttribute("theme", document.documentElement.dataset.theme ?? (darkQuery.matches ? "dark" : "light"));
  old.replaceWith(fresh);
}

function hideSession() {
  sessionBox.hidden = true;
  delete document.body.dataset.signedIn;
  remountSignIn();
  for (const el of widgets()) {
    const active = el.getAttribute("view-component") === view;
    el.classList.toggle("hidden", !active);
    el.toggleAttribute("hidden", !active);
  }
}

async function refreshSession() {
  const res = await fetch("/api/auth/get-session", { credentials: "include" });
  if (!res.ok) return false;
  const body = await res.json();
  if (!body?.user) return false;
  showSession(body.user);
  return true;
}

// Any component that finishes a flow re-checks the session — this is the
// whole integration contract: listen for "auth-success", then read state.
document.addEventListener("auth-success", () => void refreshSession());
document.addEventListener("auth-error", () => {});

document.getElementById("demo-sign-out")?.addEventListener("click", async () => {
  await fetch("/api/auth/sign-out", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: "{}",
  });
  hideSession();
});

void refreshSession();
