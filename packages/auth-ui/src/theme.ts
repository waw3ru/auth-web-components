/**
 * Design tokens + shared styles for every auth Web Component.
 *
 * All colours, radii and fonts are CSS custom properties with sensible
 * fallbacks, so a host page can re-skin the components simply by setting
 * e.g. `--auth-primary` on `:root` — no rebuild required. When branding is
 * fetched from `/api/config/branding` the component copies those values onto
 * its own host style, which also overrides document-level defaults.
 *
 * The shared styles are compiled from `src/styles/main.scss` (SCSS) and
 * inlined via Vite's `?inline` query, so the bundle stays dependency-free.
 * Colour roles are Material Design 3 roles (`--md-*`); see `styles/`.
 */
import { unsafeCSS } from "lit";
import sharedStylesCss from "./styles/main.scss?inline";

export const sharedStyles = unsafeCSS(sharedStylesCss);

/** Fallback `--auth-*` tokens used when neither the document nor branding defines them. */
export const designTokens: Record<string, string> = {
  "--auth-primary": "#4f46e5",
  "--auth-primary-contrast": "#ffffff",
  "--auth-bg": "#0b1020",
  "--auth-surface": "#121a33",
  "--auth-text": "#e8ecf8",
  "--auth-muted": "#93a0c2",
  "--auth-border": "rgba(147, 160, 194, 0.28)",
  "--auth-radius": "14px",
  "--auth-error": "#f87171",
  "--auth-success": "#34d399",
  "--auth-font":
    "ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif",
};

/** Applies the default tokens to an element's inline style (non-destructively). */
export function applyDefaultTokens(host: HTMLElement): void {
  for (const [name, value] of Object.entries(designTokens)) {
    if (host.style.getPropertyValue(name) === "") {
      host.style.setProperty(name, value);
    }
  }
}
