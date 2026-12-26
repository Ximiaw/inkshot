import { build, context } from 'esbuild';

const watch = process.argv.includes('--watch');
const common = { bundle: true, minify: !watch, target: 'es2022', logLevel: 'info' };
const builds = [
  { ...common, entryPoints: ['src/extension.ts'], outfile: 'dist/extension.cjs',
    platform: 'node', external: ['vscode'], loader: { '.html': 'text' } },
  { ...common, entryPoints: ['src/webview/main.ts'], outfile: 'dist/webview/main.js',
    platform: 'browser' },
];
for (const options of builds) {
  if (watch) await (await context(options)).watch();
  else await build(options);
}
