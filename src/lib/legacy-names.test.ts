import { describe, expect, it } from 'vitest'
import { migrateLegacyNames } from './legacy-names'

function memoryStorage(entries: Record<string, string>): Storage {
  const map = new Map(Object.entries(entries))
  return {
    get length() {
      return map.size
    },
    key: (i) => [...map.keys()][i] ?? null,
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, String(v)),
    removeItem: (k) => void map.delete(k),
    clear: () => map.clear(),
  }
}

// document.cookie's shape: reading gives every live cookie, writing sets or
// (with max-age=0) deletes one.
function cookieJar(initial: Record<string, string>) {
  const jar = new Map(Object.entries(initial))
  return {
    jar,
    doc: {
      get cookie() {
        return [...jar].map(([k, v]) => `${k}=${v}`).join('; ')
      },
      set cookie(line: string) {
        const [pair, ...attrs] = line.split('; ')
        const [name, value] = pair.split('=')
        if (attrs.includes('max-age=0')) jar.delete(name)
        else jar.set(name, value)
      },
    },
  }
}

describe('migrateLegacyNames', () => {
  it('moves every oslo: key to todo:, keeping a newer todo: value', () => {
    const storage = memoryStorage({
      'oslo:cache': 'old-cache',
      'oslo:view:today': 'v',
      'oslo:drafts': 'old-drafts',
      'todo:drafts': 'new-drafts',
      'other:key': 'x',
    })
    migrateLegacyNames(cookieJar({}).doc, storage)
    expect(storage.getItem('todo:cache')).toBe('old-cache')
    expect(storage.getItem('todo:view:today')).toBe('v')
    expect(storage.getItem('todo:drafts')).toBe('new-drafts')
    expect(storage.getItem('other:key')).toBe('x')
    expect(storage.getItem('oslo:cache')).toBeNull()
    expect(storage.getItem('oslo:drafts')).toBeNull()
  })

  it('moves the theme, ui and sidebar cookies and deletes the old ones', () => {
    const { jar, doc } = cookieJar({ 'oslo.theme': 'dark', 'oslo.ui': 'simple', 'todo.sidebar': 'open', 'oslo.sidebar': 'collapsed' })
    migrateLegacyNames(doc, null)
    expect(Object.fromEntries(jar)).toEqual({ 'todo.theme': 'dark', 'todo.ui': 'simple', 'todo.sidebar': 'open' })
  })

  it('runs the same when inlined from its source, as the init script does', () => {
    const storage = memoryStorage({ 'oslo:timer': 't' })
    const { jar, doc } = cookieJar({ 'oslo.theme': 'light' })
    new Function('doc', 'storage', `(${migrateLegacyNames.toString()})(doc, storage)`)(doc, storage)
    expect(storage.getItem('todo:timer')).toBe('t')
    expect(jar.get('todo.theme')).toBe('light')
  })

  it('does nothing on a device that never ran Oslo', () => {
    const storage = memoryStorage({ 'todo:cache': 'c' })
    const { jar, doc } = cookieJar({ 'todo.theme': 'dark' })
    migrateLegacyNames(doc, storage)
    expect(storage.getItem('todo:cache')).toBe('c')
    expect(Object.fromEntries(jar)).toEqual({ 'todo.theme': 'dark' })
  })
})
