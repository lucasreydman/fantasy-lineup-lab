import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { shortName } from './PlayerRow'
import { Dots, glue, initialOf, plainError, solid } from './ui'

const NB = '\u00a0'

describe('text that has to wrap well', () => {
  it('holds numbers to their units', () => {
    expect(glue('+3.7 pts from Week 16')).toBe(`+3.7${NB}pts from Week${NB}16`)
    expect(glue('101.2 to 98.3 now →')).toBe(`101.2${NB}to${NB}98.3 now${NB}→`)
    expect(solid('Sun 4:25 p.m.')).toBe(`Sun${NB}4:25${NB}p.m.`)
  })

  it('splits a detail line at its dots, and leaves out parts with nothing in them', () => {
    const html = renderToStaticMarkup(
      <Dots>
        {'9-5 · 2nd seed'}
        {false}
        <b className="md:hidden">x</b>
      </Dots>,
    )
    expect(html).toBe(`<span class="dots  "><span>9-5</span><span>2nd seed</span><span class="md:hidden"><b class="md:hidden">x</b></span></span>`)
  })

  it("keeps a player's initial with his name", () => {
    expect(shortName({ first: 'Patrick', last: 'Mahomes', pos: 'QB' } as never, '1')).toBe(`P.${NB}Mahomes`)
  })

  it('takes a whole emoji for a team with no picture', () => {
    expect(initialOf(' gurus')).toBe('G')
    expect(initialOf('🏈 Gurus')).toBe('🏈')
    expect(initialOf('  ')).toBe('?')
  })

  it("doesn't show the browser's own error words", () => {
    expect(plainError('Failed to fetch')).toMatch(/connection/)
    expect(plainError('Sleeper request failed (503)')).toMatch(/trouble/)
    expect(plainError("Sleeper hasn't posted Week 3")).toBe("Sleeper hasn't posted Week 3")
  })
})
