import { availableParallelism } from 'node:os'
import { fileURLToPath } from 'node:url'

import type { Plugin } from 'vite'

import { AssetStore } from './asset-store.ts'
import type { CacheKeyFn, Variant, VideoFormat } from './recording.ts'
import { Tape, TapeError, type VhsSetting, type VhsTheme } from './vhs/index.ts'

/** The `theme` option: one theme, or a light and a dark one. */
export type ThemeOption = VhsTheme | { light: VhsTheme; dark: VhsTheme }

/** One resolved theme variant that every tape is recorded in. */
export interface ThemeVariant {
  readonly variant: Variant
  readonly theme: VhsTheme | undefined
}

/** The integration's options, as a site's Astro config passes them. */
export interface VhsOptions {
  /** `Set` declarations prepended to every tape. */
  settings?: Record<string, VhsSetting>
  /** The theme to render with. */
  theme?: ThemeOption
  /**
   * Tape commands injected before recording is started.
   *
   * Useful if you need to do some shenanigans prior to recording.
   */
  setup?: string
  /** Tape commands injected after recording is completed. */
  teardown?: string
  /** Environment variable overrides. */
  env?: Record<string, string>
  /** The video formats to record, in the order the page offers them to browsers. */
  formats?: VideoFormat[]
  /**
   * Customizes the cache key for each recording. Defaults to hashing the recording recipe (composed
   * tape + effective environment). Extend `defaultKey` to add extra invalidation inputs (such as a
   * CLI version or external rc files), or return a custom key to override it.
   */
  cacheKey?: CacheKeyFn
  /**
   * How many recordings run at once. Defaults to a quarter of the machine's cores, at least `1`.
   *
   * Set `1` when tapes share state outside `$VHS_SCRATCH`, such as a fixed port or tmux socket.
   */
  concurrency?: number
}

/** The site the options resolve against, as Astro's config has it. */
interface Site {
  readonly cacheDir: URL
  readonly base: string
  readonly build: { readonly assets: string }
}

/** Error thrown when a tape specifies a directive owned by astro-vhs (`Output` or `Set Theme`). */
export class DisallowedTapeDirectiveError extends Error {
  readonly kind: 'output' | 'theme'
  readonly directive: string

  constructor({ kind, directive }: { kind: 'output' | 'theme'; directive: string }) {
    const message =
      kind === 'output'
        ? `Tapes can't set their own \`Output\`; astro-vhs picks it: ${directive}`
        : `Tapes can't set their own \`Theme\`; astro-vhs's \`theme\` option does: ${directive}`

    super(message)

    this.name = 'DisallowedTapeDirectiveError'
    this.kind = kind
    this.directive = directive
  }
}

/** Thrown when the `concurrency` option is not a whole number of at least 1. */
export class InvalidConcurrencyError extends Error {
  readonly concurrency: number

  constructor(concurrency: number) {
    super(`\`concurrency\` takes a whole number of recordings, 1 or more, not ${concurrency}.`)

    this.name = 'InvalidConcurrencyError'
    this.concurrency = concurrency
  }
}

/** The integration's options, resolved against the site, with `setup` and `teardown` parsed. */
export class VhsConfig {
  /**
   * Cores per recording by default. Each runs a browser, a shell and ffmpeg; on 18 cores, 8 at
   * once recorded the same as 1, while at 16 typing raced the shell's prompt.
   */
  static readonly #CORES_PER_RECORDING = 4

  readonly settings: Readonly<Record<string, VhsSetting>>
  readonly variants: readonly ThemeVariant[]
  readonly setup: Tape | undefined
  readonly teardown: Tape | undefined
  readonly env: Readonly<Record<string, string>>
  readonly assets: AssetStore
  readonly formats: readonly VideoFormat[]
  readonly cacheKey: CacheKeyFn | undefined
  readonly concurrency: number

  private constructor({
    settings,
    variants,
    setup,
    teardown,
    env,
    assets,
    formats,
    cacheKey,
    concurrency,
  }: {
    settings: Readonly<Record<string, VhsSetting>>
    variants: readonly ThemeVariant[]
    setup: Tape | undefined
    teardown: Tape | undefined
    env: Readonly<Record<string, string>>
    assets: AssetStore
    formats: readonly VideoFormat[]
    cacheKey: CacheKeyFn | undefined
    concurrency: number
  }) {
    this.settings = settings
    this.variants = variants
    this.setup = setup
    this.teardown = teardown
    this.env = env
    this.assets = assets
    this.formats = formats
    this.cacheKey = cacheKey
    this.concurrency = concurrency
  }

  /** Fills in `options`' defaults against `site`, refusing a setup or teardown VHS can't run. */
  static resolve(options: VhsOptions, site: Site): VhsConfig {
    const {
      settings = {},
      theme,
      setup,
      teardown,
      env = {},
      formats = ['webm', 'mp4'],
      cacheKey,
      concurrency = Math.max(
        1,
        Math.floor(availableParallelism() / VhsConfig.#CORES_PER_RECORDING),
      ),
    } = options

    if (!Number.isInteger(concurrency) || concurrency < 1) {
      throw new InvalidConcurrencyError(concurrency)
    }

    const trimmedAssets = site.build.assets.replaceAll(/^\/+|\/+$/gu, '')
    const assets = new AssetStore({
      cacheDir: fileURLToPath(new URL('vhs/', site.cacheDir)),
      siteBase: site.base.replace(/\/?$/u, '/'),
      assetsPath: trimmedAssets === '' ? 'vhs' : `${trimmedAssets}/vhs`,
    })

    return new VhsConfig({
      settings,
      variants: VhsConfig.#resolveThemes(theme),
      setup: setup === undefined ? undefined : VhsConfig.readTape(setup),
      teardown:
        teardown === undefined
          ? undefined
          : (() => {
              const tape = VhsConfig.readTape(teardown)
              if (tape.header.length > 0) {
                throw new TapeError({ kind: 'teardown-header', lines: tape.header })
              }

              return tape
            })(),
      env,
      assets,
      formats,
      cacheKey,
      concurrency,
    })
  }

  static #resolveThemes(theme: ThemeOption | undefined): readonly ThemeVariant[] {
    if (theme === undefined || typeof theme === 'string' || !('light' in theme)) {
      return [{ variant: 'default', theme }]
    }

    return [
      { variant: 'light', theme: theme.light },
      { variant: 'dark', theme: theme.dark },
    ]
  }

  /**
   * Parses a tape from the site, refusing an `Output` or `Set Theme`: the integration owns where
   * recordings are written and which theme colors they use.
   */
  static readTape(source: string): Tape {
    const tape = Tape.parse(source)

    const [output] = tape.outputs
    if (output !== undefined) {
      throw new DisallowedTapeDirectiveError({ kind: 'output', directive: output.format() })
    }

    const theme = tape.sets.find((set) => set.key === 'Theme')
    if (theme !== undefined) {
      throw new DisallowedTapeDirectiveError({ kind: 'theme', directive: theme.format() })
    }

    return tape
  }

  /** Configures Vite to allow and serve recordings via `/@fs/` during `astro dev`. */
  vitePlugin(): Plugin {
    return {
      name: 'astro-vhs:dev-server',
      // Setting `allow` in `config` would drop Vite's default, the workspace root. The resolved
      // list is matched as is, so Windows paths need forward slashes.
      configResolved: ({ server }) => {
        server.fs.allow.push(this.assets.cacheDir.replaceAll('\\', '/'))
      },
      configureServer: (server) => {
        server.middlewares.use(this.assets.devMiddleware())
      },
    }
  }
}
