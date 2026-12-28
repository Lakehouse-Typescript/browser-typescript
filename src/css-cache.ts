// A document can reuse parsed syntax across resizes. Keep only a bounded amount
// of source and its parsed entries, with any overflow local to the current pass.
export function syntaxCache<T>(budget: number) {
  const documents = new WeakMap<Document, { base: string; remaining: number; items: Map<string, T> }>()
  return (document: Document) => {
    const base = document.baseURI
    let cache = documents.get(document)
    if (!cache || cache.base !== base) {
      cache = { base, remaining: budget, items: new Map() }
      documents.set(document, cache)
    }
    let overflow: Map<string, T> | undefined
    return {
      get(key: string) {
        return cache.items.get(key) ?? overflow?.get(key)
      },
      set(key: string, value: T, entries: number) {
        const cost = key.length + 32 * (entries + 1)
        if (cost <= cache.remaining) {
          cache.remaining -= cost
          cache.items.set(key, value)
        } else {
          overflow ??= new Map()
          overflow.set(key, value)
        }
      },
    }
  }
}
