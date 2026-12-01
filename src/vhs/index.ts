/**
 * VHS's tape language and its command: reading a tape, composing it with settings shared across
 * recordings, rendering the file `vhs` records, and running `vhs` over it.
 *
 * It knows nothing of Astro; the integration builds on it, never the reverse.
 *
 * @module
 */

export type { VhsSetting, VhsTheme, VhsThemeColors } from './ast.ts'
export { VhsCli, VhsError, type VhsArgs } from './cli.ts'
export { Tape, TapeError, type Size } from './tape.ts'
