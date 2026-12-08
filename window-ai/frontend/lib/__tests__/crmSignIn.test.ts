import { createHmac } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/utils/supabase/middleware", () => ({ updateSession: async () => NextResponse.next() }));

import { GET as proxy } from "@/app/api/[...path]/route";
import { createSession, ownPath, readPass, readSession, SESSION_SECONDS } from "@/lib/crmSignIn";
import { middleware } from "@/middleware";

const KEY = "example-shared-key-0123456789";
const STATE = "abcdefghijklmnopqrstuv";
const TOOL = "https://tool.example.test";
const USER = "22222222-2222-4222-8222-222222222222";
// Made by the CRM's signEstimatingToolPass (tests/unit/estimating-tool-sign-in.test.ts there): change both together.
const CRM_PASS = "eyJzdWIiOiIyMjIyMjIyMi0yMjIyLTQyMjItODIyMi0yMjIyMjIyMjIyMjIiLCJzdGF0ZSI6ImFiY2RlZmdoaWprbG1ub3BxcnN0dXYiLCJ0byI6Ii9wcm9qZWN0cy9wMSIsImV4cCI6MTc5Njc1Mjg2MH0.kf8v9xvilgGQcg5GnU3LUEOnSnJjyMRB-JuW8jvFut8";
const ISSUED = new Date("2026-12-08T18:00:00Z");

function makePass(claims: object, key = KEY) {
  const body = Buffer.from(JSON.stringify({ sub: USER, state: STATE, to: "/projects/p1", exp: ISSUED.getTime() / 1000 + 60, ...claims })).toString("base64url");
  return `${body}.${createHmac("sha256", key).update(`betterview.estimating-tool-pass.v1.${body}`).digest("base64url")}`;
}
const cookies = (values: Record<string, string>) => Object.entries(values).map(([name, value]) => `${name}=${value}`).join("; ");
const visit = (path: string, headers: Record<string, string> = {}, method = "GET") =>
  middleware(new NextRequest(`${TOOL}${path}`, { method, headers: { "sec-fetch-mode": "navigate", accept: "text/html", ...headers } }));
const passedOn = (response: Response) => response.headers.get("x-middleware-next") === "1";

beforeEach(() => {
  vi.useFakeTimers({ now: ISSUED, toFake: ["Date"] });
  vi.stubEnv("REQUIRE_CRM_SIGN_IN", "true");
  vi.stubEnv("API_ACCESS_TOKEN", KEY);
  vi.stubEnv("NEXT_PUBLIC_CRM_URL", "https://crm.example.test/");
  vi.stubEnv("ESTIMATOR_ACCESS_PASSWORD", "");
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.useRealTimers(); });

