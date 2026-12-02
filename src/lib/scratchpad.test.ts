// The Focus pads' two copies: what's on a pad and the server's. An edit still
// to send is never replaced by a copy from the server, and saves and reads take
// turns, so a read can't bring back a copy older than a save. A tap that ends a
// focus session hands it the scratchpad; one that starts a focus session brings
// the Todo pad over onto the scratchpad.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { SCRATCHPAD_MAX } from './constants'
import { handOffPads, scratchpad, todoPad, withServerCopy } from './scratchpad'

const OWNER = 'user_test'

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((r) => (resolve = r))
  return { promise, resolve }
}

const echo = async (text: string) => text

beforeEach(() => {
  scratchpad.forget()
  todoPad.forget()
  scratchpad.get(OWNER)
  todoPad.get(OWNER)
})

describe('withServerCopy', () => {
  it('takes the server copy when nothing is waiting to be sent', () => {
    expect(withServerCopy({ owner: OWNER, text: 'a', saved: 'a' }, 'a\nb')).toEqual({
      owner: OWNER,
      text: 'a\nb',
      saved: 'a\nb',
    })
  })

  it('keeps an edit that has yet to be sent', () => {
    expect(withServerCopy({ owner: OWNER, text: 'a\nmine', saved: 'a' }, 'a\ntheirs')).toEqual({
      owner: OWNER,
      text: 'a\nmine',
      saved: 'a\ntheirs',
    })
  })

  it('hands back the same pad when nothing changed', () => {
    const pad = { owner: OWNER, text: 'a', saved: 'a' }
    expect(withServerCopy(pad, 'a')).toBe(pad)
  })
})

describe('push', () => {
  it('sends an edit, and the pad is clean once the server has it', async () => {
    scratchpad.edit('call the bank')
    expect(scratchpad.isDirty()).toBe(true)
    const send = vi.fn(echo)
    await scratchpad.push(send)
    expect(send).toHaveBeenCalledWith('call the bank')
    expect(scratchpad.get(OWNER)).toEqual({ owner: OWNER, text: 'call the bank', saved: 'call the bank' })
    expect(scratchpad.isDirty()).toBe(false)
  })

  it('sends nothing when the server already has it', async () => {
    const send = vi.fn(echo)
    await scratchpad.push(send)
    expect(send).not.toHaveBeenCalled()
  })

  it('keeps what was typed while a save was on its way, for the next one', async () => {
    scratchpad.edit('a')
    const reply = deferred<string>()
    const saving = scratchpad.push(() => reply.promise)
    await Promise.resolve()
    scratchpad.edit('ab')
    reply.resolve('a')
    await saving
    expect(scratchpad.get(OWNER)).toEqual({ owner: OWNER, text: 'ab', saved: 'a' })
    expect(scratchpad.isDirty()).toBe(true)
  })

  it('sends the text as it is when its turn comes', async () => {
    scratchpad.edit('a')
    const first = deferred<string>()
    const firstSave = scratchpad.push(() => first.promise)
    scratchpad.edit('ab')
    const send = vi.fn(echo)
    const secondSave = scratchpad.push(send)
    first.resolve('a')
    await Promise.all([firstSave, secondSave])
    expect(send).toHaveBeenCalledWith('ab')
    expect(scratchpad.isDirty()).toBe(false)
  })

  it('keeps each pad to itself, and neither waits on the other', async () => {
    scratchpad.edit('stray thought')
    const reply = deferred<string>()
    const saving = scratchpad.push(() => reply.promise)
    todoPad.edit('- [ ] fix the pin')
    await todoPad.push(echo)
    expect(todoPad.get(OWNER)).toEqual({ owner: OWNER, text: '- [ ] fix the pin', saved: '- [ ] fix the pin' })
    expect(scratchpad.get(OWNER).text).toBe('stray thought')
    reply.resolve('stray thought')
    await saving
  })
})

