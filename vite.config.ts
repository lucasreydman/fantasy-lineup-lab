import { execSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig, type Plugin } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'

/** Serve api/*.ts (Vercel functions) from the dev server, so `npm run dev` is the whole app. */
function devApi(): Plugin {
  return {
    name: 'dev-api',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const url = new URL(req.url ?? '/', 'http://localhost')
        const m = url.pathname.match(/^\/api\/([a-z0-9-]+)$/)
        if (!m) return next()
        try {
          const mod = await server.ssrLoadModule(`/api/${m[1]}.ts`)
          const r: Response = await mod.GET(new Request(url))
          res.statusCode = r.status
          r.headers.forEach((v, k) => res.setHeader(k, v))
          res.end(Buffer.from(await r.arrayBuffer()))
        } catch (e) {
          res.statusCode = 500
          res.end(String(e))
        }
      })
    },
  }
}

/**
 * v1.<number of commits>. Vercel copies only the last few commits, so the rest are
 * fetched first (the repo is public). '' rather than a wrong number if that fails.
 */
function version(): string {
  const git = (args: string) => execSync(`git ${args}`, { stdio: ['ignore', 'pipe', 'ignore'], timeout: 30_000 }).toString().trim()
  try {
    if (git('rev-parse --is-shallow-repository') === 'true') {
      const { VERCEL_GIT_REPO_OWNER: owner, VERCEL_GIT_REPO_SLUG: repo, VERCEL_GIT_COMMIT_SHA: sha } = process.env
      git(`fetch --unshallow --filter=tree:0 https://github.com/${owner}/${repo}.git ${sha}`)
    }
    return `v1.${git('rev-list --count HEAD')}`
  } catch {
    console.warn('No version number: git history not available')
    return ''
  }
}

/**
 * The stylesheet goes after the opening screen, which has its own few styles: a browser draws nothing until every
 * stylesheet above it is in. The app waits for it (src/main.tsx).
 */
const stylesLast = (): Plugin => ({
  name: 'styles-last',
  transformIndexHtml: {
    order: 'post',
    handler(html) {
      const links = html.match(/<link rel="stylesheet"[^>]*>/g) ?? []
      return links.reduce((page, link) => page.replace(link, ''), html).replace('</body>', () => `${links.join('')}</body>`)
    },
  },
})

/** /invite: the same app, with a card that says you're invited when the link is pasted in a chat. Copied from /share (public/share.html). */
const invitePage = (): Plugin => ({
  name: 'invite-page',
  apply: 'build',
  enforce: 'post',
  writeBundle({ dir }) {
    const swap = (page: string, from: string, to: string) => {
      if (!page.includes(from)) throw new Error(`index.html no longer has ${from}`)
      return page.replace(from, to)
    }
    let page = readFileSync(`${dir}/index.html`, 'utf8')
    page = swap(page, 'property="og:title" content="Lineup Lab"', 'property="og:title" content="You\'re invited to Lineup Lab (early access)"')
    page = swap(page, 'vercel.app/og.png', 'vercel.app/invite.png')
    page = swap(page, 'content="Lineup Lab: set your best lineup"', 'content="You\'re invited to Lineup Lab, early access"')
    writeFileSync(`${dir}/invite.html`, page)
  },
})

