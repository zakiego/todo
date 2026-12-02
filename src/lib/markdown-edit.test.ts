import { describe, expect, it } from 'vitest'
import {
  blockKind,
  deleteMarker,
  enter,
  expandBox,
  indent,
  outdent,
  setBlock,
  softBreak,
  textEdit,
  toggleInline,
  toggleCancelled,
  toggleProgress,
  toggleTasks,
  type BlockKind,
  type InlineMark,
  type TextState,
} from './markdown-edit'

// A field written as its text with the caret as one |, or a selection
// between two of them.
function field(text: string): TextState {
  const start = text.indexOf('|')
  const second = text.indexOf('|', start + 1)
  const value = text.replaceAll('|', '')
  return { value, start, end: second === -1 ? start : second - 1 }
}

function show(s: TextState | null): string | null {
  if (!s) return null
  const { value, start, end } = s
  return start === end
    ? value.slice(0, start) + '|' + value.slice(start)
    : value.slice(0, start) + '|' + value.slice(start, end) + '|' + value.slice(end)
}

const run = (fn: (s: TextState) => TextState | null, text: string) => show(fn(field(text)))

describe('enter', () => {
  it('carries a bullet list on', () => {
    expect(run(enter, '- milk|')).toBe('- milk\n- |')
    expect(run(enter, '* milk|')).toBe('* milk\n* |')
  })

  it('carries a numbered list on with the next number', () => {
    expect(run(enter, '1. Reply to Ropi|')).toBe('1. Reply to Ropi\n2. |')
    expect(run(enter, '9) nine|')).toBe('9) nine\n10) |')
  })

  it('starts the next task with an empty box', () => {
    expect(run(enter, '- [x] done|')).toBe('- [x] done\n- [ ] |')
    expect(run(enter, '- [/] doing|')).toBe('- [/] doing\n- [ ] |')
    expect(run(enter, '1. [ ] first|')).toBe('1. [ ] first\n2. [ ] |')
  })

  it('keeps the indentation of a nested item', () => {
    expect(run(enter, '- a\n\t- b|')).toBe('- a\n\t- b\n\t- |')
  })

  it('moves the text after the caret into the next item', () => {
    expect(run(enter, '- milk |and eggs')).toBe('- milk\n- |and eggs')
  })

  it('numbers the items below again', () => {
    expect(run(enter, '1. a|\n2. b\n3. c')).toBe('1. a\n2. |\n3. b\n4. c')
  })

  it('leaves a list after a blank line alone', () => {
    expect(run(enter, '1. a|\n\n2. b')).toBe('1. a\n2. |\n\n2. b')
  })

  it('ends the list on an empty item at the left margin', () => {
    expect(run(enter, '- a\n- |')).toBe('- a\n|')
    expect(run(enter, '1. a\n2. [ ] |')).toBe('1. a\n|')
  })

  it('steps an empty nested item out a level', () => {
    expect(run(enter, '- a\n\t- |')).toBe('- a\n- |')
    expect(run(enter, '1. a\n\t1. x\n\t2. |')).toBe('1. a\n\t1. x\n2. |')
  })

  it('keeps the indentation of a plain indented line', () => {
    expect(run(enter, '\tnote|')).toBe('\tnote\n\t|')
  })

  it('steps out of an empty indented line', () => {
    expect(run(enter, 'note\n\t|')).toBe('note\n|')
  })

  it('leaves the lists on either side of a blank line it empties alone', () => {
    expect(run(enter, '1. a\n1. b\n\t|\n1. x')).toBe('1. a\n1. b\n|\n1. x')
  })

  it('leaves plain lines, headings and lone dashes to the browser', () => {
    expect(run(enter, 'note|')).toBeNull()
    expect(run(enter, '## Personal|')).toBeNull()
    expect(run(enter, '-|')).toBeNull()
    expect(run(enter, '5.1 Forward to Cici|')).toBeNull()
  })

  it('leaves a caret inside the marker to the browser', () => {
    expect(run(enter, '-| milk')).toBeNull()
    expect(run(enter, '|- milk')).toBeNull()
  })
})

