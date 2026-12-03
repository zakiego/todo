// The playbook MCP clients read before their first write (`get_playbook`).
// It lives here, next to the tools, so a gateway or a client skill can stay
// generic and point at it: change the rules in playbook.md, not in every skill.
import text from './playbook.md?raw'

/** FNV-1a over the text, 8 hex chars: changes whenever the playbook does. */
function versionOf(s: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return (h >>> 0).toString(16).padStart(8, '0')
}

export const PLAYBOOK_TEXT = text
export const PLAYBOOK_VERSION = versionOf(text)
export const PLAYBOOK = `Playbook version: ${PLAYBOOK_VERSION}\n\n${text}`
