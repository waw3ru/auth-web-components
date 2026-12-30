/**
 * Lucide icon bridge.
 *
 * `lucide` ships icon *node arrays* (`[["path", { d: "…" }], …]`) which are
 * framework-agnostic. We render them into inline `<svg>` markup and hand the
 * string to Lit's `unsafeSVG` directive — the markup is built exclusively from
 * static library data, never from user input.
 */
import { html, type TemplateResult } from "lit";
import { unsafeSVG } from "lit/directives/unsafe-svg.js";
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Link2,
  Lock,
  Mail,
  ShieldCheck,
  Smartphone,
  Moon,
  Sparkles,
  Sun,
  User,
  LogOut,
  type IconNode,
} from "lucide";

/** Re-exported so consumers can render their own icons consistently. */
export type { IconNode };

/** Named icons used across the component set. */
export const icons = {
  alert: AlertCircle,
  arrowLeft: ArrowLeft,
  check: CheckCircle2,
  eye: Eye,
  eyeOff: EyeOff,
  key: KeyRound,
  link: Link2,
  lock: Lock,
  mail: Mail,
  shield: ShieldCheck,
  smartphone: Smartphone,
  moon: Moon,
  sparkles: Sparkles,
  sun: Sun,
  user: User,
  logout: LogOut,
} as const;

export type IconName = keyof typeof icons;

/**
 * Renders an icon node as an SVG template.
 *
 * @param name  key of {@link icons}
 * @param size  square size in pixels (default 18)
 */
export function icon(name: IconName, size = 18): ReturnType<typeof unsafeSVG> {
  const node = icons[name];
  const children = node
    .map(([tag, attrs]) => {
      const pairs = Object.entries(attrs)
        .map(([key, value]) => `${key}="${String(value)}"`)
        .join(" ");
      return `<${tag} ${pairs}></${tag}>`;
    })
    .join("");
  return unsafeSVG(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" ` +
      `viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" ` +
      `stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">` +
      `${children}</svg>`,
  );
}

/** Convenience: a spinner element used while a request is in flight. */
export function spinner(): TemplateResult {
  return html`<span class="spinner" role="status" aria-label="Loading"></span>`;
}
