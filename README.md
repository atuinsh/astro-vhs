# astro-vhs

[VHS Tapes](https://github.com/charmbracelet/vhs) in [Astro](https://astro.build/) pages.

```mdx
import VHSTape from '@atuin/astro-vhs/VHSTape.astro'

<VHSTape alt="Searching history for git pushes">Ctrl+R Type "git push" Sleep 1s Tab</VHSTape>
```

TODO CLAUDE RECORDING HERE

## Quick Start

First, install the library in your project:

```bash
npm i --save @atuin.sh/astro-vhs
```

Then, add the plugin in your `astro.config.mjs`:

```js
// astro.config.mjs
import { unified } from '@astrojs/markdown-remark'
import vhs from '@atuin/astro-vhs'

export default defineConfig({
  markdown: { processor: unified() },
  integrations: [
    vhs({
      theme: { light: lightTheme, dark: darkTheme },
      settings: { Shell: 'zsh', FontFamily: 'IBM Plex Mono', Width: 1200, Height: 600 },
      env: { ZDOTDIR: fileURLToPath(new URL('vhs/shell', import.meta.url)) },
      setup: 'Type `source "$ZDOTDIR/.zshrc" && clear`\nEnter',
    }),
  ],
})
```

> [!NOTE]
>
> This plugin requires `@astrojs/mdx` (included in Starlight) and `@astrojs/markdown-remark`'s
> `unified` processor.
>
> These are part of the default Astro config.

In any `.mdx` file, define your tape:

```mdx
<VHSTape alt="Printing JSON">
    Type "echo '{\"ok\": true}'"
    Enter
</VHSTape>
```

TODO CLAUDE RECORDING HERE

For more information, see the [docs page](TODO).
