import { mkdir, copyFile, readFile, writeFile } from 'node:fs/promises';

await mkdir('pages-dist', {recursive:true});
await Promise.all([
  ...['style.css','hero.jpg','winter.jpg'].map(file => copyFile('public/' + file, 'pages-dist/' + file)),
  ...['client.js','catalog.js','browser-demo.js'].map(file => copyFile('dist/' + file, 'pages-dist/' + file)),
]);
const html = (await readFile('public/index.html', 'utf8'))
  .replace('<html lang="ru">', '<html lang="ru" data-demo="pages">')
  .replace(/^.*telegram\.org\/js\/telegram-web-app\.js.*\r?\n/m, '')
  .replaceAll('="/', '="./');
await writeFile('pages-dist/index.html', html);
await writeFile('pages-dist/.nojekyll', '');
