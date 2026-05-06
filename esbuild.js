const esbuild = require('esbuild');
const fs = require('fs');

const production = process.argv.includes('--production');
const watch = process.argv.includes('--watch');

async function main() {
  const contexts = await Promise.all([
    esbuild.context({
      entryPoints: ['src/extension.ts'],
      bundle: true,
      format: 'cjs',
      minify: production,
      sourcemap: !production,
      sourcesContent: false,
      platform: 'node',
      target: 'node18',
      outfile: 'out/extension.js',
      external: ['vscode'],
      logLevel: 'info'
    }),
    esbuild.context({
      entryPoints: ['src/webview/main.ts'],
      bundle: true,
      format: 'iife',
      minify: production,
      sourcemap: !production,
      sourcesContent: false,
      platform: 'browser',
      target: 'es2022',
      outfile: 'out/webview.js',
      logLevel: 'info'
    })
  ]);

  if (watch) {
    await Promise.all(contexts.map((context) => context.watch()));
    console.log('[watch] translated-markdown-preview is watching for changes');
    return;
  }

  await Promise.all(contexts.map((context) => context.rebuild()));
  await Promise.all(contexts.map((context) => context.dispose()));

  if (production) {
    fs.rmSync('out/extension.js.map', { force: true });
    fs.rmSync('out/webview.js.map', { force: true });
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
