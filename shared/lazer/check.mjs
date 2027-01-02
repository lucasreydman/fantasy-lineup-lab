// Has this copy been edited? node check.mjs in an app's tests; exits 1 if so. In LAZER, node contract/check.mjs --write after a change.
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'

const at = (f) => new URL(f, import.meta.url)
// line endings don't count: git changes them on Windows
export const hash = () => createHash('sha256').update(['lazer.ts', 'cases.json'].map((f) => readFileSync(at(f), 'utf8').replaceAll('\r\n', '\n')).join('\0')).digest('hex')
export const good = () => readFileSync(at('HASH'), 'utf8').trim() === hash()
if (process.argv[1]?.replaceAll('\\', '/').endsWith('/check.mjs')) {
  if (process.argv.includes('--write')) writeFileSync(at('HASH'), `${hash()}\n`)
  else if (!good()) { console.error('This copy of the LAZER contract was edited. Copy the folder again from lazer-projection-model/contract.'); process.exit(1) }
}