describe('pull', () => {
  it("brings in a line typed on another device", async () => {
    await scratchpad.pull(async () => 'from the laptop')
    expect(scratchpad.get(OWNER)).toEqual({ owner: OWNER, text: 'from the laptop', saved: 'from the laptop' })
  })

  it('leaves an edit that has yet to be sent on the pad', async () => {
    scratchpad.edit('typed offline')
    await scratchpad.pull(async () => 'from the laptop')
    expect(scratchpad.get(OWNER).text).toBe('typed offline')
    expect(scratchpad.isDirty()).toBe(true)
  })

  it('waits for a save that went out first, so it reads what the save wrote', async () => {
    let server = ''
    scratchpad.edit('new line')
    const reply = deferred<void>()
    const saving = scratchpad.push(async (text) => {
      await reply.promise
      server = text
      return text
    })
    const fetch = vi.fn(async () => server)
    const reading = scratchpad.pull(fetch)
    await Promise.resolve()
    expect(fetch).not.toHaveBeenCalled()
    reply.resolve()
    await Promise.all([saving, reading])
    expect(fetch).toHaveBeenCalledOnce()
    expect(scratchpad.get(OWNER)).toEqual({ owner: OWNER, text: 'new line', saved: 'new line' })
  })

  it('asks the server once for two reads at the same time', async () => {
    const fetch = vi.fn(async () => 'x')
    await Promise.all([scratchpad.pull(fetch), scratchpad.pull(fetch)])
    expect(fetch).toHaveBeenCalledOnce()
  })

  it("drops a reply that comes back after sign-out", async () => {
    const reply = deferred<string>()
    const reading = scratchpad.pull(() => reply.promise)
    await Promise.resolve()
    scratchpad.forget()
    reply.resolve('private')
    await reading
    expect(scratchpad.get(null)).toEqual({ owner: null, text: '', saved: '' })
  })
})

describe('handOffPads, for a focus session that ends', () => {
  // The request that ends the session, as the server answers it: the session
  // took the text into its notes.
  const ended = (text: string) => async () => ({ notes: text })
  const settle = (r: { notes: string } | null) => ({ notes: r ? [r.notes] : [] })

  it('empties the scratchpad, and the request carries an edit the server has yet to get', async () => {
    scratchpad.edit('call the bank')
    const pads = handOffPads({ takes: true })
    expect(pads).toMatchObject({ text: 'call the bank', edit: 'call the bank' })
    expect(scratchpad.get(OWNER)).toEqual({ owner: OWNER, text: '', saved: '' })
    await pads.send(ended('call the bank'), settle)
    expect(scratchpad.get(OWNER)).toEqual({ owner: OWNER, text: '', saved: '' })
  })

  it("leaves a pad the server has to the server's own copy", async () => {
    scratchpad.edit('call the bank')
    await scratchpad.push(echo)
    const pads = handOffPads({ takes: true })
    expect(pads).toMatchObject({ text: 'call the bank', edit: undefined })
    await pads.send(ended('call the bank'), settle)
  })

  it('goes after a save sent before it, and holds back the saves after it', async () => {
    const sent: string[] = []
    scratchpad.edit('a')
    const reply = deferred<string>()
    const saving = scratchpad.push(async (text) => {
      sent.push(`save ${text}`)
      return reply.promise
    })
    await Promise.resolve()
    const pads = handOffPads({ takes: true })
    const request = vi.fn(async () => {
      sent.push('end')
      return { notes: 'a' }
    })
    const ending = pads.send(request, settle)
    scratchpad.edit('for the next one')
    const later = scratchpad.push(async (text) => {
      sent.push(`save ${text}`)
      return text
    })
    await Promise.resolve()
    expect(request).not.toHaveBeenCalled()
    reply.resolve('a')
    await Promise.all([saving, ending, later])
    expect(sent).toEqual(['save a', 'end', 'save for the next one'])
    // The first save's reply came after the hand-off: it doesn't bring 'a' back.
    expect(scratchpad.get(OWNER)).toEqual({ owner: OWNER, text: 'for the next one', saved: 'for the next one' })
  })

  it("drops a read's reply that comes back after it", async () => {
    const reply = deferred<string>()
    const reading = scratchpad.pull(() => reply.promise)
    await Promise.resolve()
    scratchpad.edit('typed meanwhile')
    const pads = handOffPads({ takes: true })
    reply.resolve('old copy')
    await Promise.all([reading, pads.send(ended('typed meanwhile'), settle)])
    expect(scratchpad.get(OWNER).text).toBe('')
  })

  it('puts the text back when the request fails, ahead of anything typed since', async () => {
    scratchpad.edit('call the bank')
    const pads = handOffPads({ takes: true })
    scratchpad.edit('next')
    await expect(pads.send(() => Promise.reject(new Error('500')), settle)).rejects.toThrow('500')
    expect(scratchpad.get(OWNER)).toEqual({ owner: OWNER, text: 'call the bank\nnext', saved: '' })
    expect(scratchpad.isDirty()).toBe(true)
  })

  it("puts it back when the session didn't take it (already over on another device)", async () => {
    scratchpad.edit('call the bank')
    const pads = handOffPads({ takes: true })
    await pads.send(async () => null, settle)
    expect(scratchpad.get(OWNER).text).toBe('call the bank')
  })

  it('hands off nothing from an empty pad, and asks the server for its copy', async () => {
    const pads = handOffPads({ takes: true })
    expect(pads).toMatchObject({ text: '', edit: undefined })
    await pads.send(async () => null, settle)
    expect(scratchpad.get(OWNER)).toEqual({ owner: OWNER, text: '', saved: '' })
  })

  it('lets the saves go on once cancelled, with the text back on the pad', async () => {
    scratchpad.edit('call the bank')
    handOffPads({ takes: true }).cancel()
    expect(scratchpad.get(OWNER).text).toBe('call the bank')
    const send = vi.fn(echo)
    await scratchpad.push(send)
    expect(send).toHaveBeenCalledWith('call the bank')
  })

  it("leaves the Todo pad alone, and doesn't hold its saves", async () => {
    todoPad.edit('- [ ] fix the pin')
    const pads = handOffPads({ takes: true })
    expect(pads).toMatchObject({ todo: '', todoEdit: undefined })
    const request = deferred<{ notes: string }>()
    const ending = pads.send(() => request.promise, settle)
    await todoPad.push(echo)
    expect(todoPad.get(OWNER)).toEqual({ owner: OWNER, text: '- [ ] fix the pin', saved: '- [ ] fix the pin' })
    request.resolve({ notes: '' })
    await ending
  })
})

