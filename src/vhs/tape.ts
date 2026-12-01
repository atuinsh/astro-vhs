import {
  OutputDirective,
  PosterCommand,
  RawCommand,
  SetDirective,
  TapeNode,
  TapeSyntaxError,
  type EnvDirective,
  type Formattable,
  type RequireDirective,
  type TapeCommand,
  type VhsSetting,
  type VhsTheme,
} from './ast.ts'

/** A recording's size in pixels. */
export interface Size {
  readonly width: number
  readonly height: number
}

/** Why parsing or rendering a {@link Tape} failed. */
export type TapeErrorReason =
  | { readonly kind: 'empty' }
  | { readonly kind: 'multiple-posters' }
  | { readonly kind: 'invalid-directive'; readonly line: string }
  | { readonly kind: 'teardown-header'; readonly lines: readonly string[] }

/** Error thrown when a tape is invalid or cannot be rendered as requested. */
export class TapeError extends Error {
  readonly reason: TapeErrorReason

  constructor(reason: TapeErrorReason, options?: ErrorOptions) {
    super(TapeError.#format(reason), options)

    this.name = 'TapeError'
    this.reason = reason
  }

  static #format(reason: TapeErrorReason): string {
    switch (reason.kind) {
      case 'empty':
        return 'A tape needs at least one command.'
      case 'multiple-posters':
        return 'A tape can mark one frame as its poster, with a bare `Screenshot`.'
      case 'invalid-directive':
        return `Invalid VHS directive: ${reason.line}`
      case 'teardown-header':
        return `A teardown can't set anything; move it to the settings or the setup: ${reason.lines.join(', ')}`
    }
  }
}

interface TapeSections {
  readonly outputs: OutputDirective[]
  readonly sets: SetDirective[]
  readonly preamble: (EnvDirective | RequireDirective)[]
  readonly commands: TapeCommand[]
}

/** VHS's own defaults, which decide the recording's size when no `Set` changes them. */
const DEFAULT_SIZE: Size = { width: 1200, height: 600 }

/**
 * A parsed VHS tape, separating `Output`, `Set`, `Env`/`Require`, and recording commands.
 */
export class Tape {
  readonly outputs: readonly OutputDirective[]
  readonly sets: readonly SetDirective[]
  readonly preamble: readonly (EnvDirective | RequireDirective)[]
  readonly commands: readonly TapeCommand[]

  private constructor({
    outputs,
    sets,
    preamble,
    commands,
  }: {
    outputs: readonly OutputDirective[]
    sets: readonly SetDirective[]
    preamble: readonly (EnvDirective | RequireDirective)[]
    commands: readonly TapeCommand[]
  }) {
    this.outputs = outputs
    this.sets = sets
    this.preamble = preamble
    this.commands = commands
  }

  /**
   * Parses a tape, ignoring indentation, comments, and blank lines.
   *
   * Throws {@link TapeError} if a directive is malformed, there are no commands, or more than one
   * bare `Screenshot` marks a poster.
   */
  static parse(source: string): Tape {
    const sections: TapeSections = { outputs: [], sets: [], preamble: [], commands: [] }

    for (const raw of source.split('\n')) {
      const line = raw.trim()
      if (line !== '' && !line.startsWith('#')) {
        Tape.#appendNode(sections, Tape.#parseLine(line))
      }
    }

    if (sections.commands.length === 0) {
      throw new TapeError({ kind: 'empty' })
    }

    if (sections.commands.filter((command) => command.kind === 'poster').length > 1) {
      throw new TapeError({ kind: 'multiple-posters' })
    }

    return new Tape(sections)
  }

  /** Formatted header lines (`Set` first, then `Env` and `Require`). */
  get header(): readonly string[] {
    return Tape.#formatAll([...this.sets, ...this.preamble])
  }

  /** Every line formatted in VHS order: `Output`, `Set`, `Env`/`Require`, then commands. */
  get lines(): readonly string[] {
    return Tape.#formatAll([...this.outputs, ...this.sets, ...this.preamble, ...this.commands])
  }

