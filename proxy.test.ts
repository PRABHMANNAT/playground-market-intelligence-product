import { beforeAll, expect, it, vi } from "vitest"
vi.hoisted(async () => {
  const { AsyncLocalStorage } = await import("node:async_hooks")
  Object.assign(globalThis, { AsyncLocalStorage })
})
import { NextRequest } from "next/server"
vi.mock("@/lib/auth", () => ({ getRole: () => "student", homePathForRole: () => "/tester" }))
vi.mock("@/lib/supabase/config", () => ({ isSupabaseConfigured: () => true, getSupabaseEnv: () => ({ url: "https://example.org", anonKey: "test" }) }))
vi.mock("@supabase/ssr", () => ({ createServerClient: () => ({ auth: { getUser: async () => ({ data: { user: null } }) } }) }))
import { config, proxy } from "./proxy"
let matches: typeof import("next/experimental/testing/server")["unstable_doesMiddlewareMatch"]
beforeAll(async () => { ({ unstable_doesMiddlewareMatch: matches } = await import("next/experimental/testing/server")) })
it.each(["/founder", "/founder/operations/sherlock", "/tester", "/settings/profile", "/settings/legacy", "/student/notes", "/recruiter/directory", "/analyse-profile", "/candidates", "/chat", "/compare", "/interview-pack/id", "/interviews", "/job", "/job-brief", "/pm/analysis", "/results"])("retains proxy coverage for %s", url => {
  expect(matches({ config, nextConfig: {}, url })).toBe(true)
})
it.each(["/", "/api/playground/sherlock/context", "/auth/google", "/auth/callback", "/_next/static/app.js", "/fonts/font.woff2", "/resume.pdf", "/data.json", "/shared/test", "/demo/jobpitch", "/login"])("skips unnecessary proxy work for %s", url => {
  expect(matches({ config, nextConfig: {}, url })).toBe(false)
})
it("still redirects unauthenticated legacy tools", async () => {
  const response = await proxy(new NextRequest("https://example.org/pm/analysis"))
  expect(response.status).toBe(307)
  expect(response.headers.get("location")).toContain("/student/login?")
})