describe('softBreak', () => {
  it('starts a line inside the item, a level in', () => {
    expect(run(softBreak, '- [ ] milk|')).toBe('- [ ] milk\n\t|')
    expect(run(softBreak, '\t1. a|')).toBe('\t1. a\n\t\t|')
  })

  it('keeps the indentation of a plain indented line', () => {
    expect(run(softBreak, '\tnote|')).toBe('\tnote\n\t|')
  })

  it('leaves an unindented plain line to the browser', () => {
    expect(run(softBreak, 'note|')).toBeNull()
  })
})

describe('indent', () => {
  it('nests a list item wherever the caret is in it', () => {
    expect(run(indent, '- a\n- b|')).toBe('- a\n\t- b|')
    expect(run(indent, '- a\n- |b')).toBe('- a\n\t- |b')
  })

  it('starts a nested numbered list at 1 and numbers the rest again', () => {
    expect(run(indent, '5. Reply to Seman\n6. Forward to Cici|\n7. Next')).toBe(
      '5. Reply to Seman\n\t1. Forward to Cici|\n6. Next',
    )
  })

  it('carries on a nested list that is already there', () => {
    expect(run(indent, '1. a\n\t1. x\n2. y|')).toBe('1. a\n\t1. x\n\t2. y|')
  })

  it('puts a tab in at the caret on a plain line', () => {
    expect(run(indent, 'name|value')).toBe('name\t|value')
  })

  it('indents every line of a selection but the blank ones', () => {
    expect(run(indent, '|- a\n\n- b|')).toBe('|\t- a\n\n\t- b|')
  })

  it('leaves out a line the selection only reaches the start of', () => {
    expect(run(indent, '|- a\n|- b')).toBe('|\t- a\n|- b')
  })
})

describe('outdent', () => {
  it('brings a nested item out a level', () => {
    expect(run(outdent, '- a\n\t- b|')).toBe('- a\n- b|')
  })

  it('numbers an item that joins the outer list', () => {
    expect(run(outdent, '1. a\n\t1. b|\n2. c')).toBe('1. a\n2. b|\n3. c')
  })

  it('renumbers the items left behind from 1', () => {
    expect(run(outdent, '1. a\n\t1. x\n\t2. y|\n\t3. z\n2. b')).toBe('1. a\n\t1. x\n2. y|\n\t1. z\n3. b')
  })

  it('changes nothing at the left margin', () => {
    expect(run(outdent, '- a|')).toBe('- a|')
  })

  it('steps a list indented with spaces back to its parent', () => {
    expect(run(outdent, '- a\n  - b\n    - c|')).toBe('- a\n  - b\n  - c|')
  })

  it('takes one tab stop off a plain line', () => {
    expect(run(outdent, '\t\tnote|')).toBe('\tnote|')
    expect(run(outdent, '      note|')).toBe('    note|')
  })

  it('brings every line of a selection out, keeping their shape', () => {
    expect(run(outdent, '- a\n\t|- b\n\t\t- c|')).toBe('- a\n|- b\n\t- c|')
  })
})

describe('deleteMarker', () => {
  it('takes the marker off right after it', () => {
    expect(run(deleteMarker, '- |')).toBe('|')
    expect(run(deleteMarker, '- [ ] |milk')).toBe('|milk')
  })

  it('keeps the indentation', () => {
    expect(run(deleteMarker, '- a\n\t1. |')).toBe('- a\n\t|')
  })

  it('takes one level off a plain line right after its indentation', () => {
    expect(run(deleteMarker, '- a\n\t\t|note')).toBe('- a\n\t|note')
  })

  it('leaves every other Backspace to the browser', () => {
    expect(run(deleteMarker, '- m|ilk')).toBeNull()
    expect(run(deleteMarker, '-| milk')).toBeNull()
    expect(run(deleteMarker, 'note|')).toBeNull()
    expect(run(deleteMarker, '|- |milk')).toBeNull()
  })
})

