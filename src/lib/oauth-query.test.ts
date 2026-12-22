import { createMemoryHistory, createRootRoute, createRoute, createRouter } from '@tanstack/react-router'
import { describe, expect, it } from 'vitest'
import { pickSigned, unfoldSignedParams } from './oauth-query'

// The shape Better Auth sends to /consent, where the signed names are a repeated `ba_param`.
const signed =
  'response_type=code&redirect_uri=https%3A%2F%2Fhub.example.com%2Foauth%2Fcallback&state=s1&client_id=c1' +
  '&scope=openid+profile+email+offline_access&exp=1797908029&ba_iat=1797907429979' +
  '&ba_param=ba_iat&ba_param=ba_param&ba_param=client_id&ba_param=exp&ba_param=redirect_uri' +
  '&ba_param=response_type&ba_param=scope&ba_param=state&sig=abc%3D'

describe('unfoldSignedParams', () => {
  it('turns a folded ba_param list back into repeated keys', () => {
    const folded = new URLSearchParams(signed)
    const names = folded.getAll('ba_param')
    folded.delete('ba_param')
    folded.set('ba_param', JSON.stringify(names))
    const url = new URL(`https://todo.example.com/consent?${folded}`)
    expect(new URLSearchParams(unfoldSignedParams(url).search).getAll('ba_param')).toEqual(names)
    expect(pickSigned(url.search)).toContain('client_id=c1')
  })

  it('leaves other URLs alone', () => {
    for (const href of ['https://todo.example.com/app?tab=today', `https://todo.example.com/consent?${signed}`]) {
      expect(unfoldSignedParams(new URL(href)).href).toBe(href)
    }
  })

  // The server redirects any request whose URL isn't what the router would
  // build for it. With the output rewrite, a signed query must build back to itself.
  it('keeps the router from redirecting a signed query', () => {
    const rootRoute = createRootRoute()
    const consent = createRoute({ getParentRoute: () => rootRoute, path: '/consent' })
    const router = createRouter({
      routeTree: rootRoute.addChildren([consent]),
      history: createMemoryHistory({ initialEntries: [`/consent?${signed}`] }),
      rewrite: { output: ({ url }) => unfoldSignedParams(url) },
    })
    const next = router.latestLocation
    const canonical = router.buildLocation({ to: next.pathname, search: true, params: true, hash: true, state: true })
    expect(canonical.publicHref).toBe(next.publicHref)
  })
})
