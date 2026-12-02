// The Focus screen's two pads, each one note per account. The scratchpad is
// for whatever comes to mind mid-session, so it's out of your head without
// leaving the timer. When a focus session is stopped (or another one starts in
// its place), what's on it goes into that session's notes and it starts over,
// empty, for the next one. A break leaves it as it is, to read through the
// break. Its Todo pad is for the next session: a stop leaves it alone, and the
// next focus session to start brings what's on it over onto the scratchpad,
// below whatever's left there, and it starts over, empty (handOffPads). With no
// session live, a Timer run does the same: put away with Done or Again, it takes
// the scratchpad, and starting one brings the Todo pad over (timer-actions.ts).
//
// What's on a pad is kept in localStorage on every keystroke, like the task
// editor's drafts, so it opens at once, offline too, and a reload or iOS
// clearing the app from memory can't lose a line. It goes to the server a
// moment after you stop typing (usePad), and the server's copy comes back
// whenever the Focus screen opens or the app regains focus, which is how a line
// typed on another device shows up here.
//
// So each pad has two copies: `text`, what's on the pad, and `saved`, the
// server's as last seen. While they differ there's an edit still to send, and a
// copy from the server doesn't replace it: the last save wins. A pad's saves
// and reads go out one at a time, in the order they were asked for, so a read
// can't come back with a copy older than a save that went out before it.
import { SCRATCHPAD_MAX } from './constants'
import { addTodoPad } from './focus'

export interface PadState {
  /** The account it belongs to. Another one on this device starts empty. */
  owner: string | null
  /** What's on the pad. */
  text: string
  /** The server's copy, as last seen. */
  saved: string
}

export interface Pad {
  subscribe(listener: () => void): () => void
  /** This account's pad, read from the device the first time it's asked for. */
  get(owner: string | null): PadState
  isDirty(): boolean
  /** Typing. */
  edit(text: string): void
  /**
   * Send what's on the pad, if it differs from the server's copy. It sends the
   * text as it is when its turn comes, so a retry sends the latest. `send`
   * returns the text the server kept.
   */
  push(send: (text: string) => Promise<string>): Promise<void>
  /** Bring in the server's copy. Asking again while one's on its way waits for that one. */
  pull(fetch: () => Promise<string>): Promise<void>
  /** Sign-out: the note is account content, so it doesn't stay on the device. */
  forget(): void
}

// What a hand-off needs from a pad besides the above.
interface PadStore extends Pad {
  readonly state: PadState
  publish(next: PadState): void
  /** How many hand-offs have held it. A reply to a save or a read sent before the latest is stale. */
  readonly handOffs: number
  /**
   * Hold the pad's saves and reads for a hand-off: `before` settles once the
   * ones already asked for are in, and the ones asked for after wait for
   * `release`.
   */
  hold(): { before: Promise<void>; release: () => void }
}

const empty = (owner: string | null): PadState => ({ owner, text: '', saved: '' })

/**
 * The pad once the server's copy is in: that copy, unless there's an edit still
 * to send, which stays on the pad and goes out over it.
 */
export function withServerCopy(pad: PadState, server: string): PadState {
  const text = pad.text === pad.saved ? server : pad.text
  return text === pad.text && server === pad.saved ? pad : { ...pad, text, saved: server }
}

/** A pad kept on the device under `storageKey`. The Notebook makes one per day. */
export function createPad(storageKey: string): Pad {
  return createPadStore(storageKey)
}

