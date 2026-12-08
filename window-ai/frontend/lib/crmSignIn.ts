/**
 * Signing in to the estimating tool with a Better View CRM sign-in.
 *
 * Someone without a session is sent to the CRM (/estimating-tool) with a random
 * `state`, also kept in a cookie here. The CRM checks who they are and sends them
 * to /crm-sign-in with a pass signed with the key both apps share
 * (API_ACCESS_TOKEN here, ESTIMATOR_API_TOKEN there). A pass lasts a minute and
 * works only in the browser holding its state, which is then cleared. The session
 * cookie that replaces it is signed with the same key and ends after
 * SESSION_SECONDS, so someone removed from the CRM is out by the next day.
 *
 * REQUIRE_CRM_SIGN_IN=true turns the lock on. /crm-sign-in/ready runs the whole
 * round trip while it is still off, to prove the two keys match first.
 *
 * The CRM's half is src/domain/estimating-tool-pass.ts there. The format, the
 * label and the example in both repos' tests must stay the same.
 *
 * Web Crypto only: the middleware runs on the Edge runtime.
 */

export const SIGN_IN_PATH = "/crm-sign-in";
export const READY_PATH = "/crm-sign-in/ready";
export const SESSION_COOKIE = "bv_tool_session";
export const STATE_COOKIE = "bv_tool_sign_in";
export const SESSION_SECONDS = 12 * 60 * 60;
export const STATE_SECONDS = 15 * 60;
export const SIGNED_OUT_MESSAGE = "Your sign-in has ended. Keep this page open, open the estimating tool from the CRM in a new tab, then try again here.";

const PASS_LABEL = "betterview.estimating-tool-pass.v1.";
const SESSION_LABEL = "betterview.estimating-tool-session.v1.";
const STATE_PATTERN = /^[A-Za-z0-9_-]{22,64}$/;

export type Pass = { sub: string; state: string; to: string; exp: number };
export type Session = { sub: string; exp: number };

export function crmSignInRequired() {
  return process.env.REQUIRE_CRM_SIGN_IN?.trim().toLowerCase() === "true";
}

/** The key shared with the CRM and the API; "" when it is missing or too short to sign with. */
export function sharedKey() {
  const key = process.env.API_ACCESS_TOKEN?.trim() ?? "";
  return key.length >= 16 ? key : "";
}

export function crmUrl() {
  return (process.env.NEXT_PUBLIC_CRM_URL || "").trim().replace(/\/+$/, "");
}

function toBase64Url(bytes: Uint8Array) {
  return btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join("")).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(value: string) {
  return Uint8Array.from(atob(value.replace(/-/g, "+").replace(/_/g, "/")), (char) => char.charCodeAt(0));
}

function hmacKey(key: string) {
  return crypto.subtle.importKey("raw", new TextEncoder().encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

async function sign(label: string, claims: object, key: string) {
  const body = toBase64Url(new TextEncoder().encode(JSON.stringify(claims)));
  const mac = await crypto.subtle.sign("HMAC", await hmacKey(key), new TextEncoder().encode(label + body));
  return `${body}.${toBase64Url(new Uint8Array(mac))}`;
}

/** The signed claims, expired or not; null when the signature isn't ours. */
async function verify(label: string, value: string | null | undefined, key: string): Promise<Record<string, unknown> | null> {
  const [body, mac, extra] = (value ?? "").split(".");
  if (!key || !body || !mac || extra !== undefined) return null;
  try {
    // subtle.verify compares in constant time.
    if (!await crypto.subtle.verify("HMAC", await hmacKey(key), fromBase64Url(mac), new TextEncoder().encode(label + body))) return null;
    return JSON.parse(new TextDecoder().decode(fromBase64Url(body))) as Record<string, unknown>;
  } catch {
    return null;
  }
}

const current = (exp: unknown, now: number) => typeof exp === "number" && exp * 1000 > now;

export async function readPass(value: string | null, key = sharedKey(), now = Date.now()): Promise<{ pass: Pass; expired: boolean } | null> {
  const claims = await verify(PASS_LABEL, value, key);
  if (!claims || typeof claims.sub !== "string" || typeof claims.state !== "string" || typeof claims.to !== "string" || typeof claims.exp !== "number") return null;
  return { pass: { sub: claims.sub, state: claims.state, to: ownPath(claims.to), exp: claims.exp }, expired: !current(claims.exp, now) };
}

export function createSession(sub: string, key = sharedKey(), now = Date.now()) {
  return sign(SESSION_LABEL, { sub, exp: Math.floor(now / 1000) + SESSION_SECONDS } satisfies Session, key);
}

export async function readSession(value: string | null | undefined, key = sharedKey(), now = Date.now()): Promise<Session | null> {
  const claims = await verify(SESSION_LABEL, value, key);
  return claims && typeof claims.sub === "string" && current(claims.exp, now) ? { sub: claims.sub, exp: claims.exp as number } : null;
}

/** The state already waiting in this browser (two tabs signing in share it), or a new one. */
export function signInState(existing: string | undefined) {
  return existing && STATE_PATTERN.test(existing) ? existing : toBase64Url(crypto.getRandomValues(new Uint8Array(24)));
}

/** A path on this site, or "/" for anything that could lead elsewhere. */
export function ownPath(value: string) {
  if (!value.startsWith("/")) return "/";
  const base = "https://tool.invalid";
  try {
    const url = new URL(value, base);
    // "/.//elsewhere" resolves to "//elsewhere", which a browser reads as another site.
    return url.origin === base && !url.pathname.startsWith("//") && url.pathname !== SIGN_IN_PATH ? `${url.pathname}${url.search}` : "/";
  } catch {
    return "/";
  }
}

function safeEqual(left: string, right: string) {
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index += 1) difference |= left.charCodeAt(index) ^ right.charCodeAt(index);
  return difference === 0;
}

/**
 * Whether a request may use the estimating tool. Checked by the middleware for
 * every page and API call, and again where the API token is added.
 */
export async function hasAccess(authorization: string | null, sessionCookie: string | undefined) {
  const [scheme = "", value = ""] = (authorization ?? "").split(" ");
  const token = process.env.API_ACCESS_TOKEN?.trim();
  if (token && scheme.toLowerCase() === "bearer" && safeEqual(value.trim(), token)) return true;
  // With the CRM sign-in on, the shared password no longer opens anything.
  if (crmSignInRequired()) return (await readSession(sessionCookie)) !== null;
  const password = process.env.ESTIMATOR_ACCESS_PASSWORD;
  if (!password) return true;
  if (scheme.toLowerCase() !== "basic") return false;
  try {
    const decoded = atob(value.trim());
    return safeEqual(decoded.slice(decoded.indexOf(":") + 1), password);
  } catch {
    return false;
  }
}
