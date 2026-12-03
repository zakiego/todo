import { describe, expect, it } from 'vitest'
import { PLAYBOOK, PLAYBOOK_TEXT, PLAYBOOK_VERSION } from './playbook'
import { TOOLS, TOOLS_BY_NAME } from './tools'

// Backticked words shaped like a tool name: a verb this app's tools start with.
const TOOL_SHAPED = /`((?:list|get|create|update|delete|bulk|add|remove|complete|set|start|focus|timer|run|rename|reorder|search)_[a-z_]+)/g

describe('get_playbook', () => {
  it('returns the Markdown headed by its version', async () => {
    const out = await TOOLS_BY_NAME.get('get_playbook')!.handler({} as never, {})
    expect(out).toBe(PLAYBOOK)
    expect(PLAYBOOK.startsWith(`Playbook version: ${PLAYBOOK_VERSION}\n\n# Todo playbook`)).toBe(true)
    expect(PLAYBOOK_VERSION).toMatch(/^[0-9a-f]{8}$/)
  })

  it('only names tools that exist', () => {
    const names = new Set(TOOLS.map((t) => t.name))
    const named = [...PLAYBOOK_TEXT.matchAll(TOOL_SHAPED)].map((m) => m[1])
    expect(named.length).toBeGreaterThan(20)
    for (const name of named) expect(names, `playbook names ${name}`).toContain(name)
  })
})