describe('expandBox', () => {
  it('turns [] at the start of a line into a checkbox', () => {
    expect(run(expandBox, '[]|')).toBe('- [ ] |')
    expect(run(expandBox, '\t[ ]|')).toBe('\t- [ ] |')
  })

  it('fills in a box typed after a marker', () => {
    expect(run(expandBox, '1. []|')).toBe('1. [ ] |')
  })

  it('turns [-] at the start of a line into a cancelled task', () => {
    expect(run(expandBox, '[-]|')).toBe('- [-] |')
    expect(run(expandBox, '- [-]|')).toBeNull()
  })

  it('turns [/] at the start of a line into a task in progress', () => {
    expect(run(expandBox, '[/]|')).toBe('- [/] |')
    expect(run(expandBox, '- [/]|')).toBeNull()
  })

  it('leaves a box that is already right, or mid-line, alone', () => {
    expect(run(expandBox, '- [ ]|')).toBeNull()
    expect(run(expandBox, 'see []|')).toBeNull()
  })
})

describe('toggleTasks', () => {
  it('makes a line a task', () => {
    expect(run(toggleTasks, 'buy milk|')).toBe('- [ ] buy milk|')
    expect(run(toggleTasks, '2. Follow up|')).toBe('2. [ ] Follow up|')
  })

  it('ticks a task, then clears it', () => {
    expect(run(toggleTasks, '- [ ] milk|')).toBe('- [x] milk|')
    expect(run(toggleTasks, '- [x] milk|')).toBe('- [ ] milk|')
  })

  it('makes the rest of a selection tasks before it ticks any', () => {
    expect(run(toggleTasks, '|- [ ] a\nb|')).toBe('|- [ ] a\n- [ ] b|')
  })

  it('ticks a whole selection while any is open', () => {
    expect(run(toggleTasks, '|- [x] a\n- [ ] b|')).toBe('|- [x] a\n- [x] b|')
  })

  it('ticks a task in progress', () => {
    expect(run(toggleTasks, '- [/] milk|')).toBe('- [x] milk|')
  })
})

describe('toggleCancelled', () => {
  it('cancels a task, whatever its box said', () => {
    expect(run(toggleCancelled, '- [ ] milk|')).toBe('- [-] milk|')
    expect(run(toggleCancelled, '- [/] milk|')).toBe('- [-] milk|')
    expect(run(toggleCancelled, '- [x] milk|')).toBe('- [-] milk|')
  })

  it('makes a plain line or a list item a cancelled task', () => {
    expect(run(toggleCancelled, 'Follow up|')).toBe('- [-] Follow up|')
    expect(run(toggleCancelled, '2. Follow up|')).toBe('2. [-] Follow up|')
  })

  it('takes it back to open when every line is cancelled', () => {
    expect(run(toggleCancelled, '- [-] milk|')).toBe('- [ ] milk|')
    expect(run(toggleCancelled, '|- [-] a\n- [ ] b|')).toBe('|- [-] a\n- [-] b|')
  })

  it('starts the next item open', () => {
    expect(run(enter, '- [-] gone|')).toBe('- [-] gone\n- [ ] |')
  })

  it('is ticked by toggleTasks, as not done', () => {
    expect(run(toggleTasks, '- [-] milk|')).toBe('- [x] milk|')
  })
})

describe('toggleProgress', () => {
  it('puts a task in progress, whatever its box said', () => {
    expect(run(toggleProgress, '- [ ] milk|')).toBe('- [/] milk|')
    expect(run(toggleProgress, '- [x] milk|')).toBe('- [/] milk|')
  })

  it('makes a plain line or a list item a task in progress', () => {
    expect(run(toggleProgress, 'Follow up|')).toBe('- [/] Follow up|')
    expect(run(toggleProgress, '2. Follow up|')).toBe('2. [/] Follow up|')
  })

  it('takes it back to open when every line is in progress', () => {
    expect(run(toggleProgress, '- [/] milk|')).toBe('- [ ] milk|')
    expect(run(toggleProgress, '|- [/] a\n- [ ] b|')).toBe('|- [/] a\n- [/] b|')
  })
})

