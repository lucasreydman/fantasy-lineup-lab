#!/usr/bin/env node
// Pull Sleeper league chat into a Markdown file.
//
// Usage:
//   SLEEPER_TOKEN=eyJ... node scripts/sleeper-chat.mjs [out.md]
//
// SLEEPER_TOKEN is the `Authorization` header of any sleeper.com/graphql request
// (browser dev tools → Network, while logged in). It is never written to disk.
// The chat endpoint is Sleeper's private GraphQL API: undocumented, may change.

const LEAGUES = [
  { name: 'LPFFL', id: '1312075261067415552' },
  { name: 'TPFFL', id: '1344177052479139840' },
  { name: 'LPFFL (2025)', id: '1264748568481112064' },
]

const token = process.env.SLEEPER_TOKEN?.trim()
if (!token) {
  console.error('Set SLEEPER_TOKEN to your Sleeper Authorization header value.')
  process.exit(1)
}
const out = process.argv[2] ?? 'sleeper-chats.md'
const FIELDS = 'message_id author_display_name created text'

async function gql(query) {
  const res = await fetch('https://sleeper.com/graphql', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: token },
    body: JSON.stringify({ operationName: 'messages', variables: {}, query }),
  })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  const json = await res.json()
  if (json.errors?.length) throw new Error(json.errors.map((e) => e.message).join('; '))
  return json.data.messages ?? []
}

// Page backwards through history with `before`; if Sleeper rejects that
// argument, fall back to the single page it returns by default.
async function fetchAll(leagueId) {
  const seen = new Map()
  let before = null
  let paged = true
  for (let page = 0; page < 500; page++) {
    const args = `parent_id: "${leagueId}"${before ? `, before: "${before}"` : ''}`
    let batch
    try {
      batch = await gql(`query messages { messages(${args}) { ${FIELDS} } }`)
    } catch (e) {
      if (before && !/unauthorized/i.test(e.message)) { paged = false; break }
      throw e
    }
    const fresh = batch.filter((m) => !seen.has(m.message_id))
    if (!fresh.length) break
    for (const m of fresh) seen.set(m.message_id, m)
    before = fresh.reduce((a, m) => (Number(m.created) < Number(a.created) ? m : a)).message_id
    await new Promise((r) => setTimeout(r, 300))
  }
  const msgs = [...seen.values()].sort((a, b) => Number(a.created) - Number(b.created))
  return { msgs, paged }
}

const fmt = (ms) => new Date(Number(ms)).toISOString().replace('T', ' ').slice(0, 16) + ' UTC'
const esc = (s) => (s ?? '').replace(/\r?\n/g, '  \n> ')

const sections = []
for (const l of LEAGUES) {
  process.stderr.write(`${l.name}… `)
  try {
    const { msgs, paged } = await fetchAll(l.id)
    console.error(`${msgs.length} messages${paged ? '' : ' (latest page only)'}`)
    const body = msgs.map((m) => `**${m.author_display_name ?? 'unknown'}** · ${fmt(m.created)}\n> ${esc(m.text) || '_(attachment / no text)_'}`)
    sections.push(`## ${l.name}\n\n_League ${l.id} · ${msgs.length} messages_\n\n${body.join('\n\n')}`)
  } catch (e) {
    console.error(`failed: ${e.message}`)
    sections.push(`## ${l.name}\n\n_Failed: ${e.message}_`)
  }
}

const { writeFileSync } = await import('node:fs')
writeFileSync(out, `# Sleeper league chats\n\n_Pulled ${new Date().toISOString()}_\n\n${sections.join('\n\n---\n\n')}\n`)
console.error(`Wrote ${out}`)
