**@NOTE:** This plugin repository is still a work in progress, it may be moved to another group, or completely renamed.

# vite-plugin-drupal-sdc

A [Vite](https://vite.dev) plugin that compiles [Drupal SDC](https://www.drupal.org/docs/develop/theming-drupal/using-single-directory-components) (Single Directory Components) through the full Vite/Rollup build pipeline — from discovering entry points to rewriting the build manifest.

It removes all manual Rollup input wiring for components: drop a `src/<name>.{ts,js,css}` file inside a component directory and it is automatically built, with its compiled output placed back next to the component's Twig template.

## What it does

For a theme/project laid out as:

```
components/
  card/
    card.component.yml
    card.twig
    src/
      card.ts
      card.css
```

the plugin:

1. **Discovers** every component entry point (`<componentsDir>/<name>/src/<name>.ts|js|css`) and injects them as Rollup inputs — no manual `rollupOptions.input` needed.
2. **Routes** `entryFileNames` / `assetFileNames` so compiled files are emitted under `<distDir>/<componentsDir>/<name>/`.
3. **After the build**, moves the compiled files back into `<componentsDir>/<name>/` (next to the template) and rewrites the Vite manifest (`file` and `css[]` paths) so they stay valid.

It is idempotent in watch mode: Vite emits a fresh manifest each cycle, and each `closeBundle` only processes files present in the dist staging area.

## Install

```bash
npm install -D @omarlopesino/vite-plugin-drupal-sdc
```

`vite` is a peer dependency (`^5 || ^6 || ^7`).

## Usage

```js
// vite.config.js
import { defineConfig } from 'vite';
import drupalSdc from '@omarlopesino/vite-plugin-drupal-sdc';

export default defineConfig({
  build: {
    manifest: true,
  },
  plugins: [
    drupalSdc({ componentsDir: 'components' }),
  ],
});
```

## Options

| Option          | Type     | Default        | Description                                            |
| --------------- | -------- | -------------- | ------------------------------------------------------ |
| `componentsDir` | `string` | `'components'` | Components directory, relative to the project root.    |
| `distDir`       | `string` | `'dist'`       | Build output directory, relative to the project root.  |

## License

MIT
