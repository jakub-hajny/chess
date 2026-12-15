// The standard signs for weak moves, kept apart from the engine so the move list can show them cheaply.
export type Mark = '??' | '?' | '?!'
export const MARKS: Mark[] = ['??', '?', '?!']
export const MARK_NAME: Record<Mark, string> = { '??': 'Blunder', '?': 'Mistake', '?!': 'Inaccuracy' }
