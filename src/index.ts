import { fileURLToPath } from 'node:url'

import type { AstroIntegration, HookParameters } from 'astro'
import type { ViteDevServer } from 'vite'

import { VhsConfig, type VhsOptions } from './config.ts'
import { Recorder } from './recorder.ts'
import { VhsTapeElement } from './remark.ts'
import { VhsCli } from './vhs/index.ts'

export {
  DisallowedTapeDirectiveError,
  InvalidConcurrencyError,
  type ThemeOption,
  type VhsOptions,
} from './config.ts'
export {
  MissingRecordingOutputsError,
  RecorderError,
  RecordingFailedError,
  VhsNotInstalledError,
} from './recorder.ts'
export {
  InvalidRecordingsPayloadError,
  UnprocessedTapeElementError,
  type CacheKeyFn,
  type RecordingRecipe,
  type VideoFormat,
} from './recording.ts'
export { EmptyTapeElementError, InvalidTapeExpressionError, VhsTapeElementError } from './remark.ts'
export type { VhsSetting, VhsTheme, VhsThemeColors } from './vhs/index.ts'

class VhsIntegration implements AstroIntegration {
  readonly name = 'astro-vhs'

  readonly hooks: AstroIntegration['hooks'] = {
    'astro:config:setup': (params) => {
      this.#setup(params)
    },
    'astro:server:setup': ({ server }) => {
      this.#server = server
    },
    'astro:build:done': async (params) => this.#settle(params),
  }

  readonly #options: VhsOptions
  /** Set once Astro has resolved its config, which every later hook comes after. */
  #config: VhsConfig | undefined
  #server: ViteDevServer | undefined

  constructor(options: VhsOptions) {
    this.#options = options
  }

  #setup({ config, command, updateConfig }: HookParameters<'astro:config:setup'>): void {
    this.#config = VhsConfig.resolve(this.#options, config)

    const recorder = new Recorder({
      config: this.#config,
      // oxlint-disable-next-line node/no-process-env -- the recorded shell starts from the build's environment, read once here
      vhs: new VhsCli({ env: process.env }),
      background: command === 'dev',
      onSettled: (importer) => {
        this.#reloadImporter(importer)
      },
    })

    updateConfig({
      markdown: {
        remarkPlugins: [[VhsTapeElement.remarkPlugin, { recorder }]],
      },
      vite: { plugins: [this.#config.vitePlugin()] },
    })
  }

  #reloadImporter(importer: string): void {
    if (this.#server === undefined) {
      return
    }

    const modules = this.#server.moduleGraph.getModulesByFile(importer)
    if (modules !== undefined) {
      for (const mod of modules) {
        this.#server.moduleGraph.invalidateModule(mod)
      }
    }

    this.#server.ws.send({ type: 'full-reload' })
  }

  /** Copies every recording referenced in the built HTML from the cache into `dist/`. */
  async #settle({ dir }: HookParameters<'astro:build:done'>): Promise<void> {
    if (this.#config === undefined) {
      return
    }

    const { assets } = this.#config
    const dist = fileURLToPath(dir)
    const used = await assets.referencedIn(dist)

    await assets.copyInto(dist, used)
  }
}

/** Records terminal sessions from VHS tapes. */
export default function vhs(options: VhsOptions = {}): AstroIntegration {
  return new VhsIntegration(options)
}
