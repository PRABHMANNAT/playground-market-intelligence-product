import { expect, it } from "vitest"
import { chunkText } from "../core"
it("bounds a document without line breaks before LLM retrieval", () => {
  const input = "A".repeat(20000)
  const chunks = chunkText(input, "resume")
  expect(chunks.every(chunk => chunk.text.length <= 800)).toBe(true)
  expect(chunks.map(chunk => chunk.text).join("")).toBe(input)
})
it("keeps short paragraphs and source metadata", () => {
  expect(chunkText("Hello world", "portfolio", "https://example.org")).toEqual([
    { id: "portfolio-chunk-0", text: "Hello world", source: "portfolio", url: "https://example.org" },
  ])
})
