import { describe, expect, it } from 'vitest'
import { appPath, appUrl, legacyRedirect, toPublicPath, toRouterPath } from './app-paths'

describe('toPublicPath / toRouterPath', () => {
  const pairs: Array<[router: string, publicPath: string]> = [
    ['/', '/app'],
    ['/focus', '/app/focus'],
    ['/focus/history', '/app/focus/history'],
    ['/projects/p1', '/app/projects/p1'],
    ['/settings', '/app/settings'],
    ['/welcome', '/'],
    ['/login', '/login'],
    ['/signup', '/signup'],
    ['/consent', '/consent'],
    ['/api/mcp', '/api/mcp'],
    ['/api/auth/callback/google', '/api/auth/callback/google'],
    ['/.well-known/oauth-authorization-server', '/.well-known/oauth-authorization-server'],
  ]

  it.each(pairs)('maps %s to %s and back', (router, publicPath) => {
    expect(toPublicPath(router)).toBe(publicPath)
    expect(toRouterPath(publicPath)).toBe(router)
  })

  it('takes /app/ with a trailing slash as the app home', () => {
    expect(toRouterPath('/app/')).toBe('/')
  })

  it("doesn't mistake a path that only starts with the same letters", () => {
    expect(toRouterPath('/apple-touch-icon.png')).toBe('/apple-touch-icon.png')
    expect(toPublicPath('/apix')).toBe('/app/apix')
  })
})

describe('appPath / appUrl', () => {
  it('prefixes app paths and keeps the query string', () => {
    expect(appPath('/focus')).toBe('/app/focus')
    expect(appPath('/?task=t1')).toBe('/app?task=t1')
    expect(appPath('/settings?google=connected')).toBe('/app/settings?google=connected')
  })

  it('builds absolute links from an origin with or without a trailing slash', () => {
    expect(appUrl('https://todo.test/', '/projects/p1')).toBe('https://todo.test/app/projects/p1')
    expect(appUrl('https://todo.test', '/')).toBe('https://todo.test/app')
  })
})

describe('legacyRedirect', () => {
  const to = (href: string) => legacyRedirect(new URL(href, 'https://todo.test'))

  it('sends the old app screens under /app, keeping the rest of the URL', () => {
    expect(to('/focus')).toBe('/app/focus')
    expect(to('/focus/history')).toBe('/app/focus/history')
    expect(to('/projects/p1?view=board')).toBe('/app/projects/p1?view=board')
    expect(to('/notebook/n1')).toBe('/app/notebook/n1')
  })

  it("sends the old home's task and new-task links to the app", () => {
    expect(to('/?task=t1')).toBe('/app?task=t1')
    expect(to('/?new=1')).toBe('/app?new=1')
  })

  it('sends /welcome to the landing page at /', () => {
    expect(to('/welcome')).toBe('/')
    expect(to('/welcome?ref=x')).toBe('/?ref=x')
  })

  it('leaves the current URLs alone', () => {
    for (const href of ['/', '/?utm_source=x', '/app', '/app/focus', '/login', '/api/mcp', '/.well-known/x', '/assets/a.js', '/allx'])
      expect(to(href)).toBeNull()
  })
})
