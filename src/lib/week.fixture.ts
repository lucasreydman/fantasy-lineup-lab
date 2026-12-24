/** The rest of a week's projection feed around a test's own rows: 32 teams, five players each with a few yards. */
export const restOfWeek = Array.from({ length: 160 }, (_, i) => ({ player_id: `rest${i}`, team: `T${i % 32}`, opponent: `T${(i + 16) % 32}`, stats: { rec_yd: 1 } }))
