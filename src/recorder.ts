import { access, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'

import pLimit, { type LimitFunction } from 'p-limit'

import { VhsConfig } from './config.ts'
import { Recording, ShownRecording, type Variant } from './recording.ts'
import { type VhsArgs, type VhsCli, VhsError } from './vhs/index.ts'

/** Base error thrown when recording a tape fails. */
export class RecorderError extends Error {
  readonly alt: string

  constructor({ alt, message, cause }: { alt: string; message: string; cause?: unknown }) {
    super(message, cause === undefined ? undefined : { cause })

    this.name = 'RecorderError'
    this.alt = alt
  }
}

/** Thrown when a tape is not cached and the `vhs` CLI is not available on `PATH`. */
export class VhsNotInstalledError extends RecorderError {
  constructor(alt: string) {
    super({
      alt,
      message: `The tape "${alt}" isn't cached, and VHS isn't installed to record it. Install VHS (https://github.com/charmbracelet/vhs) and build again.`,
    })

    this.name = 'VhsNotInstalledError'
  }
}

/** Thrown when `vhs` exits cleanly without producing all expected output files. */
export class MissingRecordingOutputsError extends RecorderError {
  readonly missing: readonly string[]

  constructor({ alt, missing }: { alt: string; missing: readonly string[] }) {
    super({
      alt,
      message: `VHS finished recording "${alt}" without writing ${missing.join(', ')}.`,
    })

    this.name = 'MissingRecordingOutputsError'
    this.missing = missing
  }
}

/** Thrown when `vhs` fails while recording a tape. */
export class RecordingFailedError extends RecorderError {
  constructor({ alt, cause }: { alt: string; cause: unknown }) {
    const detail = cause instanceof Error ? cause.message : String(cause)

    super({
      alt,
      message: `Couldn't record "${alt}": ${detail}`,
      cause,
    })

    this.name = 'RecordingFailedError'
  }
}

/** A fresh directory under the OS's temp dir, removed with its contents when disposed. */
class TempDir implements AsyncDisposable {
  readonly path: string

  private constructor(path: string) {
    this.path = path
  }

  /** Makes a directory whose name starts with `prefix`. */
  static async create(prefix: string): Promise<TempDir> {
    const path = await mkdtemp(join(tmpdir(), prefix))
    return new TempDir(path)
  }

  async [Symbol.asyncDispose](): Promise<void> {
    await rm(this.path, { recursive: true, force: true })
  }
}

/** Records tapes for pages, reusing earlier recordings and capping how many `vhs` runs at once. */
export class Recorder {
  /** Tells the recorded shell whether its terminal is light or dark via `COLORFGBG`. */
  static readonly #VARIANT_ENV: Readonly<Record<Variant, Readonly<Record<string, string>>>> = {
    light: { COLORFGBG: '0;15' },
    dark: { COLORFGBG: '15;0' },
    default: {},
  }

  /** The base VHS config */
  readonly #config: VhsConfig
  /** The VHS CLI */
  readonly #vhs: VhsCli
  /** Whether a missing recording is left to record on its own, rather than waited for. */
  readonly #background: boolean
  /** Notified with each waiting MDX file path once a background recording finishes or fails. */
  readonly #onSettled: ((importer: string) => void) | undefined
  /** Recordings being made, by name, so pages asking for one at once share a single run. */
  readonly #inFlight = new Map<string, Promise<void>>()
  /** Background runs that failed, by name, for the next transform that asks for their recording. */
  readonly #failures = new Map<string, Error>()
  /** MDX file paths waiting on each background recording, by name. */
  readonly #waiters = new Map<string, Set<string>>()
  /** Runs `vhs`, and so a browser, at most `concurrency` at a time. */
  readonly #limit: LimitFunction
  /** Cached result of checking whether `vhs` is on `PATH`. */
  #installed: Promise<boolean> | undefined

  constructor({
    config,
    vhs,
    background,
    onSettled,
  }: {
    config: VhsConfig
    vhs: VhsCli
    background: boolean
    onSettled?: (importer: string) => void
  }) {
    this.#config = config
    this.#vhs = vhs
    this.#background = background
    this.#onSettled = onSettled
    this.#limit = pLimit(config.concurrency)
  }

  /** Records a tape in every variant. `alt` says what it shows, and names it in errors. */
  async record({
    source,
    alt,
    importer,
  }: {
    source: string
    alt: string
    importer?: string
  }): Promise<ShownRecording[]> {
    const recordings = await this.#recordingsFor({ source, alt })
    return Promise.all(recordings.map(async (recording) => this.#show(recording, importer)))
  }

  async #recordingsFor({ source, alt }: { source: string; alt: string }): Promise<Recording[]> {
    const tape = VhsConfig.readTape(source)
    const { settings, setup, env, formats, variants, cacheKey } = this.#config

    return Promise.all(
      variants.map(async ({ variant, theme }) =>
        Recording.create({
          recipe: {
            tape: tape.compose({ settings, theme, setup }),
            env: { ...Recorder.#VARIANT_ENV[variant], ...env },
            variant,
            formats,
            alt,
          },
          cacheKey,
        }),
      ),
    )
  }

  async #show(recording: Recording, importer: string | undefined): Promise<ShownRecording> {
    const ready = await this.#prepare(recording, importer)
    const { assets } = this.#config

    return new ShownRecording({
      variant: recording.variant,
      ready,
      poster: assets.fileUrl(recording.poster),
      sources: recording.videos.map(({ file, type }) => ({
        src: assets.fileUrl(file),
        type,
      })),
      ...recording.size,
    })
  }

  /**
   * Whether `recording` can be shown, which waits for it unless it records in the background. A
   * background run's failure is thrown to the next request, once, so a reload tries again.
   */
  async #prepare(recording: Recording, importer: string | undefined): Promise<boolean> {
    if (!this.#background) {
      await this.#ensure(recording)
      return true
    }

    const failure = this.#failures.get(recording.name)
    if (failure !== undefined) {
      this.#failures.delete(recording.name)
      throw failure
    }

    if (await this.#config.assets.holds(recording)) {
      return true
    }

    this.#recordInBackground(recording, importer)
    return false
  }

  #recordInBackground(recording: Recording, importer: string | undefined): void {
    if (importer !== undefined) {
      const waiting = this.#waiters.get(recording.name) ?? new Set<string>()
      this.#waiters.set(recording.name, waiting.add(importer))
    }

    if (this.#inFlight.has(recording.name)) {
      return
    }

    void this.#ensure(recording)
      .catch((error: unknown) => {
        const failure =
          error instanceof Error
            ? error
            : new RecordingFailedError({ alt: recording.alt, cause: error })

        this.#failures.set(recording.name, failure)
      })
      .finally(() => {
        const waiting = this.#waiters.get(recording.name)
        this.#waiters.delete(recording.name)

        if (waiting === undefined || this.#onSettled === undefined) {
          return
        }

        for (const file of waiting) {
          this.#onSettled(file)
        }
      })
  }

  /** Records `recording` unless it's kept already. */
  async #ensure(recording: Recording): Promise<void> {
    if (await this.#config.assets.holds(recording)) {
      return
    }

    // Read and stored with no `await` between, so two pages asking at once share one run.
    const run = this.#inFlight.get(recording.name) ?? this.#makeOnce(recording)
    this.#inFlight.set(recording.name, run)
    await run
  }

  async #makeOnce(recording: Recording): Promise<void> {
    try {
      await this.#make(recording)
    } catch {
      // Once more: VHS loses its terminal now and then under load, and a recording that fails for
      // its tape fails the same way again.
      await this.#make(recording)
    } finally {
      this.#inFlight.delete(recording.name)
    }
  }

  async #make(recording: Recording): Promise<void> {
    const { assets, teardown } = this.#config

    if (!(await this.#isInstalled())) {
      throw new VhsNotInstalledError(recording.alt)
    }

    await using work = await TempDir.create('astro-vhs-')
    const scratch = join(work.path, 'scratch')
    await mkdir(scratch)

    const tapePath = join(work.path, 'recording.tape')
    await writeFile(tapePath, recording.script({ dir: work.path, teardown }))

    await this.#runVhs(recording, {
      tapePath,
      cwd: work.path,
      env: { ...recording.env, VHS_SCRATCH: scratch },
    })

    const outputs = recording.files.map((file) => join(work.path, file))
    const checks = await Promise.all(
      outputs.map(async (file) =>
        access(file)
          .then((): string[] => [])
          .catch(() => [basename(file)]),
      ),
    )
    const missing = checks.flat()

    if (missing.length > 0) {
      throw new MissingRecordingOutputsError({ alt: recording.alt, missing })
    }

    await assets.save(outputs)
  }

  async #isInstalled(): Promise<boolean> {
    this.#installed ??= this.#vhs.isInstalled()
    return this.#installed
  }

  /** Runs VHS for `recording` once a slot is free, naming its tape when VHS fails. */
  async #runVhs(recording: Recording, args: VhsArgs): Promise<void> {
    // Never nested: `#makeOnce` retries only after the first run has given its slot back, and a
    // limited call waiting on its own limiter would deadlock.
    return this.#limit(async () => this.#invokeVhs(recording, args))
  }

  async #invokeVhs(recording: Recording, args: VhsArgs): Promise<void> {
    try {
      await this.#vhs.record(args)
    } catch (error) {
      if (!(error instanceof VhsError)) {
        throw error
      }

      throw new RecordingFailedError({ alt: recording.alt, cause: error })
    }
  }
}
