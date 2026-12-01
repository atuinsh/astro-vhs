import { unified } from '@astrojs/markdown-remark'
import starlight from '@astrojs/starlight'
import vhs from '@atuin.sh/astro-vhs'
import { defineConfig } from 'astro/config'
import starlightTypeDoc, { typeDocSidebarGroup } from 'starlight-typedoc'

export default defineConfig({
  // GitHub Pages serves the site under `https://<owner>.github.io/<repo>/`, which the Pages
  // workflow passes in; a local build serves from `/`.
  site: process.env.SITE,
  base: process.env.BASE,
  // Astro's default processor skips remark plugins, and astro-vhs finds tapes with one.
  markdown: { processor: unified() },
  integrations: [
    starlight({
      title: 'AstroVHS',
      pagefind: false,
      pagination: false,
      plugins: [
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