describe('toggleInline', () => {
  const bold = (text: string) => run((s) => toggleInline(s, 'strong'), text)
  const style = (mark: InlineMark, text: string) => run((s) => toggleInline(s, mark), text)

  it('wraps the selection and keeps it on the text', () => {
    expect(bold('Reply to |Dina| today')).toBe('Reply to **|Dina|** today')
    expect(style('em', '|now|')).toBe('_|now|_')
    expect(style('strike', '|maybe|')).toBe('~~|maybe|~~')
    expect(style('code', 'run |pnpm dev|')).toBe('run `|pnpm dev|`')
  })

  it('takes the markup off when it is already there, inside or out', () => {
    expect(bold('Reply to **|Dina|** today')).toBe('Reply to |Dina| today')
    expect(bold('Reply to |**Dina**| today')).toBe('Reply to |Dina| today')
  })

  it('takes off an italic typed with a star, but not half a bold', () => {
    expect(style('em', '*|now|*')).toBe('|now|')
    expect(style('em', '**|now|**')).toBe('**_|now|_**')
  })

  it('works on the word at the caret', () => {
    expect(bold('Reply to Di|na')).toBe('Reply to **Di|na**')
    expect(bold('Reply to **Di|na**')).toBe('Reply to Di|na')
  })

  it('puts in an empty pair away from a word', () => {
    expect(bold('Reply |')).toBe('Reply **|**')
  })

  it('leaves the space at the ends of a selection outside', () => {
    expect(bold('a| word |b')).toBe('a **|word|** b')
  })

  it('wraps each line on its own, without its marker', () => {
    expect(bold('|- [ ] milk\n- eggs|')).toBe('- [ ] **|milk**\n- **eggs|**')
  })
})

describe('setBlock', () => {
  const turn = (kind: BlockKind, text: string) => run((s) => setBlock(s, kind), text)

  it('turns a line into a heading or a kind of list, keeping its text', () => {
    expect(turn('h2', 'Personal|')).toBe('## Personal|')
    expect(turn('task', '|Reply to Dina')).toBe('- [ ] |Reply to Dina')
    expect(turn('bullet', '1. [x] |done')).toBe('- |done')
  })

  it('numbers the lines it turns into a list', () => {
    expect(turn('number', '|a\nb\nc|')).toBe('|1. a\n2. b\n3. c|')
  })

  it('carries on the numbered list above', () => {
    expect(turn('number', '1. a\nb|')).toBe('1. a\n2. b|')
  })

  it('keeps a list item indented, but puts a heading at the margin', () => {
    expect(turn('task', '- a\n\t- b|')).toBe('- a\n\t- [ ] b|')
    expect(turn('h1', '\t- b|')).toBe('# b|')
  })

  it('turns lines that are all that kind back into text', () => {
    expect(turn('task', '- [ ] |milk')).toBe('|milk')
    expect(turn('h2', '## Personal|')).toBe('Personal|')
  })
})

describe('blockKind', () => {
  it('names what a line is', () => {
    expect(['note', '# a', '### a', '#### a', '- a', '2. a', '- [x] a', '\t# a'].map(blockKind)).toEqual([
      'text',
      'h1',
      'h3',
      'h3',
      'bullet',
      'number',
      'task',
      'text',
    ])
  })
})

describe('textEdit', () => {
  it('finds the one run that changed', () => {
    expect(textEdit('- a\n- b', '- a\n\t- b')).toEqual({ start: 4, end: 4, text: '\t' })
    expect(textEdit('- [ ] a', '- [x] a')).toEqual({ start: 3, end: 4, text: 'x' })
    expect(textEdit('- |', '')).toEqual({ start: 0, end: 3, text: '' })
  })
})
