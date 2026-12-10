// Only keep a server stream alive while the workspace is visible.
export function visibleEvents(url: string, onMessage: (event: MessageEvent) => void, onSource: (source: EventSource | null) => void) {
  let source: EventSource | null = null
  function disconnect() { source?.close(); source = null; onSource(null) }
  function sync() {
    if (document.hidden) { disconnect(); return }
    if (source) return
    source = new EventSource(url)
    source.onmessage = onMessage
    onSource(source)
  }
  sync()
  document.addEventListener("visibilitychange", sync)
  return () => { document.removeEventListener("visibilitychange", sync); disconnect() }
}
