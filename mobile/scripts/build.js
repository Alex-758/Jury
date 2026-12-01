'use strict';
const fs = require('fs');
const path = require('path');
const esbuild = require('esbuild');
const root = path.resolve(__dirname, '../..');
const mobile = path.join(root, 'mobile');
const out = path.join(mobile, 'www');

async function build() {
  fs.mkdirSync(out, { recursive: true });
  fs.cpSync(path.join(root, 'src/renderer'), out, { recursive: true });
  let html = fs.readFileSync(path.join(out, 'index.html'), 'utf8');
  html = html.replace('<html lang="zh-CN">', '<html lang="zh-CN" class="mobile">');
  html = html.replace('<meta charset="UTF-8">', '<meta charset="UTF-8">\n  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">');
  html = html.replace('img-src \'self\' data: mmimg:;', 'img-src \'self\' data: blob: https://localhost capacitor:;');
  html = html.replace("object-src 'none';", "worker-src 'self' blob:; object-src 'none';");
  html = html.replace('<link rel="stylesheet" href="css/app.css">', '<link rel="stylesheet" href="css/app.css">\n  <link rel="stylesheet" href="css/mobile.css">');
  html = html.replace('<script src="js/util.js"></script>', '<script src="js/mobile.js"></script>\n  <script src="js/util.js"></script>');
  fs.writeFileSync(path.join(out, 'index.html'), html);
  fs.copyFileSync(path.join(mobile, 'src/mobile.css'), path.join(out, 'css/mobile.css'));
  fs.copyFileSync(require.resolve('pdfjs-dist/legacy/build/pdf.worker.min.mjs', { paths: [root] }), path.join(out, 'js/pdf.worker.min.mjs'));
  fs.rmSync(path.join(out, 'js/pdf.worker.min.js'), { force: true });
  await esbuild.build({
    entryPoints: [path.join(mobile, 'src/platform.js')], outfile: path.join(out, 'js/mobile.js'),
    bundle: true, platform: 'browser', target: ['chrome100'], format: 'iife',
    inject: [path.join(mobile, 'src/transport.js')],
    alias: { crypto: path.join(mobile, 'src/cache-key.js') },
    plugins: [{ name: 'mobile-images', setup(build) {
      build.onResolve({ filter: /^\.\/images$/ }, args => args.importer.endsWith('providers.js')
        ? { path: path.join(mobile, 'src/images.js') } : undefined);
    } }]
  });
  console.log('Android web assets built from the shared Jury renderer and providers.');
}
build().catch(err => { console.error(err); process.exitCode = 1; });
