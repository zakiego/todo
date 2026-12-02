// A tap you can feel when something completes or a menu comes up. Android and
// desktop Chrome have the Vibration API; iOS Safari doesn't, but since iOS 18
// toggling a <input type="checkbox" switch> plays the system's own tick, so a
// hidden one stands in. Both are no-ops where they aren't supported, and both
// only work inside a user gesture.
type Strength = 'tick' | 'press'

let sw: HTMLLabelElement | null = null

function iosTick(): void {
  if (typeof document === 'undefined') return
  if (!('switch' in document.createElement('input'))) return
  if (!sw) {
    const id = 'todo-haptic-switch'
    const input = document.createElement('input')
    input.type = 'checkbox'
    input.setAttribute('switch', '')
    input.id = id
    input.style.cssText = 'position:fixed;top:-100px;left:-100px;opacity:0;pointer-events:none'
    const label = document.createElement('label')
    label.htmlFor = id
    label.style.cssText = input.style.cssText
    // appendChild, not append: the Workers types in scope here redefine the
    // latter for HTMLRewriter.
    document.body.appendChild(input)
    document.body.appendChild(label)
    sw = label
  }
  sw.click()
}

export function haptic(strength: Strength = 'tick'): void {
  if (typeof navigator === 'undefined') return
  if (typeof navigator.vibrate === 'function') {
    navigator.vibrate(strength === 'press' ? 14 : 8)
    return
  }
  iosTick()
}
