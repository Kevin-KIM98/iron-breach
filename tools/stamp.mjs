// 판 번호 찍기: js·css 내용으로 만든 번호와 모듈 목록을 index.html 에 적는다.
// 사용: node tools/stamp.mjs        (js·css 를 고친 뒤 커밋 전에. 안 찍으면 node test/sim.test.mjs 가 알려 준다)
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const walk = (dir) => readdirSync(join(root, dir)).sort().flatMap((f) => {
  const rel = `${dir}/${f}`;
  return statSync(join(root, rel)).isDirectory() ? walk(rel) : f.endsWith('.js') ? [rel] : [];
});
// 지금 파일들로 계산한 { version, files }
export function currentStamp() {
  const files = walk('js'), h = createHash('sha256');
  for (const f of [...files, 'css/style.css']) { h.update(f); h.update(readFileSync(join(root, f))); }
  return { version: h.digest('hex').slice(0, 10), files };
}
// index.html 에 적혀 있는 { version, files, cssVersion }
export function readStamp() {
  const html = readFileSync(join(root, 'index.html'), 'utf8');
  const m = html.match(/var V = '([^']*)', FILES = (\[[^\]]*\]);\s*\/\* stamp \*\//), c = html.match(/css\/style\.css\?v=([0-9a-f]+)/);
  return m ? { version: m[1], files: JSON.parse(m[2].replace(/'/g, '"')), cssVersion: c ? c[1] : null } : null;
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { version, files } = currentStamp(), file = join(root, 'index.html');
  let html = readFileSync(file, 'utf8');
  html = html.replace(/var V = '[^']*', FILES = \[[^\]]*\];(\s*\/\* stamp \*\/)/, `var V = '${version}', FILES = [${files.map((f) => `'${f}'`).join(', ')}];$1`);
  html = html.replace(/css\/style\.css(\?v=[0-9a-f]+)?/, `css/style.css?v=${version}`);
  writeFileSync(file, html);
  console.log('판 번호', version, '· 모듈', files.length, '개');
}