function createPadStore(storageKey: string): PadStore {
  let state = empty(null)
  const listeners = new Set<() => void>()
  let queue: Promise<void> = Promise.resolve()
  let handOffs = 0
  let pulling: Promise<void> | null = null

  function publish(next: PadState): void {
    if (next === state) return
    state = next
    write(storageKey, next)
    for (const l of listeners) l()
  }

  function inTurn(task: () => Promise<void>): Promise<void> {
    const run = queue.then(task)
    queue = run.catch(() => {})
    return run
  }

  return {
    get state() {
      return state
    },
    get handOffs() {
      return handOffs
    },
    publish,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    get(owner) {
      if (state.owner !== owner) state = read(storageKey, owner)
      return state
    },
    isDirty: () => state.text !== state.saved,
    edit(text) {
      if (text !== state.text) publish({ ...state, text })
    },
    push(send) {
      return inTurn(async () => {
        const { owner, text, saved } = state
        if (!owner || text === saved) return
        const turn = handOffs
        const kept = await send(text)
        if (state.owner === owner && handOffs === turn) publish(withServerCopy(state, kept))
      })
    },
    pull(fetch) {
      pulling ??= inTurn(async () => {
        const { owner } = state
        if (!owner) return
        const turn = handOffs
        const server = await fetch()
        if (state.owner === owner && handOffs === turn) publish(withServerCopy(state, server))
      }).finally(() => {
        pulling = null
      })
      return pulling
    },
    hold() {
      handOffs++
      let release!: () => void
      const held = new Promise<void>((resolve) => (release = resolve))
      const before = queue
      queue = before.then(() => held)
      return { before, release }
    },
    forget() {
      state = empty(null)
      try {
        window.localStorage.removeItem(storageKey)
      } catch {
        // Storage is blocked, so nothing was stored.
      }
      for (const l of listeners) l()
    },
  }
}

const scratch = createPadStore('todo:scratchpad')
const todo = createPadStore('todo:todo-pad')
export const scratchpad: Pad = scratch
export const todoPad: Pad = todo

export interface PadsHandOff {
  /** What the focus session the tap ends takes from the scratchpad, for its notes. */
  text: string
  /**
   * The same, when it's an edit the server hasn't got: the request carries it.
   * Otherwise the server takes its own copy, which may be newer.
   */
  edit: string | undefined
  /** What the focus session the tap starts brings over from the Todo pad. */
  todo: string
  /** The Todo pad, when it has an edit the server hasn't got: the request carries it. */
  todoEdit: string | undefined
  /**
   * Send the request that ends or starts the session. It goes once the pads'
   * saves before it are in, and their saves and reads after it wait for it, so
   * the server sees the pads' writes in the order they were made. If it fails,
   * the pads go back as they were. Once it's in, `settle` reads the result: if
   * the notes of the sessions it ended don't hold the taken text (another
   * device had ended it already), the text goes back on the scratchpad, and a
   * start's `pads` are both pads as the server has them.
   */
  send<T>(request: () => Promise<T>, settle: (result: T) => PadsSettled): Promise<T>
  /**
   * For once the tap's write has settled: if the request never went out, the
   * pads go back as they were and their saves go on. After `send`, it does
   * nothing.
   */
  cancel(): void
}

export interface PadsSettled {
  notes: string[]
  pads?: { scratchpad: string; todoPad: string } | null
}

/**
 * A tap that ends a focus session (`takes`), starts one (`starts`), or both.
 * The session ending takes what's on the scratchpad into its notes, and the
 * one starting brings the Todo pad over onto the scratchpad, below whatever's
 * left on it, if it fits: the pads change at once, and the server does the same
 * with its copies in the request that ends or starts the session, sent through
 * `send`.
 */
