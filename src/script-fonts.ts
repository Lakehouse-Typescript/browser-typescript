// Only metadata crosses the document bridge. Font buffers stay in the loader.
export function fontsBootstrap() {
  return "(" + guestFonts.toString() + ")"
}

function guestFonts(document: object, call: (op: string, id: number, ...args: unknown[]) => unknown) {
  type FaceData = { id: number; family: string; status: string }
  type Face = Omit<FaceData, "id"> & { readonly loaded: Promise<Face>; load(): Promise<Face> }
  const cache = new Map<number, Face>()
  let generation = -1
  function faces(css?: string, text?: string) {
    const result = call("fonts", 1, "list", css, text) as { generation: number; faces: FaceData[] }
    if (generation !== result.generation) {
      generation = result.generation
      cache.clear()
    }
    return result.faces.map(({ id, ...data }) => {
      let face = cache.get(id)
      if (!face) {
        let promise: Promise<Face> | undefined
        const item: Face = {
          ...data,
          load() {
            return item.loaded
          },
          get loaded() {
            return (promise ??= Promise.resolve().then(() => {
              if (item.status === "error") {
                const error = new Error("Unable to load font " + item.family)
                error.name = "NetworkError"
                throw error
              }
              return item
            }))
          },
        }
        face = Object.freeze(item)
        cache.set(id, face)
      }
      return face
    })
  }
  const fonts = {
    status: "loaded",
    get size() {
      return faces().length
    },
    check(css: string, text = " ") {
      return call("fonts", 1, "check", String(css), String(text))
    },
    async load(css: string, text = " ") {
      return faces(String(css), String(text))
    },
    has(item: Face) {
      return faces().includes(item)
    },
    values() {
      return faces().values()
    },
    keys() {
      return faces().values()
    },
    entries() {
      return faces()
        .map((face) => [face, face])
        .values()
    },
    [Symbol.iterator]() {
      return this.values()
    },
    forEach(callback: (value: Face, key: Face, set: object) => void, thisArg?: unknown) {
      for (const face of faces()) callback.call(thisArg, face, face, fonts)
    },
  }
  Object.defineProperty(fonts, "ready", { value: Promise.resolve(fonts) })
  Object.defineProperty(document, "fonts", { value: Object.freeze(fonts) })
}