describe('handOffPads, for a focus session that starts', () => {
  const LIST = '## Acme\n- [ ] fix the pin'
  // The start, as the server answers it: the sessions it ended and both pads.
  interface Started {
    ended: { notes: string }[]
    pads: { scratchpad: string; todoPad: string }
  }
  const started = (pads: Started['pads'], notes: string[] = []) => async (): Promise<Started> => ({
    ended: notes.map((n) => ({ notes: n })),
    pads,
  })
  const settle = (r: Started) => ({ notes: r.ended.map((s) => s.notes), pads: r.pads })

  async function saved(pad: typeof scratchpad, text: string) {
    pad.edit(text)
    await pad.push(echo)
  }

  it("brings the Todo pad over at once, below what's left on the scratchpad, and empties it", async () => {
    await saved(scratchpad, 'reply to Sam')
    await saved(todoPad, LIST)
    const pads = handOffPads({ starts: true })
    expect(pads).toMatchObject({ text: '', edit: undefined, todo: LIST, todoEdit: undefined })
    const after = `reply to Sam\n\n${LIST}`
    expect(scratchpad.get(OWNER)).toEqual({ owner: OWNER, text: after, saved: after })
    expect(todoPad.get(OWNER)).toEqual({ owner: OWNER, text: '', saved: '' })
    await pads.send(started({ scratchpad: after, todoPad: '' }), settle)
    expect(scratchpad.get(OWNER)).toEqual({ owner: OWNER, text: after, saved: after })
    expect(todoPad.get(OWNER)).toEqual({ owner: OWNER, text: '', saved: '' })
  })

  it('brings it onto the empty pad once the session it ends has taken the scratchpad', async () => {
    scratchpad.edit('call the bank')
    todoPad.edit(LIST)
    const pads = handOffPads({ takes: true, starts: true })
    expect(pads).toMatchObject({ text: 'call the bank', edit: 'call the bank', todo: LIST, todoEdit: LIST })
    expect(scratchpad.get(OWNER)).toEqual({ owner: OWNER, text: LIST, saved: LIST })
    expect(todoPad.get(OWNER)).toEqual({ owner: OWNER, text: '', saved: '' })
    await pads.send(started({ scratchpad: LIST, todoPad: '' }, ['call the bank']), settle)
    expect(scratchpad.get(OWNER)).toEqual({ owner: OWNER, text: LIST, saved: LIST })
  })

  it("goes after both pads' saves sent before it, and holds back their saves after it", async () => {
    const sent: string[] = []
    todoPad.edit(LIST)
    const reply = deferred<string>()
    const saving = todoPad.push(async (text) => {
      sent.push(`save todo ${text}`)
      return reply.promise
    })
    await Promise.resolve()
    const pads = handOffPads({ starts: true })
    const request = vi.fn(async () => {
      sent.push('start')
      return { ended: [], pads: { scratchpad: LIST, todoPad: '' } }
    })
    const starting = pads.send(request, settle)
    todoPad.edit('- [ ] for the session after')
    const later = todoPad.push(async (text) => {
      sent.push(`save todo ${text}`)
      return text
    })
    await Promise.resolve()
    expect(request).not.toHaveBeenCalled()
    reply.resolve(LIST)
    await Promise.all([saving, starting, later])
    expect(sent).toEqual([`save todo ${LIST}`, 'start', 'save todo - [ ] for the session after'])
    // The first save's reply came after the hand-off: it doesn't bring the list back.
    expect(todoPad.get(OWNER)).toEqual({
      owner: OWNER,
      text: '- [ ] for the session after',
      saved: '- [ ] for the session after',
    })
    expect(scratchpad.get(OWNER).text).toBe(LIST)
  })

  it("settles on the server's pads when it didn't come over there", async () => {
    await saved(scratchpad, 'call the bank')
    await saved(todoPad, LIST)
    const pads = handOffPads({ starts: true })
    // Another device saved over the Todo pad first, so the server left both.
    await pads.send(started({ scratchpad: 'call the bank', todoPad: `${LIST}\n- [ ] from the phone` }), settle)
    expect(scratchpad.get(OWNER)).toEqual({ owner: OWNER, text: 'call the bank', saved: 'call the bank' })
    expect(todoPad.get(OWNER).text).toBe(`${LIST}\n- [ ] from the phone`)
  })

  it('keeps a line typed on the Todo pad since the tap, below what stayed on the server', async () => {
    await saved(todoPad, LIST)
    const pads = handOffPads({ starts: true })
    todoPad.edit('- [ ] typed since')
    await pads.send(started({ scratchpad: '', todoPad: LIST }), settle)
    expect(todoPad.get(OWNER)).toEqual({ owner: OWNER, text: `${LIST}\n- [ ] typed since`, saved: LIST })
  })

  it('keeps a line typed on the Todo pad since the tap when it did come over', async () => {
    await saved(todoPad, LIST)
    const pads = handOffPads({ starts: true })
    todoPad.edit('- [ ] typed since')
    await pads.send(started({ scratchpad: LIST, todoPad: '' }), settle)
    expect(todoPad.get(OWNER)).toEqual({ owner: OWNER, text: '- [ ] typed since', saved: '' })
  })

  it('brings over a list another device put on the Todo pad, though this one had none', async () => {
    const pads = handOffPads({ starts: true })
    expect(pads.todo).toBe('')
    await pads.send(started({ scratchpad: LIST, todoPad: '' }), settle)
    expect(scratchpad.get(OWNER)).toEqual({ owner: OWNER, text: LIST, saved: LIST })
  })

  it('puts both pads back when the request fails, ahead of anything typed since', async () => {
    scratchpad.edit('call the bank')
    todoPad.edit(LIST)
    const pads = handOffPads({ takes: true, starts: true })
    todoPad.edit('next')
    await expect(pads.send(() => Promise.reject(new Error('500')), settle)).rejects.toThrow('500')
    expect(todoPad.get(OWNER)).toEqual({ owner: OWNER, text: `${LIST}\nnext`, saved: '' })
    expect(scratchpad.get(OWNER)).toEqual({ owner: OWNER, text: 'call the bank', saved: '' })
  })

  it('leaves what came over on the scratchpad too, if it was typed on since: twice beats lost', async () => {
    await saved(todoPad, LIST)
    const pads = handOffPads({ starts: true })
    scratchpad.edit(`${LIST}\n- [ ] typed since`)
    await expect(pads.send(() => Promise.reject(new Error('500')), settle)).rejects.toThrow('500')
    expect(todoPad.get(OWNER)).toEqual({ owner: OWNER, text: LIST, saved: LIST })
    expect(scratchpad.get(OWNER)).toEqual({ owner: OWNER, text: `${LIST}\n- [ ] typed since`, saved: '' })
  })

  it('puts both back once cancelled', async () => {
    await saved(todoPad, LIST)
    handOffPads({ starts: true }).cancel()
    expect(todoPad.get(OWNER)).toEqual({ owner: OWNER, text: LIST, saved: LIST })
    expect(scratchpad.get(OWNER)).toEqual({ owner: OWNER, text: '', saved: '' })
  })

  it("leaves the Todo pad where it is when it won't fit on the scratchpad", async () => {
    const full = 'x'.repeat(SCRATCHPAD_MAX - 3)
    await saved(scratchpad, full)
    await saved(todoPad, 'abc')
    const pads = handOffPads({ starts: true })
    expect(pads.todo).toBe('')
    expect(scratchpad.get(OWNER).text).toBe(full)
    expect(todoPad.get(OWNER).text).toBe('abc')
    await pads.send(started({ scratchpad: full, todoPad: 'abc' }), settle)
    expect(todoPad.get(OWNER)).toEqual({ owner: OWNER, text: 'abc', saved: 'abc' })
  })
})
