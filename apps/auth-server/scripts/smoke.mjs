/**
 * Ad-hoc smoke test for every auth flow (run manually during development):
 *   node scripts/smoke.mjs
 * Not part of the Playwright suite — that lives in `tests/e2e`.
 */
import crypto from "node:crypto";

const B = process.env.AUTH_URL ?? "http://localhost:3000";
const H = { "Content-Type": "application/json", Origin: B };

const jar = new Map();
function cookieHeader() {
  return [...jar.entries()].map(([k, v]) => `${k}=${v}`).join("; ");
}
async function call(path, { method = "GET", body, useJar = true } = {}) {
  const res = await fetch(B + path, {
    method,
    headers: { ...H, ...(useJar ? { Cookie: cookieHeader() } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    redirect: "manual",
  });
  for (const c of res.headers.getSetCookie?.() ?? []) {
    const [pair] = c.split(";");
    const idx = pair.indexOf("=");
    jar.set(pair.slice(0, idx).trim(), pair.slice(idx + 1).trim());
  }
  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    json = text;
  }
  return { status: res.status, json, headers: res.headers };
}
async function lastToken(identifier) {
  const res = await fetch(
    `${B}/api/dev/last-token?identifier=${encodeURIComponent(identifier)}`,
  );
  if (!res.ok) throw new Error(`no token for ${identifier}: ${res.status}`);
  return res.json();
}
/** RFC 4648 base32 — `otpauth://` secrets are base32, not base64. */
function base32Decode(input) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = 0;
  let value = 0;
  const bytes = [];
  for (const ch of input.replace(/=+$/, "").toUpperCase()) {
    const idx = alphabet.indexOf(ch);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

/** RFC 6238 TOTP (SHA-1, 6 digits, 30s step) — matches Better Auth's totp. */
function totp(secret) {
  const key = base32Decode(secret);
  const counter = Math.floor(Date.now() / 1000 / 30);
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(counter));
  const h = crypto.createHmac("sha1", key).update(buf).digest();
  const o = h[19] & 0xf;
  const c =
    ((h[o] & 0x7f) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
  return String(c % 1000000).padStart(6, "0");
}

const email = `smoke-${Date.now()}@example.com`;
const password = "password123";
const assert = (cond, msg) => {
  if (!cond) throw new Error(`ASSERT FAILED: ${msg}`);
  console.log(`  ok  ${msg}`);
};

console.log("1) sign-up");
let r = await call("/api/auth/sign-up/email", {
  method: "POST",
  body: { email, password, name: "Smoke" },
});
assert(r.status === 200, `sign-up ${r.status}`);
let t = await lastToken(email);
assert(t.type === "email-verification", `verification email queued (${t.type})`);
r = await call(
  `/api/auth/verify-email?token=${encodeURIComponent(t.token)}&callbackURL=${encodeURIComponent("/")}`,
);
assert(r.status === 200 || r.status === 302, `verify-email ${r.status}`);

console.log("2) sign-in + session + jwt");
r = await call("/api/auth/sign-in/email", {
  method: "POST",
  body: { email, password },
});
assert(r.status === 200, `sign-in ${r.status}`);
r = await call("/api/auth/get-session");
assert(r.status === 200 && r.json?.session, "get-session returns session");
const jwtRes = await call("/api/auth/token");
assert(typeof jwtRes.json?.token === "string", "jwt issued via /api/auth/token");
const jwks = await fetch(`${B}/.well-known/jwks.json`).then((x) => x.json());
assert(Array.isArray(jwks.keys) && jwks.keys.length > 0, "jwks published");

console.log("3) forgot / reset password");
r = await call("/api/auth/request-password-reset", {
  method: "POST",
  body: { email, redirectTo: "/demo" },
});
assert(r.status === 200, `request-password-reset ${r.status}`);
t = await lastToken(email);
assert(t.type === "password-reset", `reset link stored (${t.type})`);
r = await call("/api/auth/reset-password", {
  method: "POST",
  body: { newPassword: "newpassword123", token: t.token },
});
assert(r.status === 200, `reset-password ${r.status}`);
jar.clear();
r = await call("/api/auth/sign-in/email", {
  method: "POST",
  body: { email, password: "newpassword123" },
  useJar: false,
});
assert(r.status === 200, `sign-in with new password ${r.status}`);

console.log("4) magic link");
r = await call("/api/auth/sign-in/magic-link", {
  method: "POST",
  body: { email, callbackURL: "/demo" },
});
assert(r.status === 200, `magic-link request ${r.status}`);
t = await lastToken(email);
assert(t.type === "magic-link" && t.url, "magic link stored");
jar.clear();
r = await call(new URL(t.url).pathname + new URL(t.url).search);
assert(r.status === 302, `magic-link verify ${r.status}`);
r = await call("/api/auth/get-session");
assert(r.json?.session, "session after magic link");

console.log("5) email OTP");
r = await call("/api/auth/email-otp/send-verification-otp", {
  method: "POST",
  body: { email, type: "sign-in" },
});
assert(r.status === 200, `send email otp ${r.status}`);
t = await lastToken(email);
assert(t.type === "email-otp", `email otp stored (${t.type})`);
jar.clear();
r = await call("/api/auth/sign-in/email-otp", {
  method: "POST",
  body: { email, otp: t.token },
});
assert(r.status === 200, `sign-in with email otp ${r.status}`);

console.log("6) phone OTP");
const phone = "+15550001111";
r = await call("/api/auth/phone-number/send-otp", {
  method: "POST",
  body: { phoneNumber: phone },
});
assert(r.status === 200, `send phone otp ${r.status}`);
t = await lastToken(phone);
assert(t.type === "phone-otp", `phone otp stored (${t.type})`);
jar.clear();
r = await call("/api/auth/phone-number/verify", {
  method: "POST",
  body: { phoneNumber: phone, code: t.token },
});
assert(r.status === 200, `phone verify ${r.status}`);

console.log("7) MFA (TOTP)");
jar.clear();
r = await call("/api/auth/sign-in/email", {
  method: "POST",
  body: { email, password: "newpassword123" },
});
assert(r.status === 200, `sign-in before enabling mfa ${r.status}`);
r = await call("/api/auth/two-factor/enable", {
  method: "POST",
  body: { method: "totp", password: "newpassword123" },
});
assert(r.status === 200 && r.json?.totpURI, `enable totp ${r.status}`);
const secret = decodeURIComponent(r.json.totpURI)
  .split("secret=")[1]
  .split("&")[0];
r = await call("/api/auth/two-factor/verify-totp", {
  method: "POST",
  body: { code: totp(secret) },
});
assert(r.status === 200, `verify totp on enable ${r.status}`);
jar.clear();
r = await call("/api/auth/sign-in/email", {
  method: "POST",
  body: { email, password: "newpassword123" },
});
assert(r.json?.twoFactorRedirect === true, "sign-in demands 2FA challenge");
r = await call("/api/auth/two-factor/verify-totp", {
  method: "POST",
  body: { code: totp(secret) },
});
assert(r.status === 200, `2fa challenge solved ${r.status}`);
r = await call("/api/auth/get-session");
assert(r.json?.session, "session after 2FA");

console.log("8) sign-out");
r = await call("/api/auth/sign-out", { method: "POST", body: {} });
assert(r.status === 200, `sign-out ${r.status}`);
r = await call("/api/auth/get-session");
assert(!r.json?.session, "session cleared after sign-out");

console.log("\nALL SMOKE CHECKS PASSED");