describe("with the lock on", () => {
  it("sends a visitor to the CRM with a state it remembers, and back to the same page", async () => {
    const response = await visit("/doors?projectId=p1&editDoors=1");
    expect(response.status).toBe(307);
    const target = new URL(response.headers.get("location")!);
    expect(target.origin + target.pathname).toBe("https://crm.example.test/estimating-tool");
    expect(target.searchParams.get("to")).toBe("/doors?projectId=p1&editDoors=1");
    const state = response.cookies.get("bv_tool_sign_in")!;
    expect(state).toMatchObject({ value: target.searchParams.get("state"), httpOnly: true, secure: true, sameSite: "lax" });
    expect(state.value).toMatch(/^[A-Za-z0-9_-]{32}$/);
    // A second tab signing in at the same time keeps the first tab's state.
    const second = await visit("/projects", { cookie: cookies({ bv_tool_sign_in: state.value }) });
    expect(new URL(second.headers.get("location")!).searchParams.get("state")).toBe(state.value);
  });

  it("answers a page's own requests with a message instead of a redirect", async () => {
    for (const [path, headers, method] of [["/api/customer-estimates", { "sec-fetch-mode": "cors" }, "GET"], ["/api/customer-estimates/p1", {}, "PUT"], ["/projects", { "sec-fetch-mode": "cors", rsc: "1" }, "GET"], ["/api/customer-estimates", { "sec-fetch-mode": "", accept: "*/*" }, "GET"]] as const) {
      const response = await visit(path, headers as Record<string, string>, method);
      expect(response.status, path).toBe(401);
      expect((await response.json()).detail).toMatch(/sign-in has ended/);
    }
  });

  it("accepts the CRM's pass once, in the browser that asked, and starts a 12-hour session", async () => {
    const response = await visit(`/crm-sign-in?pass=${CRM_PASS}`, { cookie: cookies({ bv_tool_sign_in: STATE }) });
    expect(response.headers.get("location")).toBe(`${TOOL}/projects/p1`);
    expect(response.cookies.get("bv_tool_sign_in")).toMatchObject({ value: "", maxAge: 0 });
    const session = response.cookies.get("bv_tool_session")!;
    expect(session).toMatchObject({ httpOnly: true, secure: true, sameSite: "lax", maxAge: 12 * 60 * 60 });
    expect(await readSession(session.value)).toEqual({ sub: USER, exp: ISSUED.getTime() / 1000 + SESSION_SECONDS });

    expect(passedOn(await visit("/projects/p1", { cookie: cookies({ bv_tool_session: session.value }) }))).toBe(true);
    expect(passedOn(await visit("/api/customer-estimates", { "sec-fetch-mode": "cors", cookie: cookies({ bv_tool_session: session.value }) }))).toBe(true);
    vi.setSystemTime(ISSUED.getTime() + (SESSION_SECONDS + 1) * 1000);
    expect((await visit("/projects/p1", { cookie: cookies({ bv_tool_session: session.value }) })).headers.get("location")).toContain("crm.example.test");
  });

  it("refuses a copied, expired or forged pass without looping", async () => {
    const copied = await visit(`/crm-sign-in?pass=${CRM_PASS}`);
    const otherBrowser = await visit(`/crm-sign-in?pass=${CRM_PASS}`, { cookie: cookies({ bv_tool_sign_in: "zzzzzzzzzzzzzzzzzzzzzz" }) });
    const forged = await visit(`/crm-sign-in?pass=${makePass({}, "another-key-entirely-0123456789")}`, { cookie: cookies({ bv_tool_sign_in: STATE }) });
    const nothing = await visit("/crm-sign-in", { cookie: cookies({ bv_tool_sign_in: STATE }) });
    vi.setSystemTime(ISSUED.getTime() + 61_000);
    const expired = await visit(`/crm-sign-in?pass=${CRM_PASS}`, { cookie: cookies({ bv_tool_sign_in: STATE }) });
    for (const response of [copied, otherBrowser, forged, nothing, expired]) {
      expect(response.status).toBe(403);
      expect(response.headers.get("location")).toBeNull();
      expect(response.cookies.get("bv_tool_session")).toBeUndefined();
    }
    expect(await forged.text()).toMatch(/are not the same/);
    expect(await expired.text()).toContain('href="/projects/p1"');
  });

  it("carries on when another tab already signed this browser in", async () => {
    const response = await visit(`/crm-sign-in?pass=${CRM_PASS}`, { cookie: cookies({ bv_tool_session: await createSession(USER) }) });
    expect(response.headers.get("location")).toBe(`${TOOL}/projects/p1`);
  });

  it("doesn't take a pass as a session, or a session signed with another key", async () => {
    expect(await readSession(CRM_PASS)).toBeNull();
    expect(await readPass(await createSession(USER))).toBeNull();
    expect(await readSession(await createSession(USER, "another-key-entirely-0123456789"))).toBeNull();
    expect(await readSession(undefined)).toBeNull();
    const [body, mac] = (await createSession(USER)).split(".");
    const longer = Buffer.from(JSON.stringify({ sub: USER, exp: 9_999_999_999 })).toString("base64url");
    expect(await readSession(`${longer}.${mac}`)).toBeNull();
    expect(await readSession(`${body}.${mac}.x`)).toBeNull();
  });

  it("stays open for customers' estimate links, the health check and the CRM's own calls", async () => {
    for (const path of ["/estimate/abc", "/api/public/estimates/abc", "/health"]) expect(passedOn(await visit(path)), path).toBe(true);
    expect(passedOn(await visit("/api/customer-estimates", { authorization: `Bearer ${KEY}` }))).toBe(true);
    expect((await visit("/api/customer-estimates", { authorization: "Bearer wrong", "sec-fetch-mode": "cors" })).status).toBe(401);
  });

  it("no longer takes the shared password", async () => {
    vi.stubEnv("ESTIMATOR_ACCESS_PASSWORD", "secret");
    expect((await visit("/projects", { authorization: `Basic ${btoa("x:secret")}` })).headers.get("location")).toContain("crm.example.test");
  });

  it("shuts, and says what is missing, when a setting isn't there", async () => {
    vi.stubEnv("NEXT_PUBLIC_CRM_URL", "");
    const noCrm = await visit("/projects");
    expect([noCrm.status, await noCrm.text()]).toEqual([503, expect.stringContaining("NEXT_PUBLIC_CRM_URL")]);
    vi.stubEnv("NEXT_PUBLIC_CRM_URL", "https://crm.example.test");
    vi.stubEnv("API_ACCESS_TOKEN", "");
    const noKey = await visit("/projects", { cookie: cookies({ bv_tool_session: await createSession(USER, KEY) }) });
    expect([noKey.status, await noKey.text()]).toEqual([503, expect.stringContaining("API_ACCESS_TOKEN")]);
  });
});

