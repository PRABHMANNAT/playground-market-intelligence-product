import type { SearchSnapshot } from "./contracts"

export function searchEvents(request: Request, read: () => Promise<SearchSnapshot>) {
  const encoder = new TextEncoder()
  let timer: ReturnType<typeof setTimeout> | undefined
  let stopped = false
  let end: (() => void) | undefined
  const cleanup = () => {
    stopped = true
    clearTimeout(timer)
    request.signal.removeEventListener("abort", abort)
  }
  const abort = () => { cleanup(); end?.() }
  const stream = new ReadableStream({
    start(controller) {
      end = () => { controller.close(); end = undefined }
      const started = Date.now()
      let previous = ""
      request.signal.addEventListener("abort", abort, { once: true })
      if (request.signal.aborted) { abort(); return }
      const poll = async () => {
        if (stopped) return
        try {
          const data = await read()
          if (stopped) return
          const json = JSON.stringify(data)
          controller.enqueue(encoder.encode(json !== previous ? "data: " + json + "\n\n" : ": pending\n\n"))
          previous = json
          if (!data.job || !["queued", "running"].includes(data.job.state) || Date.now() - started > 24000) {
            cleanup(); end?.(); return
          }
          timer = setTimeout(poll, 3000)
        } catch { if (!stopped) { cleanup(); end?.() } }
      }
      void poll()
    },
    cancel() { cleanup(); end = undefined },
  })
  return new Response(stream, { headers: {
    "Content-Type": "text/event-stream", "Cache-Control": "private, no-store, no-transform", "X-Accel-Buffering": "no",
  } })
}
