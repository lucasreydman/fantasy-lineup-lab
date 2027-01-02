import { expect, it } from 'vitest'
import config from '../../vercel.json'

it('opens the app on any page address, and never answers for a file that is missing', () => {
  // Vercel looks for a real file first. What's left goes to the first rewrite that fits; with none, it's a 404.
  const goesTo = (path: string) => config.rewrites.find((r) => new RegExp(`^${r.source}$`).test(path))?.destination
  for (const page of ['/', '/somewhere', '/some/where']) expect(goesTo(page)).toBe('/index.html')
  expect([goesTo('/invite'), goesTo('/share')]).toEqual(['/$1.html', '/$1.html'])
  // A page saved as a script by the service worker breaks the app for good (1 January 2027).
  for (const file of ['/assets/nope-123.js', '/assets/nope', '/sw.js', '/workbox-1a2b.js', '/nope.png', '/api/nope']) expect(goesTo(file)).toBeUndefined()
})
