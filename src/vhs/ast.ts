/** A custom VHS color scheme object, as `Set Theme` takes it. */
export interface VhsThemeColors {
  name?: string
  background: string
  foreground: string
  selection?: string
  cursor?: string
  black: string
  red: string
  green: string
  yellow: string
  blue: string
  magenta: string
  cyan: string
  white: string
  brightBlack: string
  brightRed: string
  brightGreen: string
  brightYellow: string
  brightBlue: string
  brightMagenta: string
  brightCyan: string
  brightWhite: string
}

/** A VHS theme: either a built-in VHS theme name (such as `'Catppuccin Mocha'`) or custom colors. */
export type VhsTheme = string | VhsThemeColors

/** A value for a `Set` command. */
export type VhsSetting = string | number | boolean

/** An AST node that formats back to VHS tape syntax. */
export interface Formattable {
  readonly format: () => string
}

/** Error thrown when a tape line cannot be parsed as a valid VHS directive. */
export class TapeSyntaxError extends Error {
  /** The offending trimmed tape line. */
  readonly line: string

  constructor(line: string) {
    super(`Invalid VHS directive: ${line}`)

    this.name = 'TapeSyntaxError'
    this.line = line
  }
}

/** An `Output` directive declaring where VHS writes a recording. */
export class OutputDirective implements Formattable {
  readonly kind = 'output'
  readonly path: string

  private constructor(path: string) {
    this.path = path
  }

  /** Parses the argument of an `Output` line as written in a tape. */
  static parse(rest: string): OutputDirective {
    return new OutputDirective(rest)
  }

  /** Builds an `Output` directive for a filesystem path, quoting it for VHS. */
  static forPath(path: string): OutputDirective {
    return new OutputDirective(JSON.stringify(path))
  }

  format(): string {
    return `Output ${this.path}`
  }
}

/** A `Set` directive configuring VHS before the recording starts. */
export class SetDirective implements Formattable {
  readonly kind = 'set'
  readonly key: string
  readonly value: string

  private constructor({ key, value }: { key: string; value: string }) {
    this.key = key
    this.value = value
  }

  /** Parses `<key> <value>` from a `Set` line, throwing {@link TapeSyntaxError} if incomplete. */
  static parse({ rest, line }: { rest: string; line: string }): SetDirective {
    const pair = splitPair(rest)
    if (pair === undefined) {
      throw new TapeSyntaxError(line)
    }

    return new SetDirective({ key: pair[0], value: pair[1] })
  }

  /** Builds a `Set` directive from a typed setting value, quoting strings other than durations. */
  static fromSetting(key: string, value: VhsSetting): SetDirective {
    // A `Set` value VHS reads as a duration, such as `50ms`, which it takes unquoted.
    const duration = /^\d+(?:\.\d+)?(?:ms|s)$/u
    const formatted =
      typeof value !== 'string' || duration.test(value) ? String(value) : JSON.stringify(value)

    return new SetDirective({ key, value: formatted })
  }

  /** Builds a `Set Theme` directive from a built-in theme name or color scheme object. */
  static fromTheme(theme: VhsTheme): SetDirective {
    return new SetDirective({ key: 'Theme', value: JSON.stringify(theme) })
  }

  /** Returns the value as a non-negative integer if it is one, else `undefined`. */
  asInteger(): number | undefined {
    const integer = /^\d+$/u

    return integer.test(this.value) ? Number(this.value) : undefined
  }

  format(): string {
    return `Set ${this.key} ${this.value}`
  }
}

/** An `Env` directive setting an environment variable for the recorded shell. */
export class EnvDirective implements Formattable {
  readonly kind = 'env'
  readonly key: string
  readonly value: string

  private constructor({ key, value }: { key: string; value: string }) {
    this.key = key
    this.value = value
  }

  /** Parses `<key> <value>` from an `Env` line, throwing {@link TapeSyntaxError} if incomplete. */
  static parse({ rest, line }: { rest: string; line: string }): EnvDirective {
    const pair = splitPair(rest)
    if (pair === undefined) {
      throw new TapeSyntaxError(line)
    }

    return new EnvDirective({ key: pair[0], value: pair[1] })
  }

  format(): string {
    return `Env ${this.key} ${this.value}`
  }
}

/** A `Require` directive asserting a program exists before recording starts. */
export class RequireDirective implements Formattable {
  readonly kind = 'require'
  readonly program: string

  private constructor(program: string) {
    this.program = program
  }

  /** Parses the program name from a `Require` line. */
  static parse(rest: string): RequireDirective {
    return new RequireDirective(rest)
  }

  format(): string {
    return `Require ${this.program}`
  }
}

/** A bare `Screenshot` command marking where the recording's poster frame is captured. */
export class PosterCommand implements Formattable {
  static readonly INSTANCE: PosterCommand = new PosterCommand()

  readonly kind = 'poster'
  readonly #command = 'Screenshot'

  /** Renders the poster capture lines for `posterPath`, including VHS's frame-flush sleep. */
  render(posterPath: string): readonly string[] {
    // VHS saves a screenshot with the next frame it captures, which never comes if the recording
    // ends or hides first, so the poster waits this long.
    const posterSleep = 'Sleep 300ms'

    return [`${this.#command} ${JSON.stringify(posterPath)}`, posterSleep]
  }

  format(): string {
    return this.#command
  }
}

/** Any VHS command passed through verbatim during recording. */
export class RawCommand implements Formattable {
  static readonly HIDE: RawCommand = new RawCommand('Hide')
  static readonly SHOW: RawCommand = new RawCommand('Show')

  readonly kind = 'raw'
  readonly line: string

  constructor(line: string) {
    this.line = line
  }

  format(): string {
    return this.line
  }
}

/** A command executed during recording, or a bare `Screenshot` marking the poster frame. */
export type TapeCommand = PosterCommand | RawCommand

/** Any parsed line of a VHS tape. */
export type TapeNode =
  | OutputDirective
  | SetDirective
  | EnvDirective
  | RequireDirective
  | TapeCommand

/** Companion helpers for {@link TapeNode}. */
export const TapeNode: {
  /**
   * Classifies a single trimmed, non-comment tape line into its AST node, throwing
   * {@link TapeSyntaxError} on malformed directives.
   */
  readonly parse: (line: string) => TapeNode
} = {
  parse(line: string): TapeNode {
    if (line === PosterCommand.INSTANCE.format()) {
      return PosterCommand.INSTANCE
    }

    const pair = splitPair(line)
    if (pair === undefined) {
      return new RawCommand(line)
    }

    const [keyword, rest] = pair

    switch (keyword) {
      case 'Output':
        return OutputDirective.parse(rest)
      case 'Require':
        return RequireDirective.parse(rest)
      case 'Set':
        return SetDirective.parse({ rest, line })
      case 'Env':
        return EnvDirective.parse({ rest, line })
      default:
        return new RawCommand(line)
    }
  },
}

function splitPair(text: string): readonly [string, string] | undefined {
  const leadingPair = /^(?<head>\S+)\s+(?<tail>.+)$/u
  const groups = leadingPair.exec(text)?.groups
  const head = groups?.['head']
  const tail = groups?.['tail']

  if (head === undefined || tail === undefined) {
    return undefined
  }

  return [head, tail]
}
