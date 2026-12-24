/**
 * The app's color schemes: Night game, which is the brand, and nine to pick from, most of them palettes people already
 * know from their code editor. Each is a full set of the tokens in index.css, tuned so every text color reads on every
 * panel (themes.test.ts). The logo and the app icon stay the same in all of them.
 */
export const TOKENS = [
  'bg', 'panel', 'panel-2', 'panel-3', 'line', 'ink', 'muted', 'faint', 'brand', 'up', 'down', 'warn',
  'qb', 'rb', 'wr', 'te', 'k', 'def', 'idp', 'them',
] as const
export type Token = (typeof TOKENS)[number]

export interface Theme {
  id: string
  name: string
  /** One color for each token, in the order above. */
  colors: string
}

export const THEMES: Theme[] = [
  { id: 'night', name: 'Night game', colors: '#0b1533 #152247 #1d2d5a #283b72 #364a85 #ffffff #c3cde9 #aab6da #ff8a33 #45e3a0 #ff9095 #ffd24d #ff8db3 #1fd3c0 #7dbcff #ffd0a0 #d6a4ff #b9c58c #f0d264 #8fb0ff' },
  { id: 'blackout', name: 'Blackout', colors: '#000000 #101113 #1a1c1f #282b30 #3d4148 #ffffff #c9cdd3 #a9afb8 #ff8a33 #45e3a0 #ff9095 #ffd24d #ff8db3 #1fd3c0 #7dbcff #ffd0a0 #d6a4ff #b9c58c #f0d264 #8fb0ff' },
  { id: 'dracula', name: 'Dracula', colors: '#1e1f29 #282a36 #323443 #3e4153 #565b7c #f8f8f2 #cfd2e3 #b6bad2 #c7a2f9 #50fa7b #ff9494 #f1fa8c #ff8dcf #45e0cf #8be9fd #ffb86c #c5cbe0 #b9c58c #f0d264 #8be9fd' },
  { id: 'nord', name: 'Nord', colors: '#20252e #2a303c #323947 #3c4455 #56617a #eceff4 #d0d7e3 #b6c0d1 #8fc4d2 #b0d98a #ffa0a6 #f2cf7c #ff9fc4 #62dcb0 #a3bbff #f2b183 #d4acf2 #c2c89a #ebcb8b #f2b183' },
  { id: 'tokyo', name: 'Tokyo Night', colors: '#16161e #1f2335 #292e42 #343b58 #4a5380 #e6eaff #c0caf5 #a9b1d6 #86abf7 #9ece6a #f7869a #e0af68 #ff8fb8 #73daca #7dcfff #ff9e64 #d2adff #b9c58c #f0d264 #ff9e64' },
  { id: 'mocha', name: 'Catppuccin', colors: '#181825 #1e1e2e #2a2b3d #383a4f #50536d #eef1ff #cdd6f4 #b0b7d3 #f5c2e7 #a6e3a1 #f38ba8 #f9e2af #ff8fa3 #94e2d5 #89b4fa #fab387 #cba6f7 #b9c58c #f0d264 #89b4fa' },
  { id: 'rose', name: 'Rosé Pine', colors: '#191724 #211f30 #2b283d #393552 #524f6e #f2f0fb #cdc9e2 #aeaac8 #ebbcba #8fd6b0 #ff8ca8 #f6c177 #f08fb5 #5fd0c0 #a3bdff #f6c177 #c4a7e7 #b9c58c #f0d264 #9ccfd8' },
  { id: 'gruvbox', name: 'Gruvbox', colors: '#1d2021 #282828 #32302f #423d39 #5f564e #fbf1c7 #dbcba6 #bfae93 #fabd2f #b8bb26 #ff8e7e #fe9a45 #ef9aae #8ec07c #8fb8c4 #fe9a45 #c9a6ea #b9c58c #e8d8a0 #8fb8c4' },
  { id: 'monokai', name: 'Monokai', colors: '#1f1c21 #2a272c #343036 #423e45 #5b565f #fcfcfa #d2cfd4 #b3b0b6 #ffd866 #a9dc76 #ff8ba2 #fc9867 #ff8ba2 #8fe0b0 #78dce8 #fc9867 #b2a6f2 #b9c58c #e5c9a0 #78dce8' },
  { id: 'solarized', name: 'Solarized', colors: '#00212b #002b36 #073642 #12454f #2d606c #fdf6e3 #c9d3cf #a5b5b3 #35c2b6 #a9c21a #f58e87 #e0ac20 #ee8bb8 #a4d65e #6cb8ee #f0a070 #c7a8f2 #c5c79a #e0ac20 #f0a070' },
]

export const colorsOf = (t: Theme) => Object.fromEntries(t.colors.split(' ').map((c, i) => [TOKENS[i], c])) as Record<Token, string>

const PICKED = 'theme'
/** The picked colors themselves, for the script in index.html that sets them before anything is drawn. */
const STYLE = 'theme:style'

const styleOf = (t: Theme) => Object.entries(colorsOf(t)).map(([k, c]) => `--color-${k}:${c}`).join(';')

export function pickedTheme(): Theme {
  let id: string | null = null
  try {
    id = localStorage.getItem(PICKED)
  } catch {
    // Private mode: the brand's own colors.
  }
  return THEMES.find((t) => t.id === id) ?? THEMES[0]
}

function paint(t: Theme) {
  const root = document.documentElement
  for (const [k, c] of Object.entries(colorsOf(t))) {
    if (t === THEMES[0]) root.style.removeProperty(`--color-${k}`)
    else root.style.setProperty(`--color-${k}`, c)
  }
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', colorsOf(t).bg)
}

/** On opening: a scheme that changed in an update replaces the copy index.html painted from. */
export function startTheme() {
  const t = pickedTheme()
  if (t !== THEMES[0]) setTheme(t)
}

export function setTheme(t: Theme) {
  paint(t)
  try {
    if (t === THEMES[0]) {
      localStorage.removeItem(PICKED)
      localStorage.removeItem(STYLE)
    } else {
      localStorage.setItem(PICKED, t.id)
      localStorage.setItem(STYLE, styleOf(t))
    }
  } catch {
    // Not kept: it lasts until the app is closed.
  }
}
