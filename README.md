<div align="center">
  <img src="./assets/astro-vhs-gh-cover.png" alt="AstroVHS" width="420" />
  <h1>AstroVHS</h1>
</div>

[![npm](https://img.shields.io/npm/v/@atuin.sh/astro-vhs)](https://www.npmjs.com/package/@atuin.sh/astro-vhs)
[![Downloads](https://img.shields.io/npm/dm/@atuin.sh/astro-vhs)](https://www.npmjs.com/package/@atuin.sh/astro-vhs)
[![CI](https://github.com/atuinsh/astro-vhs/actions/workflows/ci.yml/badge.svg)](https://github.com/atuinsh/astro-vhs/actions/workflows/ci.yml)
[![Docs](https://github.com/atuinsh/astro-vhs/actions/workflows/docs.yml/badge.svg)](https://atuinsh.github.io/astro-vhs/)
[![Node](https://img.shields.io/node/v/@atuin.sh/astro-vhs)](https://nodejs.org/)
[![License](https://img.shields.io/github/license/atuinsh/astro-vhs)](./LICENSE)

Astro plugin for rendering [`charmbracelet/vhs`](https://github.com/charmbracelet/vhs) tapes. At
Atuin, we render a ton of terminal output. We love
[`charmbracelet/vhs`](https://github.com/charmbracelet/vhs) and wanted it in our Starlight docs.
With this astro integration, that's easy!

```mdx
import VHSTape from '@atuin.sh/astro-vhs/VHSTape.astro'

<VHSTape alt="Searching shell history with Atuin">
  Type "atuin search -i" Enter Sleep 1s Type "git push" Sleep 2s Up Sleep 1s Up Sleep 1.5s Escape
  Sleep 500ms
</VHSTape>
```

![Searching shell history with Atuin](./assets/demo.gif)

### Standout Features

- You get to write [`.tape`](https://github.com/charmbracelet/vhs) files right in your docs.
- Solid performance—dev builds are cached and instant.
- Custom theming support

## Quick Start

First, install the library in your project:

```bash
npm i --save @atuin.sh/astro-vhs
```

(or, you know—[`bun`](https://bun.com/), [`pnpm`](https://pnpm.io/), [`yarn`](https://yarnpkg.com/))

Then, add the plugin in your `astro.config.mjs`:

```js
// astro.config.mjs
import { unified } from '@astrojs/markdown-remark'
import vhs from '@atuin.sh/astro-vhs'
import { defineConfig } from 'astro/config'

export default defineConfig({
  markdown: { processor: unified() },
  integrations: [
    vhs({
      theme: { light: 'Catppuccin Latte', dark: 'Catppuccin Mocha' },
      settings: { Shell: 'zsh', FontFamily: 'IBM Plex Mono', Width: 1200, Height: 600 },
    }),
  ],
})
```

> [!NOTE]
>
> This plugin requires `@astrojs/mdx` (included in Starlight) and `@astrojs/markdown-remark`'s
> `unified` processor (Astro's default processor skips remark plugins), plus
> [VHS](https://github.com/charmbracelet/vhs) installed on `PATH`.

In any `.mdx` file, define your tape:

```mdx
<VHSTape alt="Printing JSON">{`
  Type "echo '{ok: true}'"
  Enter
`}</VHSTape>
```

![Printing JSON](./assets/quick-start.gif)

For more information, see the [docs page](https://atuinsh.github.io/astro-vhs/).