export function handOffPads({ takes = false, starts = false }: { takes?: boolean; starts?: boolean }): PadsHandOff {
  const s = scratch.state
  const t = todo.state
  const { owner } = s
  const holds = starts ? [scratch.hold(), todo.hold()] : [scratch.hold()]
  const turns = [scratch.handOffs, todo.handOffs]
  const taken = takes ? s.text : ''
  // The scratchpad once the session ending has taken it, and then once the
  // Todo pad has come over.
  const left = takes ? { text: '', saved: '' } : { text: s.text, saved: s.saved }
  let after = left
  let moved = ''
  if (starts && owner && t.owner === owner && t.text.trim()) {
    const text = addTodoPad(left.text, t.text)
    if (text.length <= SCRATCHPAD_MAX) {
      moved = t.text
      after = { text, saved: addTodoPad(left.saved, t.text) }
      todo.publish({ owner, text: '', saved: '' })
    }
  }
  if (owner && (takes || moved)) scratch.publish({ owner, ...after })

  // What the session was to take, back as it was, ahead of anything typed since.
  const giveBackTaken = () => {
    const now = scratch.state
    if (!owner || !taken.trim() || now.owner !== owner) return
    scratch.publish({ owner, text: now.text ? `${taken}\n${now.text}` : taken, saved: s.saved })
  }
  // What came over, back on the Todo pad ahead of anything typed there since,
  // and off the scratchpad if it's still there as it came. Anything typed on
  // the scratchpad since keeps it there too: twice beats lost.
  const giveBackMoved = () => {
    if (!owner || !moved) return
    if (todo.state.owner === owner) {
      const now = todo.state
      todo.publish({ owner, text: now.text ? `${moved}\n${now.text}` : moved, saved: t.saved })
    }
    const now = scratch.state
    if (now.owner !== owner) return
    scratch.publish({ owner, text: now.text === after.text ? left.text : now.text, saved: s.saved })
  }
  // A start's answer: both pads as the server has them. The server's Todo pad
  // only still holds what came over here if it didn't come over there (another
  // device saved over a pad, or it didn't fit), and then that stays on the Todo
  // pad, ahead of anything typed there since.
  const settlePads = (pads: { scratchpad: string; todoPad: string }) => {
    if (scratch.state.owner === owner && scratch.handOffs === turns[0]) {
      scratch.publish(withServerCopy(scratch.state, pads.scratchpad))
    }
    const now = todo.state
    if (!starts || now.owner !== owner || todo.handOffs !== turns[1]) return
    if (moved && now.text && pads.todoPad.trim()) {
      todo.publish({ owner, text: `${pads.todoPad}\n${now.text}`, saved: pads.todoPad })
    } else todo.publish(withServerCopy(now, pads.todoPad))
  }

  let sent = false
  return {
    text: taken,
    edit: takes && s.text !== s.saved ? s.text : undefined,
    todo: moved,
    todoEdit: starts && t.text !== t.saved ? t.text : undefined,
    async send(request, settle) {
      sent = true
      try {
        await Promise.all(holds.map((h) => h.before))
        const result = await request()
        const { notes, pads } = settle(result)
        if (!notes.some((n) => n.includes(taken.trim()))) giveBackTaken()
        if (pads) settlePads(pads)
        return result
      } catch (e) {
        giveBackMoved()
        giveBackTaken()
        throw e
      } finally {
        for (const h of holds) h.release()
      }
    },
    cancel() {
      if (sent) return
      sent = true
      giveBackMoved()
      giveBackTaken()
      for (const h of holds) h.release()
    },
  }
}

function read(storageKey: string, owner: string | null): PadState {
  if (!owner || typeof window === 'undefined') return empty(owner)
  try {
    const raw = window.localStorage.getItem(storageKey)
    const parsed: unknown = raw ? JSON.parse(raw) : null
    if (typeof parsed !== 'object' || parsed === null) return empty(owner)
    const { owner: storedOwner, text, saved } = parsed as Record<string, unknown>
    if (storedOwner !== owner || typeof text !== 'string' || typeof saved !== 'string') return empty(owner)
    return { owner, text, saved }
  } catch {
    return empty(owner)
  }
}

function write(storageKey: string, pad: PadState): void {
  if (!pad.owner || typeof window === 'undefined') return
  try {
    if (!pad.text && !pad.saved) window.localStorage.removeItem(storageKey)
    else window.localStorage.setItem(storageKey, JSON.stringify(pad))
  } catch {
    // Private mode or over quota: the pad still works, and still saves to the
    // server, it just can't keep an unsent edit through a reload.
  }
}
