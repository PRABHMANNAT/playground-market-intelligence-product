import { afterEach, expect, it, vi } from "vitest"
import { fetchUrlText } from "./url-fetch"
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })
it("cancels an oversized streaming body", async () => {
  const cancel = vi.fn()
  const body = new ReadableStream({ start(c) { c.enqueue(new Uint8Array(200001)) }, cancel })
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(body, { headers: { "Content-Type": "text/html" } })))
  expect(await fetchUrlText("https://example.org")).toEqual({ ok: false, error: "Content too large" })
  expect(cancel).toHaveBeenCalledOnce()
})
it("keeps the timeout active while the body stalls", async () => {
  vi.useFakeTimers()
  vi.stubGlobal("fetch", vi.fn().mockImplementation((_url, init) => Promise.resolve(new Response(new ReadableStream({
    start(c) { init.signal.addEventListener("abort", () => c.error(new DOMException("Aborted", "AbortError"))) },
  }), { headers: { "Content-Type": "text/html" } }))))
  const result = fetchUrlText("https://example.org")
  await vi.advanceTimersByTimeAsync(3001)
  expect(await result).toEqual({ ok: false, error: "Request timeout" })
})
it("blocks private redirects before fetching them", async () => {
  const fetch = vi.fn().mockResolvedValue(new Response(null, { status: 302, headers: { Location: "http://127.0.0.1/" } }))
  vi.stubGlobal("fetch", fetch)
  expect(await fetchUrlText("https://example.org")).toMatchObject({ ok: false })
  expect(fetch).toHaveBeenCalledOnce()
})
it("reads public text through a relative redirect", async () => {
  const fetch = vi.fn().mockResolvedValueOnce(new Response(null, { status: 302, headers: { Location: "/profile" } }))
    .mockResolvedValueOnce(new Response("<title>Profile</title><p>Public work</p>", { headers: { "Content-Type": "text/html" } }))
  vi.stubGlobal("fetch", fetch)
  expect(await fetchUrlText("https://example.org")).toMatchObject({ ok: true, title: "Profile", text: expect.stringContaining("Public work") })
  expect(fetch.mock.calls[1][0]).toBe("https://example.org/profile")
})
