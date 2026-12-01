import { createHash } from 'node:crypto'
import { join } from 'node:path'

import type { Size, Tape } from './vhs/index.ts'

export type VideoFormat = 'webm' | 'mp4'

/** Which of a tape's recordings: the light one, the dark one, or the only one. */
export type Variant = 'light' | 'dark' | 'default'

/** One of a recording's videos: its file, and the media type the page offers it as. */
export interface Video {
  readonly file: string
  readonly type: string
}

/** Thrown when `<VHSTape>` renders without the remark plugin having injected its recordings. */
export class UnprocessedTapeElementError extends Error {
  readonly alt: string

  constructor(alt: string) {
    super(
      `<VHSTape alt=${JSON.stringify(alt)}> wasn't processed by astro-vhs's remark plugin. Make sure MDX is enabled and Astro is configured with \`markdown: { processor: unified() }\` from \`@astrojs/markdown-remark\`.`,
    )

    this.name = 'UnprocessedTapeElementError'
    this.alt = alt
  }
}

/** Thrown when the serialized `recordings` prop passed to `<VHSTape>` is malformed. */
export class InvalidRecordingsPayloadError extends Error {
  constructor(message: string) {
    super(message)

    this.name = 'InvalidRecordingsPayloadError'
  }
}

/** One `<source>` entry for a rendered recording. */
export interface RecordingSource {
  readonly src: string
  readonly type: string
}

/** One recording of a tape, as its page shows it. */
export class ShownRecording {
  readonly variant: Variant
  /** Whether the files exist; a recording made in the background isn't, until it's done. */
  readonly ready: boolean
  readonly poster: string
  readonly sources: readonly RecordingSource[]
  readonly width: number
  readonly height: number

  constructor({
    variant,
    ready,
    poster,
    sources,
    width,
    height,
  }: {
    variant: Variant
    ready: boolean
    poster: string
    sources: readonly RecordingSource[]
    width: number
    height: number
  }) {
    this.variant = variant
    this.ready = ready
    this.poster = poster
    this.sources = sources
    this.width = width
    this.height = height
  }

  /** Decodes the serialized `recordings` prop injected by the remark plugin. */
  static parseAll(raw: string): ShownRecording[] {
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) {
      throw new InvalidRecordingsPayloadError('Invalid recordings payload.')
    }

    return parsed.map((item) => ShownRecording.#parse(item))
  }

  static #parse(value: unknown): ShownRecording {
    if (
      !ShownRecording.#isRecord(value) ||
      !ShownRecording.#isVariant(value['variant']) ||
      typeof value['ready'] !== 'boolean' ||
      typeof value['poster'] !== 'string' ||
      !Array.isArray(value['sources']) ||
      typeof value['width'] !== 'number' ||
      typeof value['height'] !== 'number'
    ) {
      throw new InvalidRecordingsPayloadError('Invalid recording payload.')
    }

    return new ShownRecording({
      variant: value['variant'],
      ready: value['ready'],
      poster: value['poster'],
      sources: value['sources'].map((item) => ShownRecording.#parseSource(item)),
      width: value['width'],
      height: value['height'],
    })
  }

  static #parseSource(value: unknown): RecordingSource {
    if (
      !ShownRecording.#isRecord(value) ||
      typeof value['src'] !== 'string' ||
      typeof value['type'] !== 'string'
    ) {
      throw new InvalidRecordingsPayloadError('Invalid recording source payload.')
    }

    return { src: value['src'], type: value['type'] }
  }

  static #isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
  }

  static #isVariant(value: unknown): value is Variant {
    return value === 'light' || value === 'dark' || value === 'default'
  }
}

/** Everything that drives one VHS recording run (besides the ephemeral `VHS_SCRATCH` dir). */
export interface RecordingRecipe {
  readonly tape: Tape
  readonly env: Readonly<Record<string, string>>
  readonly variant: Variant
  readonly formats: readonly VideoFormat[]
  readonly alt: string
}

/** Customizes the cache key for a recording. Returned values are hashed to a filename-safe key. */
export type CacheKeyFn = (context: {
  readonly recipe: RecordingRecipe
  readonly defaultKey: string
}) => string | Promise<string>

/** Media types for every recording file extension (poster + video formats). */
export const RECORDING_MEDIA_TYPES: Readonly<Record<'png' | VideoFormat, string>> = {
  png: 'image/png',
  webm: 'video/webm',
  mp4: 'video/mp4',
}

/** One tape recorded in one variant, named from the exact {@link RecordingRecipe} that runs it. */
export class Recording {
  /** Bumped when a recording of the same recipe would come out differently, to record it again. */
  static readonly #VERSION = 2
  /** How many hex digits of the hash name a recording. */
  static readonly #NAME_LENGTH = 16

  /** The hash of the recipe (or custom `cacheKey`) that names the recording's files. */
  readonly name: string
  readonly #recipe: RecordingRecipe

  private constructor({ name, recipe }: { name: string; recipe: RecordingRecipe }) {
    this.name = name
    this.#recipe = recipe
  }

  /** Builds a recording from `recipe`, deriving its cache filename from `recipe` (or `cacheKey`). */
  static async create({
    recipe,
    cacheKey,
  }: {
    recipe: RecordingRecipe
    cacheKey: CacheKeyFn | undefined
  }): Promise<Recording> {
    const defaultKey = Recording.#defaultKey(recipe)
    const custom = cacheKey === undefined ? defaultKey : await cacheKey({ recipe, defaultKey })
    const name =
      custom === defaultKey
        ? defaultKey
        : createHash('sha256').update(custom).digest('hex').slice(0, Recording.#NAME_LENGTH)

    return new Recording({ name, recipe })
  }

  get variant(): Variant {
    return this.#recipe.variant
  }

  /** What the tape shows, which names it in errors. */
  get alt(): string {
    return this.#recipe.alt
  }

  /** The environment passed to VHS for this recording (excluding ephemeral `VHS_SCRATCH`). */
  get env(): Readonly<Record<string, string>> {
    return this.#recipe.env
  }

  get poster(): string {
    return `${this.name}.png`
  }

  /** The videos, in the order the page offers them to browsers. */
  get videos(): readonly Video[] {
    return this.#recipe.formats.map((format) => ({
      file: `${this.name}.${format}`,
      type: RECORDING_MEDIA_TYPES[format],
    }))
  }

  /** Every file the recording is kept as: its poster, then its videos. */
  get files(): readonly string[] {
    return [this.poster, ...this.videos.map(({ file }) => file)]
  }

  get size(): Size {
    return this.#recipe.tape.size
  }

  /** The tape file that records this into `dir`, ending with `teardown`. */
  script({ dir, teardown }: { dir: string; teardown: Tape | undefined }): string {
    return this.#recipe.tape.render({
      outputs: this.videos.map(({ file }) => join(dir, file)),
      poster: join(dir, this.poster),
      teardown,
    })
  }

  static #defaultKey(recipe: RecordingRecipe): string {
    const hash = createHash('sha256')
    hash.update(`${Recording.#VERSION}\0`)
    hash.update(`${recipe.tape.toString()}\0`)

    for (const key of Object.keys(recipe.env).toSorted()) {
      const value = recipe.env[key]
      if (value !== undefined) {
        hash.update(`${key}=${value}\0`)
      }
    }

    return hash.digest('hex').slice(0, Recording.#NAME_LENGTH)
  }
}
