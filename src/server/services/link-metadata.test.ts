// The link preview fetch, with the network stubbed: which hosts it refuses in
// any notation the URL parser accepts, and how it follows redirects.
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Mock } from 'vitest'
import { fetchLinkMetadata } from './link-metadata'

const page = (body: string) => new Response(body, { headers: { 'content-type': 'text/html; charset=utf-8' } })
const redirect = (location: string, status = 302) => new Response(null, { status, headers: { location } })

const EMPTY = { title: null, description: null, siteName: null, imageUrl: null, faviconUrl: null }

let fetchMock: Mock<typeof fetch>
// Each fetch answers with the next response, then an empty page.
function stubFetch(...responses: Response[]) {
  fetchMock = vi.fn<typeof fetch>(async () => responses.shift() ?? page(''))
  vi.stubGlobal('fetch', fetchMock)
}
const fetched = () => fetchMock.mock.calls.map(([input]) => String(input))

afterEach(() => {
  vi.unstubAllGlobals()
})

const PRIVATE_URLS = [
  'http://localhost/',
  'http://localhost./',
  'http://app.localhost/',
  'http://printer.local/',
  'http://metadata.google.internal/',
  'http://127.0.0.1/',
  'http://2130706433/',
  'http://0x7f.1/',
  'http://0177.0.0.1/',
  'http://0/',
  'http://10.1.2.3/',
  'http://100.64.0.1/',
  'http://169.254.169.254/latest/meta-data/',
  'http://172.16.0.1/',
  'http://192.168.1.1/',
  'http://198.18.0.1/',
  'http://224.0.0.1/',
  'http://255.255.255.255/',
  'http://[::1]/',
  'http://[::]/',
  'http://[::ffff:127.0.0.1]/',
  'http://[fe80::1]/',
]

describe('fetchLinkMetadata', () => {
  it('reads a public page, fetching with manual redirects', async () => {
    stubFetch(page('<meta property="og:title" content="Hello"><meta property="og:image" content="/img.png">'))
    const meta = await fetchLinkMetadata('https://example.com/post')
    expect(meta.title).toBe('Hello')
    expect(meta.imageUrl).toBe('https://example.com/img.png')
    expect(fetched()).toEqual(['https://example.com/post'])
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ redirect: 'manual' })
  })

  describe('private hosts', () => {
    it.each(PRIVATE_URLS)('never fetches %s', async (url) => {
      stubFetch()
      expect(await fetchLinkMetadata(url)).toEqual(EMPTY)
      expect(fetchMock).not.toHaveBeenCalled()
    })

    it.each(['http://172.32.0.1/', 'http://100.128.0.1/', 'http://8.8.8.8/'])(
      'still fetches %s, next to a blocked range',
      async (url) => {
        stubFetch(page('<title>Up</title>'))
        expect((await fetchLinkMetadata(url)).title).toBe('Up')
        expect(fetchMock).toHaveBeenCalledTimes(1)
      },
    )
  })

  describe('redirects', () => {
    it('follows a redirect to another public page', async () => {
      stubFetch(redirect('/final', 301), page('<title>Final</title><link rel="icon" href="/favicon.ico">'))
      const meta = await fetchLinkMetadata('https://example.com/start')
      expect(meta.title).toBe('Final')
      expect(meta.faviconUrl).toBe('https://example.com/favicon.ico')
      expect(fetched()).toEqual(['https://example.com/start', 'https://example.com/final'])
    })

    it('refuses a redirect to a private host', async () => {
      stubFetch(redirect('http://169.254.169.254/latest/meta-data/'))
      expect(await fetchLinkMetadata('https://example.com/r')).toEqual(EMPTY)
      expect(fetched()).toEqual(['https://example.com/r'])
      expect(fetchMock.mock.calls[0][1]).toMatchObject({ redirect: 'manual' })
    })

    it('refuses a redirect to an IP literal in another notation', async () => {
      stubFetch(redirect('http://2130706433/admin'))
      expect(await fetchLinkMetadata('https://example.com/r')).toEqual(EMPTY)
      expect(fetched()).toEqual(['https://example.com/r'])
      expect(fetchMock.mock.calls[0][1]).toMatchObject({ redirect: 'manual' })
    })

    it("refuses a redirect to a scheme that isn't http(s)", async () => {
      stubFetch(redirect('file:///etc/passwd'))
      expect(await fetchLinkMetadata('https://example.com/r')).toEqual(EMPTY)
      expect(fetchMock).toHaveBeenCalledTimes(1)
    })

    it('gives up after too many redirects', async () => {
      stubFetch(...Array.from({ length: 10 }, (_, n) => redirect(`/hop${n}`)))
      expect(await fetchLinkMetadata('https://example.com/')).toEqual(EMPTY)
      expect(fetchMock).toHaveBeenCalledTimes(6)
    })

    it('gives up on a redirect with no Location', async () => {
      stubFetch(new Response(null, { status: 302 }))
      expect(await fetchLinkMetadata('https://example.com/')).toEqual(EMPTY)
      expect(fetchMock).toHaveBeenCalledTimes(1)
    })
  })
})
