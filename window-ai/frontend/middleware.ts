import { NextResponse, type NextRequest } from "next/server";
import { createSession, crmSignInRequired, crmUrl, hasAccess, ownPath, readPass, readSession, READY_PATH, SESSION_COOKIE, SESSION_SECONDS, sharedKey, SIGN_IN_PATH, SIGNED_OUT_MESSAGE, signInState, STATE_COOKIE, STATE_SECONDS } from "@/lib/crmSignIn";
import { updateSession } from "@/utils/supabase/middleware";

/**
 * Access control for the estimating tool (the API side is api/security.py):
 *  - REQUIRE_CRM_SIGN_IN=true: people come in with their Better View CRM sign-in
 *    (lib/crmSignIn.ts); anyone else is sent to the CRM first;
 *  - ESTIMATOR_ACCESS_PASSWORD: the older shared password (the browser's prompt,
 *    any user name), used only while the CRM sign-in is off;
 *  - API_ACCESS_TOKEN: server-to-server callers (the Better View CRM) send it as
 *    a Bearer token instead. app/api/[...path]/route.ts forwards /api requests
 *    to the backend and adds the token there, so browsers never hold it.
 * With neither of the first two set the website is open to anyone.
 */

/** Customer estimate links carry an unguessable token (api/routes/public.py). */
function isCustomerPortal(pathname: string) {
  return pathname.startsWith("/estimate/") || pathname.startsWith("/api/public/");
}

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;
  if (pathname === "/health") return NextResponse.next();
  if (pathname === SIGN_IN_PATH) return finishSignIn(request);
  if (pathname === READY_PATH) return showReady(request);
  if (!isCustomerPortal(pathname) && !await hasAccess(request.headers.get("authorization"), request.cookies.get(SESSION_COOKIE)?.value)) {
    if (crmSignInRequired()) return isNavigation(request) ? startSignIn(request) : signedOut();
    return new NextResponse("Sign in to the Better View estimating tool.", {
      status: 401,
      headers: { "WWW-Authenticate": 'Basic realm="Better View estimating", charset="UTF-8"', "Cache-Control": "no-store" },
    });
  }
  if (pathname.startsWith("/api/")) return NextResponse.next();
  return updateSession(request);
}

/** Someone opening an address, not a page's own request: only those can go through the CRM and back. */
function isNavigation(request: NextRequest) {
  if (request.method !== "GET") return false;
  const mode = request.headers.get("sec-fetch-mode");
  return mode ? mode === "navigate" : (request.headers.get("accept") ?? "").includes("text/html");
}

function signedOut() {
  return NextResponse.json({ detail: SIGNED_OUT_MESSAGE }, { status: 401, headers: { "Cache-Control": "no-store" } });
}

const cookie = (request: NextRequest, maxAge: number) => ({ httpOnly: true, sameSite: "lax" as const, secure: request.nextUrl.protocol === "https:", path: "/", maxAge });

/** To the CRM, which sends them back to this same address. A redirect keeps the part after "#". */
function startSignIn(request: NextRequest) {
  const crm = crmUrl();
  if (!crm || !sharedKey()) {
    return message(`The sign-in isn't set up: ${crm ? "API_ACCESS_TOKEN" : "NEXT_PUBLIC_CRM_URL"} is missing in the estimating tool's settings on Vercel.`, 503);
  }
  const state = signInState(request.cookies.get(STATE_COOKIE)?.value);
  const target = new URL(`${crm}/estimating-tool`);
  target.searchParams.set("state", state);
  target.searchParams.set("to", ownPath(`${request.nextUrl.pathname}${request.nextUrl.search}`));
  const response = NextResponse.redirect(target);
  response.headers.set("Cache-Control", "no-store");
  response.cookies.set(STATE_COOKIE, state, cookie(request, STATE_SECONDS));
  return response;
}

/** Back from the CRM with a pass. */
async function finishSignIn(request: NextRequest) {
  const read = await readPass(request.nextUrl.searchParams.get("pass"));
  const go = (path: string) => {
    const response = NextResponse.redirect(new URL(path, request.nextUrl.origin));
    response.headers.set("Cache-Control", "no-store");
    return response;
  };
  if (!read) {
    return message("The CRM's sign-in wasn't accepted. If this keeps happening, the CRM's ESTIMATOR_API_TOKEN and the estimating tool's API_ACCESS_TOKEN on Vercel are not the same.", 403, "/");
  }
  const { pass, expired } = read;
  if (!expired && pass.state === request.cookies.get(STATE_COOKIE)?.value) {
    const response = go(pass.to);
    response.cookies.set(SESSION_COOKIE, await createSession(pass.sub), cookie(request, SESSION_SECONDS));
    response.cookies.set(STATE_COOKIE, "", cookie(request, 0));
    return response;
  }
  // A second tab, or the Back button, after this browser already signed in.
  if (await readSession(request.cookies.get(SESSION_COOKIE)?.value)) return go(pass.to);
  // A page to click through rather than another round trip, so blocked cookies can't loop.
  return message("This sign-in link has expired or was already used.", 403, pass.to);
}

/** Runs the round trip even while the lock is off, and says whether it can be turned on. */
async function showReady(request: NextRequest) {
  if (!await readSession(request.cookies.get(SESSION_COOKIE)?.value)) return isNavigation(request) ? startSignIn(request) : signedOut();
  return message(crmSignInRequired()
    ? "The CRM sign-in works, and the lock is on."
    : "The CRM sign-in works. The lock is still off: set REQUIRE_CRM_SIGN_IN to true in the estimating tool's settings on Vercel and redeploy to turn it on.", 200, "/", "Open the estimating tool");
}

function message(text: string, status: number, link?: string, label = "Try again") {
  const escape = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
  return new NextResponse(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Better View estimating tool</title></head>`
    + `<body style="margin:0;min-height:100vh;display:grid;place-items:center;background:#f8fafc;color:#0f172a;font:16px/1.5 system-ui,sans-serif">`
    + `<main style="max-width:28rem;margin:1rem;padding:2rem;background:#fff;border:1px solid #e2e8f0;border-radius:12px"><h1 style="margin:0 0 .5rem;font-size:1.25rem">Better View estimating tool</h1>`
    + `<p style="margin:0 0 1.25rem">${escape(text)}</p>${link ? `<a href="${escape(link)}" style="color:#1d4ed8;font-weight:600">${escape(label)}</a>` : ""}</main></body></html>`,
    { status, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } },
  );
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|css|js|map)$).*)",
    // Every API address, whatever it ends in.
    "/api/:path*",
  ],
};