describe("with the lock off", () => {
  beforeEach(() => vi.stubEnv("REQUIRE_CRM_SIGN_IN", ""));

  it("works as before: open, or behind the shared password", async () => {
    expect(passedOn(await visit("/projects"))).toBe(true);
    vi.stubEnv("ESTIMATOR_ACCESS_PASSWORD", "secret");
    const asked = await visit("/projects");
    expect([asked.status, asked.headers.get("www-authenticate")]).toEqual([401, expect.stringContaining("Basic")]);
    expect(passedOn(await visit("/projects", { authorization: `Basic ${btoa("x:secret")}` }))).toBe(true);
  });

  it("still runs the round trip on the ready page", async () => {
    const start = await visit("/crm-sign-in/ready");
    expect(new URL(start.headers.get("location")!).searchParams.get("to")).toBe("/crm-sign-in/ready");
    const back = await visit(`/crm-sign-in?pass=${makePass({ to: "/crm-sign-in/ready" })}`, { cookie: cookies({ bv_tool_sign_in: STATE }) });
    expect(back.headers.get("location")).toBe(`${TOOL}/crm-sign-in/ready`);
    const ready = await visit("/crm-sign-in/ready", { cookie: cookies({ bv_tool_session: back.cookies.get("bv_tool_session")!.value }) });
    expect([ready.status, await ready.text()]).toEqual([200, expect.stringContaining("The lock is still off")]);
  });
});

it("only ever returns to a page of its own", () => {
  for (const bad of ["https://evil.test", "//evil.test", "/.//evil.test", "/x/..//evil.test", `/${String.fromCharCode(92)}evil.test`, "projects", "", "/crm-sign-in?pass=x"]) expect(ownPath(bad), bad).toBe("/");
  expect(ownPath("/projects/p1/measure?x=1")).toBe("/projects/p1/measure?x=1");
});

describe("the API proxy", () => {
  const call = (path: string[], headers: Record<string, string> = {}) => proxy(new NextRequest(`${TOOL}/api/x`, { headers }), { params: { path } });

  it("checks again before adding the API token", async () => {
    const upstream = vi.fn(async (..._args: unknown[]) => Response.json([]));
    vi.stubGlobal("fetch", upstream);
    expect((await call(["customer-estimates"])).status).toBe(401);
    expect((await call(["public", "..", "customer-estimates"])).status).toBe(404);
    expect((await call(["public", "../customer-estimates"])).status).toBe(404);
    expect(upstream).not.toHaveBeenCalled();
    expect((await call(["customer-estimates"], { cookie: cookies({ bv_tool_session: await createSession(USER) }) })).status).toBe(200);
    expect((await call(["public", "estimates", "abc"])).status).toBe(200);
    expect((await call(["customer-estimates"], { authorization: `Bearer ${KEY}` })).status).toBe(200);
    expect(upstream).toHaveBeenCalledTimes(3);
  });
});
