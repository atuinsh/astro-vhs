import { spawn } from 'node:child_process'
import { once } from 'node:events'

/** What one run of VHS takes: the tape file, and where and how to record it. */
export interface VhsArgs {
  /** The path to the .tape file. */
  readonly tapePath: string
  /** The working directory. */
  readonly cwd: string
  /** Environment arg overrides. vhs inherits the process env if fields are not overriden here. */
  readonly env: Readonly<Record<string, string>>
}

/** Error thrown when an invocation of vhs fails. */
export class VhsError extends Error {
  /** The exit code, or `null` when a signal ended the run. */
  readonly exitCode: number | null
  /** Stderr and stdout, interlaced. */
  readonly output: string

  constructor({ exitCode, output }: { exitCode: number | null; output: string }) {
    super(`vhs exited ${exitCode ?? 'by a signal'}:\n${output}`)

    this.name = 'VhsError'
    this.exitCode = exitCode
    this.output = output
  }
}

/** The `vhs` command, run one recording at a time, as each run starts a browser. */
export class VhsCli {
  readonly #env: Readonly<Record<string, string | undefined>>

  constructor({ env }: { env: Readonly<Record<string, string | undefined>> }) {
    this.#env = env
  }

  /** Whether `vhs` starts at all, using this CLI's environment. */
  async isInstalled(): Promise<boolean> {
    const child = spawn('vhs', ['--version'], { stdio: 'ignore', env: this.#env })
    return once(child, 'close')
      .then(() => child.exitCode === 0)
      .catch(() => false)
  }

  /** Record a tape, failing with {@link VhsError}. */
  async record({ tapePath, cwd, env }: VhsArgs): Promise<void> {
    const child = spawn('vhs', [tapePath], { cwd, env: { ...this.#env, ...env } })
    const output: string[] = []
    const collect = (chunk: Buffer): void => {
      output.push(chunk.toString())
    }
    child.stdout.on('data', collect)
    child.stderr.on('data', collect)

    await once(child, 'close')
    if (child.exitCode === 0) {
      return
    }

    throw new VhsError({
      exitCode: child.exitCode,
      output: output.join('').trim(),
    })
  }
}
