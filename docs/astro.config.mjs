import { unified } from '@astrojs/markdown-remark'
import starlight from '@astrojs/starlight'
import vhs from '@atuin.sh/astro-vhs'
import { defineConfig } from 'astro/config'
import starlightLlmsTxt from 'starlight-llms-txt'
import starlightTypeDoc, { typeDocSidebarGroup } from 'starlight-typedoc'

export default defineConfig({
  site: process.env.SITE ?? 'https://atuinsh.github.io',
  base: process.env.BASE,
  // Astro's default processor skips remark plugins, and astro-vhs finds tapes with one.
  markdown: { processor: unified() },
  integrations: [
    starlight({
      title: 'AstroVHS',
      description: 'Record VHS tapes into Astro pages.',
      pagefind: false,
      pagination: false,
      plugins: [
        starlightLlmsTxt(),
        starlightTypeDoc({
          entryPoints: ['../src/index.ts'],
          tsconfig: '../tsconfig.json',
          sidebar: { label: 'Reference' },
        }),
      ],
      sidebar: ['index', typeDocSidebarGroup],
    }),
    vhs({
      theme: { light: 'Catppuccin Latte', dark: 'Catppuccin Mocha' },
      settings: { FontSize: 28, Width: 1200, Height: 400 },
    }),
  ],
})
