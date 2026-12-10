import { afterEach, expect, it, vi } from "vitest"
import { searchEvents } from "./events"
import type { SearchSnapshot } from "./contracts"
const active = { job: { id: "job", state: "running" }, messages: [], results: [] } as unknown as SearchSnapshot
afterEach(() => vi.useRealTimers())
it("stops polling immediately on disconnect", async () => {
  vi.useFakeTimers()
  const abort = new AbortController(), read = vi.fn().mockResolvedValue(active)
  const reader = searchEvents(new Request("https://example.org", { signal: abort.signal }), read).body!.getReader()
  await reader.read()
  abort.abort()
  await vi.advanceTimersByTimeAsync(30000)
  expect(read).toHaveBeenCalledTimes(1)
  expect((await reader.read()).done).toBe(true)
})
it("does not poll a completed search again", async () => {
  vi.useFakeTimers()
  const read = vi.fn().mockResolvedValue({ ...active, job: { ...active.job, state: "complete" } })
  const result = searchEvents(new Request("https://example.org"), read)
  expect(result.headers.get("Cache-Control")).toContain("private")
  expect(await result.text()).toContain('"complete"')
  await vi.advanceTimersByTimeAsync(30000)
  expect(read).toHaveBeenCalledTimes(1)
})
it("polls every three seconds and stops on cancellation", async () => {
  vi.useFakeTimers()
  const read = vi.fn().mockResolvedValue(active)
  const reader = searchEvents(new Request("https://example.org"), read).body!.getReader()
  await reader.read()
  await vi.advanceTimersByTimeAsync(2999)
  expect(read).toHaveBeenCalledTimes(1)
  await vi.advanceTimersByTimeAsync(1)
  expect(read).toHaveBeenCalledTimes(2)
  await reader.cancel()
  await vi.advanceTimersByTimeAsync(10000)
  expect(read).toHaveBeenCalledTimes(2)
})
