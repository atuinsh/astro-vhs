import { randomUUID } from 'node:crypto'
import { access, copyFile, mkdir, readdir, readFile, rename, rm } from 'node:fs/promises'
import type { IncomingMessage } from 'node:http'
import { basename, extname, join } from 'node:path'

import type { Connect } from 'vite'

import { RECORDING_MEDIA_TYPES, type Recording } from './recording.ts'

/** Middleware rewriting recording URLs to Vite's `/@fs/` handler during `astro dev`. */
class DevMiddleware {
  readonly #cacheDir: string
  readonly #siteBase: string
  readonly #assetsUrl: string

  constructor({
    cacheDir,
    siteBase,
    assetsUrl,
  }: {
    cacheDir: string
    siteBase: string
    assetsUrl: string
  }) {
    this.#cacheDir = cacheDir
    this.#siteBase = siteBase
    this.#assetsUrl = assetsUrl
  }

  handler(): Connect.NextHandleFunction {
    // oxlint-disable-next-line eslint/max-params -- Connect middleware takes (req, res, next)
    return (req, _res, next) => {
      const target = this.#target(req)
      if (target !== undefined) {
        Object.assign(req, { url: target })
      }

      next()
    }
  }

  #target(req: IncomingMessage): string | undefined {
    if ((req.method !== 'GET' && req.method !== 'HEAD') || req.url === undefined) {
      return undefined
    }

    const { pathname, search } = new URL(req.url, 'http://localhost')
    if (!pathname.startsWith(this.#assetsUrl)) {
      return undefined
    }

    try {
      const file = decodeURIComponent(pathname.slice(this.#assetsUrl.length))
      if (!DevMiddleware.#isRecordingFile(file)) {
        return undefined
      }

      const fsPath = join(this.#cacheDir, file).replaceAll('\\', '/').replace(/^\/+/u, '')
      return `${this.#siteBase}@fs/${encodeURI(fsPath)}${search}`
    } catch {
      return undefined
    }
  }

  static #isRecordingFile(file: string): boolean {
    if (file === '' || file.includes('/') || file.includes('\\') || file.startsWith('.')) {
      return false
    }

    const ext = extname(file).slice(1)
    return ext !== '' && Object.hasOwn(RECORDING_MEDIA_TYPES, ext)
  }
}

/** Stores cached VHS recording assets under Astro's `cacheDir`, serves them in dev. */
export class AssetStore {
  /** The cache directory on disk where recordings are stored. */
  readonly cacheDir: string

  readonly #siteBase: string
  readonly #assetsPath: string

  /**
   * Create a new asset store.
   *
   * @param config Store paths and URL configuration.
   * @param config.cacheDir The cache directory path on disk.
   * @param config.siteBase The site's base URL path, with a trailing slash.
   * @param config.assetsPath Relative path under `dist/` (and under `siteBase`) where VHS assets live.
   */
  constructor({
    cacheDir,
    siteBase,
    assetsPath,
  }: {
    cacheDir: string
    siteBase: string
    assetsPath: string
  }) {
    this.cacheDir = cacheDir
    this.#siteBase = siteBase
    this.#assetsPath = assetsPath
  }

  /** Get the absolute path for the given file. */
  filePath(file: string): string {
    return join(this.cacheDir, file)
  }

  /** Get the URL for the given file. */
  fileUrl(file: string): string {
    return `${this.#assetsUrl}${file}`
  }

  /** Whether every file of `recording` is cached here. */
  async holds(recording: Recording): Promise<boolean> {
    const present = await Promise.all(
      recording.files.map(async (file) =>
        access(this.filePath(file))
          .then(() => true)
          .catch(() => false),
      ),
    )

    return present.every(Boolean)
  }

  /** Moves every file in `files` (absolute paths) into the store under its basename. */
  async save(files: readonly string[]): Promise<void> {
    await mkdir(this.cacheDir, { recursive: true })
    await Promise.all(files.map(async (from) => this.#keepFile(from, basename(from))))
  }

  /** Connect middleware rewriting recording URLs to Vite's `/@fs/` handler during `astro dev`. */
  devMiddleware(): Connect.NextHandleFunction {
    return new DevMiddleware({
      cacheDir: this.cacheDir,
      siteBase: this.#siteBase,
      assetsUrl: this.#assetsUrl,
    }).handler()
  }

  /** Every recording filename referenced in built HTML under `dist`. */
  async referencedIn(dist: string): Promise<Set<string>> {
    const entries = await readdir(dist, { recursive: true, withFileTypes: true })
    const extensions = Object.keys(RECORDING_MEDIA_TYPES).join('|')
    const pattern = new RegExp(
      `["'=]${escapeRegExp(this.#assetsUrl)}(?<file>[0-9a-f]+\\.(?:${extensions}))(?=["'\\s>])`,
      'gu',
    )

    const pages = await Promise.all(
      entries
        .filter((entry) => entry.isFile() && entry.name.endsWith('.html'))
        .map(async (entry) => readFile(join(entry.parentPath, entry.name), 'utf8')),
    )

    return new Set(
      pages
        .values()
        .flatMap((html) => html.matchAll(pattern))
        .map((match) => match.groups?.['file'])
        .filter((file): file is string => file !== undefined),
    )
  }

  /** Copies `files` into the build's output at `dist`. */
  async copyInto(dist: string, files: ReadonlySet<string>): Promise<void> {
    if (files.size === 0) {
      return
    }

    const output = join(dist, this.#assetsPath)
    await mkdir(output, { recursive: true })

    await Promise.all(
      Array.from(files, async (file) => copyFile(this.filePath(file), join(output, file))),
    )
  }

  get #assetsUrl(): string {
    return `${this.#siteBase}${this.#assetsPath}/`
  }

  async #keepFile(from: string, file: string): Promise<void> {
    const partial = this.filePath(`.${file}.${randomUUID()}.partial`)

    try {
      await copyFile(from, partial)
      await rename(partial, this.filePath(file))
    } catch (error) {
      await rm(partial, { force: true })
      throw error
    }
  }
}

/** Escapes `text` to match itself in a `u` pattern, outside a character class. */
function escapeRegExp(text: string): string {
  return text.replaceAll(/[$()*+.?[\\\]^{|}]/gu, String.raw`\$&`)
}
