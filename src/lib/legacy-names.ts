// The app used to be called Oslo, and a device that ran it then still keeps its
// state under the old names: localStorage keys starting `oslo:` and the
// `oslo.theme`, `oslo.ui` and `oslo.sidebar` cookies. This moves each one to
// its `todo` name once, keeping a newer value already there.
//
// The __root init script runs it before first paint, ahead of anything that
// reads those names, so it has to stand alone: it's inlined with toString(),
// which means no imports and no outer variables.
export function migrateLegacyNames(doc: Pick<Document, 'cookie'>, storage: Storage | null): void {
  const OLD = 'oslo'
  const NEW = 'todo'
  try {
    if (storage) {
      const moves: string[] = []
      for (let i = 0; i < storage.length; i++) {
        const key = storage.key(i)
        if (key && key.indexOf(OLD + ':') === 0) moves.push(key)
      }
      for (let j = 0; j < moves.length; j++) {
        const from = moves[j]
        const to = NEW + from.slice(OLD.length)
        const value = storage.getItem(from)
        if (value !== null && storage.getItem(to) === null) storage.setItem(to, value)
        storage.removeItem(from)
      }
    }
  } catch {
    // Storage can be off (a private window); the app runs on its defaults.
  }
  const names = ['theme', 'ui', 'sidebar']
  for (let n = 0; n < names.length; n++) {
    const m = doc.cookie.match(new RegExp('(?:^|; )' + OLD + '\\.' + names[n] + '=([^;]*)'))
    if (!m) continue
    if (!new RegExp('(?:^|; )' + NEW + '\\.' + names[n] + '=').test(doc.cookie)) {
      doc.cookie = NEW + '.' + names[n] + '=' + m[1] + '; path=/; max-age=31536000; samesite=lax'
    }
    doc.cookie = OLD + '.' + names[n] + '=; path=/; max-age=0; samesite=lax'
  }
}
