import { beforeEach, describe, expect, it, vi } from "vitest"
import { NextRequest } from "next/server"

const mocks = vi.hoisted(() => ({ configured: true, oauth: vi.fn() }))
vi.mock("@/lib/supabase/config", () => ({ isSupabaseConfigured: () => mocks.configured }))
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ auth: { signInWithOAuth: mocks.oauth } }) }))
vi.mock("@/lib/playground/routes", async () => import("../../../lib/playground/routes"))

import { GET } from "./route"

beforeEach(() => {
  mocks.configured = true
  mocks.oauth.mockReset().mockResolvedValue({ data: { url: "https://auth.example.org/authorize?provider=google" }, error: null })
})

describe("Google entry from the marketing site", () => {
  it("starts Google on the product origin and preserves founder demo context", async () => {
    const next = "/founder/start?question=signup"
    const response = await GET(new NextRequest("https://app.example.org/auth/google?next=" + encodeURIComponent(next)))
    expect(response.headers.get("location")).toBe("https://auth.example.org/authorize?provider=google")
    expect(response.headers.get("cache-control")).toBe("no-store")
    expect(mocks.oauth).toHaveBeenCalledWith({
      provider: "google",
      options: {
        redirectTo: "https://app.example.org/auth/callback?next=" + encodeURIComponent(next),
        skipBrowserRedirect: true,
      },
    })
  })
  it.each(["https://evil.example", "//evil.example", "/\\evil.example", "/auth/google", "/student/login"])("rejects unsafe or looping return path %s", async next => {
    await GET(new NextRequest("https://app.example.org/auth/google?next=" + encodeURIComponent(next)))
    expect(mocks.oauth.mock.calls[0][0].options.redirectTo).toBe("https://app.example.org/auth/callback?next=%2Ffounder%2Fstart")
  })
  it("falls back to email login when Supabase is absent", async () => {
    mocks.configured = false
    const response = await GET(new NextRequest("https://app.example.org/auth/google"))
    const target = new URL(response.headers.get("location")!)
    expect(target.origin).toBe("https://app.example.org")
    expect(target.pathname).toBe("/student/login")
    expect(target.searchParams.get("error")).toBe("auth_callback_failed")
    expect(mocks.oauth).not.toHaveBeenCalled()
  })
  it.each(["provider", "network"])("recovers from %s failures without exposing provider errors", async failure => {
    if (failure === "network") mocks.oauth.mockRejectedValue(new Error("private provider detail"))
    else mocks.oauth.mockResolvedValue({ data: { url: null }, error: new Error("private provider detail") })
    const response = await GET(new NextRequest("https://app.example.org/auth/google?next=%2Ftester"))
    expect(response.headers.get("location")).toContain("workspace=tester")
    expect(response.headers.get("location")).not.toContain("private")
    expect(response.headers.get("cache-control")).toBe("no-store")
  })
})
