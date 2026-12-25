// What's new in the private Discord server, in every text channel. A message is done once the bot has replied to it.
//   node scripts/inbox.mjs                                  everything not answered yet, oldest first
//   node scripts/inbox.mjs reply <channel> <id> card.json   answers one: { "notice": "✅ Fixed", "text": "What changed." }
//   node scripts/inbox.mjs call <METHOD> <path> [body.json]   anything else the bot can do, such as adding a channel; {server} is its server's id
//   node scripts/inbox.mjs token                            saves the bot's token from the clipboard, without showing it (Windows)
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ENV = fileURLToPath(new URL('../.env.local', import.meta.url))
const PAGES = 10 // Of 100 messages.
const ORANGE = 0xff7a1a
if (existsSync(ENV)) process.loadEnvFile(ENV)

async function discord(path, { token = process.env.DISCORD_BOT_TOKEN, body, method = body ? 'POST' : 'GET' } = {}) {
  if (!token) throw new Error('No bot token on this computer: copy it, then run `node scripts/inbox.mjs token`')
  const ask = () =>
    fetch(`https://discord.com/api/v10/${path}`, {
      method,
      body: body && JSON.stringify(body),
      headers: { authorization: `Bot ${token}`, 'content-type': 'application/json' },
      signal: AbortSignal.timeout(15_000),
    })
  let res = await ask()
  for (let tries = 0; res.status === 429 && tries < 4; tries++) {
    await new Promise((done) => setTimeout(done, ((Number(res.headers.get('retry-after')) || 1) + 0.2) * 1000))
    res = await ask()
  }
  if (!res.ok) throw new Error(`Discord ${res.status}: ${(await res.text()).slice(0, 300)}`)
  return res.status === 204 ? null : res.json()
}

async function saveToken() {
  const shell = (command) => execFileSync('powershell', ['-NoProfile', '-Command', command], { encoding: 'utf8' })
  const token = shell('Get-Clipboard -Raw').trim()
  if (!/^[\w-]{20,}\.[\w-]{5,}\.[\w-]{20,}$/.test(token)) throw new Error("What's on the clipboard isn't a bot token. Press Copy next to it and run this again")
  const bot = await discord('users/@me', { token })
  const kept = existsSync(ENV) ? readFileSync(ENV, 'utf8').split(/\r?\n/).filter((l) => l && !l.startsWith('DISCORD_BOT_TOKEN=')) : []
  writeFileSync(ENV, [...kept, `DISCORD_BOT_TOKEN=${token}`, ''].join('\n'))
  shell('Set-Clipboard -Value " "')
  console.log(`Saved the token for ${bot.username}, and cleared the clipboard`)
}

async function save({ id, url, filename }) {
  const res = await fetch(url, { signal: AbortSignal.timeout(60_000) })
  if (!res.ok) return `COULD NOT OPEN ${filename} (${res.status})`
  const folder = join(tmpdir(), 'lineup-lab-inbox')
  mkdirSync(folder, { recursive: true })
  const file = join(folder, `${id}-${filename.replace(/[^\w.-]/g, '_')}`)
  writeFileSync(file, Buffer.from(await res.arrayBuffer()))
  return `FILE ${file}`
}

async function unanswered(channel, bot) {
  const all = []
  for (let page = 0; page < PAGES; page++) {
    const before = all.length ? `&before=${all.at(-1).id}` : ''
    const batch = await discord(`channels/${channel}/messages?limit=100${before}`)
    all.push(...batch)
    if (batch.length < 100) break
  }
  const done = new Set(all.filter((m) => m.author.id === bot).map((m) => m.message_reference?.message_id))
  // 0 is an ordinary message and 19 a reply. The rest are Discord's own, such as someone joining.
  return all.filter((m) => !m.author.bot && !done.has(m.id) && (m.type === 0 || m.type === 19)).reverse()
}

/** The one server the bot is in, and its text channels. */
async function server() {
  const guilds = await discord('users/@me/guilds')
  if (guilds.length !== 1) throw new Error(`The bot should be in one server, not ${guilds.length}`)
  const [guild, channels] = await Promise.all([discord(`guilds/${guilds[0].id}`), discord(`guilds/${guilds[0].id}/channels`)])
  return { id: guild.id, owner: guild.owner_id, channels: channels.filter((c) => c.type === 0) }
}

async function list() {
  const [{ owner, channels }, bot] = await Promise.all([server(), discord('users/@me')])
  let count = 0
  for (const c of channels) {
    for (const m of await unanswered(c.id, bot.id)) {
      count++
      // A forwarded message keeps its words and pictures in a snapshot.
      const parts = [m, ...(m.message_snapshots ?? []).map((s) => s.message)]
      console.log(`\n===== #${c.name} ${m.id} · ${m.timestamp.slice(0, 16)}Z · ${m.author.id === owner ? 'from the owner' : 'from SOMEONE ELSE'}`)
      for (const p of parts) {
        if (p.content) console.log(p.content)
        for (const a of p.attachments ?? []) console.log(await save(a))
      }
    }
  }
  console.log(`\n${count} new in ${channels.map((c) => `#${c.name}`).join(', ')}`)
}

async function reply(name, id, file) {
  const channel = (await server()).channels.find((c) => c.name === name?.replace(/^#/, ''))
  if (!channel || !id || !file) throw new Error('Usage: reply <channel> <id> <card.json>')
  const { notice, text } = JSON.parse(readFileSync(file, 'utf8'))
  await discord(`channels/${channel.id}/messages`, {
    body: {
      content: notice,
      embeds: [{ description: text, color: ORANGE }],
      message_reference: { message_id: id },
      allowed_mentions: { parse: [], replied_user: true },
    },
  })
  console.log(`Answered ${id} in #${channel.name}`)
}

async function call(method, path, file) {
  if (!method || !path) throw new Error('Usage: call <METHOD> <path> [body.json]')
  const to = path.includes('{server}') ? path.replace('{server}', (await server()).id) : path
  console.log(JSON.stringify(await discord(to, { method, body: file && JSON.parse(readFileSync(file, 'utf8')) }), null, 1))
}

const [command, ...rest] = process.argv.slice(2)
try {
  if (command === 'token') await saveToken()
  else if (command === 'reply') await reply(...rest)
  else if (command === 'call') await call(...rest)
  else if (!command) await list()
  else throw new Error(`Unknown command: ${command}`)
} catch (e) {
  console.error(e.message)
  process.exitCode = 1
}