  /** Recording dimensions from the last `Set Width` and `Set Height`, defaulting to `1200x600`. */
  get size(): Size {
    return {
      width: this.#dimension('Width') ?? DEFAULT_SIZE.width,
      height: this.#dimension('Height') ?? DEFAULT_SIZE.height,
    }
  }

  /**
   * Returns a tape with shared `settings`, `theme`, and off-camera `setup` before this tape.
   *
   * Places every `Set` before any `Env` or `Require` (VHS ignores `Set` after them), with this
   * tape's own `Set` lines last so they win.
   */
  compose({
    settings,
    theme,
    setup,
  }: {
    settings: Readonly<Record<string, VhsSetting>>
    theme: VhsTheme | undefined
    setup: Tape | undefined
  }): Tape {
    const sets: SetDirective[] = [
      ...Object.entries(settings).map(([key, value]) => SetDirective.fromSetting(key, value)),
      ...(theme === undefined ? [] : [SetDirective.fromTheme(theme)]),
      ...(setup?.sets ?? []),
      ...this.sets,
    ]

    const commands: TapeCommand[] = [
      ...(setup === undefined ? [] : [RawCommand.HIDE, ...setup.commands, RawCommand.SHOW]),
      ...this.commands,
    ]

    return new Tape({
      outputs: [...(setup?.outputs ?? []), ...this.outputs],
      sets,
      preamble: [...(setup?.preamble ?? []), ...this.preamble],
      commands,
    })
  }

  /**
   * Renders the `.tape` file VHS records: writes each of `outputs`, takes `poster` where the tape
   * marks it (or at the end), then runs `teardown` off camera.
   *
   * Throws {@link TapeError} if `teardown` contains any header directives.
   */
  render({
    outputs,
    poster,
    teardown,
  }: {
    outputs: readonly string[]
    poster: string
    teardown: Tape | undefined
  }): string {
    if (teardown !== undefined && teardown.header.length > 0) {
      throw new TapeError({ kind: 'teardown-header', lines: teardown.header })
    }

    const hasPoster = this.commands.some((command) => command.kind === 'poster')
    const rendered = hasPoster
      ? this.commands.flatMap((command) => Tape.#renderCommand(command, poster))
      : [...Tape.#formatAll(this.commands), ...PosterCommand.INSTANCE.render(poster)]
    const cleanup =
      teardown === undefined ? [] : Tape.#formatAll([RawCommand.HIDE, ...teardown.commands])

    return [
      ...Tape.#formatAll(outputs.map((output) => OutputDirective.forPath(output))),
      ...this.header,
      ...rendered,
      ...cleanup,
    ].join('\n')
  }

  toString(): string {
    return this.lines.join('\n')
  }

  #dimension(key: 'Width' | 'Height'): number | undefined {
    return this.sets
      .filter((set) => set.key === key)
      .map((set) => set.asInteger())
      .findLast((value) => value !== undefined)
  }

  static #parseLine(line: string): TapeNode {
    try {
      return TapeNode.parse(line)
    } catch (error) {
      if (error instanceof TapeSyntaxError) {
        throw new TapeError({ kind: 'invalid-directive', line: error.line }, { cause: error })
      }

      throw error
    }
  }

  static #appendNode(sections: TapeSections, node: TapeNode): void {
    switch (node.kind) {
      case 'output':
        sections.outputs.push(node)
        return
      case 'set':
        sections.sets.push(node)
        return
      case 'env':
      case 'require':
        sections.preamble.push(node)
        return
      case 'poster':
      case 'raw':
        sections.commands.push(node)
    }
  }

  static #formatAll(nodes: readonly Formattable[]): string[] {
    return nodes.map((node) => node.format())
  }

  static #renderCommand(command: TapeCommand, poster: string): readonly string[] {
    switch (command.kind) {
      case 'poster':
        return command.render(poster)
      case 'raw':
        return [command.format()]
    }
  }
}
