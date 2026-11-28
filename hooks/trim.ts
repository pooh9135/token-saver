export const LIMIT = 8000
const HEAD = 2500
const TAIL = 4500

/** The first and last parts of a long output, cut at line ends where one is near; null when it is short enough. */
export function trim(text: string, savedAt: string): string | null {
  if (text.length <= LIMIT) return null
  const headEnd = text.lastIndexOf('\n', HEAD)
  const head = text.slice(0, headEnd > HEAD / 2 ? headEnd : HEAD)
  const tailFrom = text.length - TAIL
  const lineEnd = text.indexOf('\n', tailFrom)
  const tail = text.slice(lineEnd !== -1 && lineEnd < tailFrom + TAIL / 2 ? lineEnd + 1 : tailFrom)
  const left = text.length - head.length - tail.length
  return `${head}\n\n[token-saver: ${left} of ${text.length} characters left out here. Whole output: ${savedAt} (search it or read part of it only if the missing part matters)]\n\n${tail}`
}
