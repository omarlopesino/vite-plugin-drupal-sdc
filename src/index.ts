import { resolve, join, relative } from 'path';
import {
  readdirSync,
  existsSync,
  statSync,
  renameSync,
  rmSync,
  readFileSync,
  writeFileSync,
} from 'fs';
import type { Plugin, ResolvedConfig } from 'vite';

export interface DrupalSdcOptions {
  /** Components directory relative to project root. Defaults to `'components'`. */
  componentsDir?: string;
  /** Build output directory relative to project root. Defaults to `'dist'`. */
  distDir?: string;
}

/** A file relocated from the dist staging area back into its component directory. */
interface MovedFile {
  from: string;
  to: string;
}

/** Shape of a single Vite manifest entry that this plugin needs to touch. */
interface ManifestEntry {
  file?: string;
  css?: string[];
  [key: string]: unknown;
}

/**
 * Vite plugin: self-contained Drupal SDC component build pipeline.
 *
 * 1. Discovers component entry points (TS/JS/CSS under `<componentsDir>/<name>/src/`)
 *    and injects them into Rollup input — no manual input wiring needed.
 * 2. Routes `entryFileNames` and `assetFileNames` so compiled files land under
 *    `<distDir>/<componentsDir>/<name>/`.
 * 3. After build: moves those files back to `<componentsDir>/<name>/` and rewrites
 *    the Vite manifest so paths remain valid.
 *
 * Idempotent in watch mode — Vite emits a fresh manifest each cycle, and each
 * `closeBundle` only processes files that exist in the dist staging area.
 */
export default function drupalSdc(options: DrupalSdcOptions = {}): Plugin {
  const { componentsDir = 'components', distDir = 'dist' } = options;

  let config: ResolvedConfig;

  /** Populated in the `config` hook, read in the `assetFileNames` closure. */
  let componentNames: string[] = [];

  return {
    name: 'vite-plugin-drupal-sdc',

    config(userConfig) {
      const root = userConfig.root ?? process.cwd();
      const absComponentsDir = resolve(root, componentsDir);

      if (!existsSync(absComponentsDir)) return null;

      const inputs: Record<string, string> = {};
      componentNames = [];

      for (const dir of readdirSync(absComponentsDir)) {
        const dirPath = join(absComponentsDir, dir);
        if (!statSync(dirPath).isDirectory()) continue;

        let hasEntry = false;

        for (const [ext, entryPath] of [
          ['ts', resolve(dirPath, 'src', `${dir}.ts`)],
          ['js', resolve(dirPath, 'src', `${dir}.js`)],
          ['css', resolve(dirPath, 'src', `${dir}.css`)],
        ] as const) {
          if (!existsSync(entryPath)) continue;
          // CSS gets the extension in the key to avoid collisions with same-named JS entries.
          inputs[
            ext === 'css'
              ? `${componentsDir}/${dir}/${dir}.css`
              : `${componentsDir}/${dir}/${dir}`
          ] = entryPath;
          hasEntry = true;
        }

        if (hasEntry) componentNames.push(dir);
      }

      if (Object.keys(inputs).length === 0) return null;

      return {
        build: {
          rollupOptions: {
            input: inputs,
            output: {
              entryFileNames: (chunkInfo) => {
                if (chunkInfo.facadeModuleId?.includes(`/${componentsDir}/`)) {
                  const name = chunkInfo.facadeModuleId
                    .split(`/${componentsDir}/`)[1]
                    .split('/')[0];
                  return `${componentsDir}/${name}/${name}.js`;
                }
                return '[name].js';
              },
              assetFileNames: (assetInfo) => {
                // CSS entry points carry a full path as their name (e.g. components/card/card.css);
                // return it verbatim so Rollup doesn't mangle the path.
                const name = assetInfo.names?.[0] ?? assetInfo.name;
                if (name?.endsWith('.css')) return name;
                if (name) {
                  for (const componentName of componentNames) {
                    if (name.includes(componentName)) {
                      return `${componentsDir}/${componentName}/${componentName}.${name
                        .split('.')
                        .pop()}`;
                    }
                  }
                }
                return '[name][extname]';
              },
            },
          },
        },
      };
    },

    configResolved(resolvedConfig) {
      config = resolvedConfig;
    },

    closeBundle() {
      const root = config.root;
      const absDistComponents = resolve(root, distDir, componentsDir);

      if (!existsSync(absDistComponents)) return;

      const movedFiles: MovedFile[] = [];
      const absDistDir = resolve(root, distDir);

      for (const componentName of readdirSync(absDistComponents)) {
        const sourceDir = join(absDistComponents, componentName);
        if (!statSync(sourceDir).isDirectory()) continue;

        const targetDir = resolve(root, componentsDir, componentName);
        if (!existsSync(targetDir)) continue;

        for (const file of readdirSync(sourceDir)) {
          const sourcePath = join(sourceDir, file);
          const targetPath = join(targetDir, file);

          if (!existsSync(sourcePath)) continue;

          try {
            renameSync(sourcePath, targetPath);
            movedFiles.push({
              from: relative(absDistDir, sourcePath),
              to: relative(absDistDir, targetPath),
            });
          } catch (err) {
            this.warn(
              `vite-plugin-drupal-sdc: could not move ${file}: ${(err as Error).message}`,
            );
          }
        }
      }

      if (config.command === 'build' && !config.build?.watch) {
        try {
          rmSync(absDistComponents, { recursive: true, force: true });
        } catch (err) {
          this.warn(
            `vite-plugin-drupal-sdc: could not remove ${absDistComponents}: ${(err as Error).message}`,
          );
        }
      }

      if (movedFiles.length > 0) {
        rewriteManifest(
          resolve(root, distDir, '.vite', 'manifest.json'),
          movedFiles,
        );
      }
    },
  };
}

export { drupalSdc };

/**
 * Rewrites manifest `file` and `css[]` paths for moved files.
 * Idempotent: Vite emits a fresh manifest each build, so already-rewritten
 * paths from a prior cycle are never present when this runs.
 */
function rewriteManifest(manifestPath: string, movedFiles: MovedFile[]): void {
  if (!existsSync(manifestPath)) return;

  const pathMap = new Map(movedFiles.map(({ from, to }) => [from, to]));
  const manifest: Record<string, ManifestEntry> = JSON.parse(
    readFileSync(manifestPath, 'utf-8'),
  );
  let dirty = false;

  for (const entry of Object.values(manifest)) {
    if (entry.file && pathMap.has(entry.file)) {
      entry.file = pathMap.get(entry.file);
      dirty = true;
    }
    // JS entries that import CSS get a `css` array of asset paths.
    if (Array.isArray(entry.css)) {
      entry.css = entry.css.map((p) => {
        if (pathMap.has(p)) {
          dirty = true;
          return pathMap.get(p) as string;
        }
        return p;
      });
    }
  }

  if (dirty) writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
}
