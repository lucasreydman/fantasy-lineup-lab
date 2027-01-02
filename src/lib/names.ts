/** A name as people type it: no dots, apostrophes or hyphens. */
export const plainName = (x: string) => x.toLowerCase().replace(/[.'’]/g, '').replace(/-/g, ' ').replace(/\s+/g, ' ').trim()
