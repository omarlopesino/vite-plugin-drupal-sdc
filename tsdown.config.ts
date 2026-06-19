import { defineConfig } from 'tsdown';

export default defineConfig({
  entry: './src/index.ts',
  // Emit dist/index.d.ts alongside the bundle.
  dts: true,
  // format defaults to esm → dist/index.mjs
});