export default defineConfig({
  define: { __APP_VERSION__: JSON.stringify(version()) },
  plugins: [
    react(),
    tailwindcss(),
    devApi(),
    stylesLast(),
    invitePage(),
    VitePWA({
      registerType: 'autoUpdate',
      // Registered in src/lib/update.ts, which also reloads into a new version.
      injectRegister: false,
      includeAssets: ['favicon.svg', 'mark.svg', 'icon.svg', 'apple-touch-icon.png'],
      manifest: {
        name: 'Lineup Lab',
        short_name: 'Lineup Lab',
        description: 'Who to start, who to pick up and whether a trade helps, for your Sleeper leagues.',
        id: '/',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        orientation: 'portrait',
        background_color: '#0b1533',
        theme_color: '#0b1533',
        categories: ['sports', 'utilities'],
        icons: [
          { src: '/pwa-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/pwa-512.png', sizes: '512x512', type: 'image/png' },
          { src: '/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        // A new version takes over as soon as it's saved. The plugin only sets these itself when it does the registering.
        skipWaiting: true,
        clientsClaim: true,
        // The name of the app's own saved files. A new one has every browser fetch them all again and delete the old
        // set, which could hold a page in place of a script (1 January 2027). The feeds' caches below keep their names.
        cacheId: 'lineuplab-2',
        cleanupOutdatedCaches: true,
        globPatterns: ['**/*.{js,css,html,woff2}'],
        // A page has the same address in every version, so while a deploy switches over, a new worker can be handed the
        // old one, which asks for files that are gone. With its fingerprint here the browser refuses it: the install
        // fails, the old version stays, and it's tried again a minute later (src/lib/update.ts). It only works where
        // Vercel serves the pages untouched: previews get its toolbar added, and would never update. If the toolbar is
        // ever turned on for the live site, this has to go.
        manifestTransforms: [
          (manifest) => ({
            manifest: manifest.map((file) =>
              file.url.endsWith('.html') && process.env.VERCEL_ENV !== 'preview' ? { ...file, integrity: `sha256-${createHash('sha256').update(readFileSync(`dist/${file.url}`)).digest('base64')}` } : file,
            ),
            warnings: [],
          }),
        ],
        navigateFallback: '/index.html',
        navigateFallbackDenylist: [/^\/api\//],
        runtimeCaching: [
          {
            // Game clocks, apart from the feeds below: trade history asks for every week of the season at once.
            urlPattern: ({ url, sameOrigin }) => sameOrigin && url.pathname === '/api/live',
            handler: 'NetworkFirst',
            options: { cacheName: 'lineuplab-live', networkTimeoutSeconds: 8, expiration: { maxEntries: 20, maxAgeSeconds: 86400 } },
          },
          {
            // What players were worth in dynasty leagues on past days: never changes, and there can be a hundred of them.
            urlPattern: ({ url, sameOrigin }) => sameOrigin && url.pathname === '/api/dynasty' && url.searchParams.has('day'),
            handler: 'CacheFirst',
            options: { cacheName: 'lineuplab-dynasty', expiration: { maxEntries: 200, maxAgeSeconds: 30 * 86400, purgeOnQuotaError: true } },
          },
          {
            // The projections. Kept apart so nothing pushes them out, and for two weeks: the app says how old they are.
            urlPattern: ({ url, sameOrigin }) => sameOrigin && url.pathname === '/api/lazer',
            handler: 'NetworkFirst',
            options: {
              cacheName: 'lineuplab-lazer',
              networkTimeoutSeconds: 12,
              expiration: { maxEntries: 1, maxAgeSeconds: 14 * 86400 },
              plugins: [
                {
                  // An error page counts as no answer, so the copy on the device is used. Copied into the worker as text.
                  fetchDidSucceed: async ({ response }) => {
                    if (!response.ok) throw new Error(String(response.status))
                    return response
                  },
                  // An answer that may lack a week is shown, but never replaces the copy on the device.
                  cacheWillUpdate: async ({ response }) => (response.ok && !/no-store/.test(response.headers.get('cache-control') ?? '') ? response : null),
                },
              ],
            },
          },
          {
            // Our other feeds: fresh when online, last good copy when not. Not the player list: the app keeps its own copy.
            urlPattern: ({ url, sameOrigin }) => sameOrigin && url.pathname.startsWith('/api/') && url.pathname !== '/api/players' && url.pathname !== '/api/lazer',
            handler: 'NetworkFirst',
            options: { cacheName: 'lineuplab-api', networkTimeoutSeconds: 8, expiration: { maxEntries: 10, maxAgeSeconds: 86400 } },
          },
          {
            // Finished weeks' stats and projections (marked by the app, about 1 MB each): kept, and looked at again after a week.
            urlPattern: /^https:\/\/api\.sleeper\.(app|com)\/(stats|projections)\/.*&final=1$/,
            handler: 'CacheFirst',
            options: { cacheName: 'sleeper-stats', expiration: { maxEntries: 40, maxAgeSeconds: 7 * 86400, purgeOnQuotaError: true } },
          },
          {
            // Which week it is: an old copy would open the app on last week, so only when there's no connection at all.
            urlPattern: /^https:\/\/api\.sleeper\.app\/v1\/state\/nfl$/,
            handler: 'NetworkFirst',
            options: { cacheName: 'sleeper-state', expiration: { maxEntries: 1, maxAgeSeconds: 7 * 86400 } },
          },
          {
            // Sleeper league data + projections (the 15 MB player DB is cached by the app itself). Kept a week, so
            // the app still opens offline days later.
            urlPattern: /^https:\/\/api\.sleeper\.(app|com)\/(?!v1\/players\/nfl$).*/,
            handler: 'NetworkFirst',
            options: {
              cacheName: 'sleeper-api',
              networkTimeoutSeconds: 8,
              expiration: { maxEntries: 600, maxAgeSeconds: 7 * 86400 },
              // After a tap on Refresh the address ends in its time (src/lib/refresh.ts). Kept without it, so there's one
              // copy of each. `fresh` is looked up as it is, and so never found: that one waits for Sleeper.
              // This function is copied into the service worker as text: nothing from this file can be used in it.
              plugins: [
                {
                  cacheKeyWillBeUsed: async ({ request, mode }) =>
                    mode === 'read' && /[?&]fresh=\d+$/.test(request.url) ? request : request.url.replace(/[?&](fresh|since)=\d+$/, ''),
                  // Marked as kept, so the app knows its injury tags may be old (src/lib/sleeper.ts).
                  cachedResponseWillBeUsed: async ({ cachedResponse }) =>
                    cachedResponse && new Response(cachedResponse.body, { headers: { 'content-type': 'application/json', 'x-kept': '1' } }),
                },
              ],
            },
          },
          {
            urlPattern: /^https:\/\/sleepercdn\.com\//,
            handler: 'CacheFirst',
            options: { cacheName: 'sleeper-images', expiration: { maxEntries: 800, maxAgeSeconds: 30 * 86400 } },
          },
        ],
      },
    }),
  ],
})
