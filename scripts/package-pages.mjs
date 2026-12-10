import { mkdir, copyFile, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';

await mkdir('pages-dist', {recursive:true});
const modules = ['client.js','catalog.js','browser-demo.js','schedule.js','crm-view.js','crm-summary.js','operations.js','crm-operations.js'];
const sources = await Promise.all(modules.map(file => readFile('dist/' + file,'utf8')));
const style = await readFile('public/style.css','utf8');
const hash = createHash('sha256').update(style);
for (const source of sources) hash.update(source);
const revision = '?v=' + hash.digest('hex').slice(0,12);
await Promise.all([
  ...['style.css','hero-interior.webp','winter.jpg','service-hair.webp','service-beard.webp','service-combo.webp','service-machine.webp',
    'master-anton.webp','master-ilya.webp','master-mark.webp','master-denis.webp',
    'master-stock-1.webp','master-stock-2.webp','master-stock-3.webp']
    .map(file => copyFile('public/' + file, 'pages-dist/' + file)),
  ...modules.map((file,index) => writeFile('pages-dist/' + file,sources[index].replace(/(['"])(\.\/[a-z-]+\.js)\1/g,
    (_,quote,path) => quote + path + revision + quote))),
]);
const html = (await readFile('public/index.html', 'utf8'))
  .replace('<html lang="ru">', '<html lang="ru" data-demo="pages">')
  .replaceAll('="/', '="./')
  .replace(/(\.\/(?:style\.css|client\.js))"/g, '$1' + revision + '"');
await writeFile('pages-dist/index.html', html);
await writeFile('pages-dist/.nojekyll', '');
