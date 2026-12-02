import { describe, expect, it } from 'vitest'
import { buildProjectTree } from './project-tree'
import { availableTags, defaultTagColor, normTagName, resolveTagNames, scopeChain, tagKey } from './tags'

const p = (id: string, parentId: string | null = null) => ({ id, parentId })
const tag = (id: string, name: string, projectId: string | null = null) => ({ id, name, projectId })

// Work › Clients › Acme, and Home.
const tree = buildProjectTree([p('work'), p('clients', 'work'), p('acme', 'clients'), p('home')])

describe('names', () => {
  it('trims and drops one leading #', () => {
    expect(normTagName('  #visit ')).toBe('visit')
    expect(normTagName('##visit')).toBe('#visit')
    expect(normTagName('# visit')).toBe('visit')
    expect(normTagName(' # ')).toBe('')
  })

  it('folds ASCII case only, as SQLite lower() does', () => {
    expect(tagKey('Visit')).toBe('visit')
    expect(tagKey('ÄRGER')).toBe('Ärger')
    expect(tagKey('#Visit')).toBe('#visit')
  })
})

describe('scopes', () => {
  it('walks from the project up to universal, nearest first', () => {
    expect(scopeChain(tree, 'acme')).toEqual(['acme', 'clients', 'work', null])
    expect(scopeChain(tree, 'home')).toEqual(['home', null])
    expect(scopeChain(tree, null)).toEqual([null])
  })

  it('has only universal for a project the tree does not hold', () => {
    expect(scopeChain(tree, 'archived')).toEqual([null])
  })

  it("offers a project's tags, its parents' and the universal ones, nearest first", () => {
    const tags = [
      tag('u', 'errand'),
      tag('w', 'meeting', 'work'),
      tag('a', 'invoice', 'acme'),
      tag('h', 'garden', 'home'),
      tag('c', 'brief', 'clients'),
    ]
    expect(availableTags(tags, tree, 'acme').map((t) => t.id)).toEqual(['a', 'c', 'w', 'u'])
    expect(availableTags(tags, tree, 'work').map((t) => t.id)).toEqual(['w', 'u'])
    expect(availableTags(tags, tree, null).map((t) => t.id)).toEqual(['u'])
  })
})

describe('resolveTagNames', () => {
  const tags = [
    tag('u-visit', 'visit'),
    tag('w-visit', 'Visit', 'work'),
    tag('h-visit', 'visit', 'home'),
    tag('u-input', 'input'),
  ]
  const resolve = (names: string[], projectId: string | null, current?: string[]) =>
    resolveTagNames(names, { tags, tree, projectId, current })

  it('takes the nearest scope that has the name', () => {
    expect(resolve(['visit'], 'acme')).toEqual([{ name: 'Visit', key: 'visit', id: 'w-visit' }])
    expect(resolve(['VISIT'], 'home')[0].id).toBe('h-visit')
    expect(resolve(['visit'], null)[0].id).toBe('u-visit')
  })

  it('keeps a tag the row already carries, whatever its scope', () => {
    expect(resolve(['visit'], 'acme', ['h-visit'])[0].id).toBe('h-visit')
  })

  it('makes a new universal tag for a name nobody has', () => {
    expect(resolve(['#Deploy '], 'acme')).toEqual([{ name: 'Deploy', key: 'deploy', id: null }])
  })

  it('dedupes by name and drops blanks', () => {
    expect(resolve(['input', 'Input', ' ', '#'], null)).toEqual([{ name: 'input', key: 'input', id: 'u-input' }])
  })

  it("ignores the tags of a project the tree doesn't hold", () => {
    const withArchived = [...tags, tag('old', 'legacy', 'archived')]
    expect(resolveTagNames(['legacy'], { tags: withArchived, tree, projectId: 'archived' })[0].id).toBeNull()
  })
})

describe('defaultTagColor', () => {
  it('is stable, the same for any spelling, and never slate', () => {
    expect(defaultTagColor('Visit')).toBe(defaultTagColor('#visit'))
    const colors = new Set(['a', 'b', 'c', 'visit', 'input', 'bunyan', 'errand', 'home'].map(defaultTagColor))
    expect(colors.has('slate')).toBe(false)
    expect(colors.size).toBeGreaterThan(1)
  })
})
