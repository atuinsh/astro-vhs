import { defineConfig } from 'tsdown'

export default defineConfig({
  entry: ['src/index.ts', 'src/recording.ts', 'src/autoplay.ts'],
  format: 'esm',
  fixedExtension: false,
  dts: true,
  sourcemap: true,
  clean: true,
  treeshake: { moduleSideEffects: false },
  deps: {
    neverBundle: ['vite', 'mdast', 'mdast-util-mdx-expression', 'mdast-util-mdx-jsx', 'vfile'],
  },
  copy: ['src/VHSTape.astro'],
})
