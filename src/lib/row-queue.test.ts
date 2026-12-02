import { describe, expect, it } from 'vitest'
import { inOrder } from './row-queue'

// A write that finishes when the test says so.
function gate() {
  let open!: () => void
  const done = new Promise<void>((resolve) => {
    open = resolve
  })
  return { done, open }
}

// Let every queued callback that can run, run.
const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('inOrder', () => {
  it("sends one row's writes one at a time, in order", async () => {
    const log: string[] = []
    const first = gate()
    const writes = [
      inOrder('task_1', async () => {
        log.push('first')
        await first.done
        log.push('first done')
      }),
      inOrder('task_1', async () => {
        log.push('second')
      }),
    ]

    await settle()
    expect(log).toEqual(['first'])
    first.open()
    await Promise.all(writes)
    expect(log).toEqual(['first', 'first done', 'second'])
  })

  it("waits for both rows' earlier writes, and holds their later ones back", async () => {
    const log: string[] = []
    const [onA, onB, pair] = [gate(), gate(), gate()]
    const writes = [
      inOrder('task_a', async () => {
        await onA.done
        log.push('a')
      }),
      inOrder('task_b', async () => {
        await onB.done
        log.push('b')
      }),
      inOrder(['task_a', 'task_b'], async () => {
        log.push('pair')
        await pair.done
        log.push('pair done')
      }),
      inOrder('task_b', async () => {
        log.push('b again')
      }),
    ]

    onB.open()
    await settle()
    // Still waiting on a.
    expect(log).toEqual(['b'])
    onA.open()
    await settle()
    // b's next write waits for the pair.
    expect(log).toEqual(['b', 'a', 'pair'])
    pair.open()
    await Promise.all(writes)
    expect(log).toEqual(['b', 'a', 'pair', 'pair done', 'b again'])
  })

  it("doesn't stall behind a write that failed", async () => {
    const failed = inOrder('task_c', async () => {
      throw new Error('offline')
    })
    const log: string[] = []
    const after = [
      inOrder('task_c', async () => {
        log.push('c')
      }),
      inOrder(['task_c', 'task_d'], async () => {
        log.push('pair')
      }),
    ]

    await expect(failed).rejects.toThrow('offline')
    await Promise.all(after)
    expect(log).toEqual(['c', 'pair'])
  })

  it("doesn't make unrelated rows wait on each other", async () => {
    const log: string[] = []
    const slow = gate()
    const first = inOrder('task_e', async () => {
      await slow.done
      log.push('e')
    })

    await inOrder('task_f', async () => {
      log.push('f')
    })
    await inOrder(['task_f', 'task_g'], async () => {
      log.push('f and g')
    })
    expect(log).toEqual(['f', 'f and g'])
    slow.open()
    await first
    expect(log).toEqual(['f', 'f and g', 'e'])
  })
})
