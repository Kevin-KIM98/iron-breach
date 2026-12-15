// 3D 모델 다시 만들기: tools/models/src/*.glb → models/<이름>.json + .bin + .jpg
// 사용: node tools/models/build.mjs [이름…]     (필요: python3 + numpy + Pillow)
// 판정 상자 크기(js/config.js)를 바꿨다면 이 명령을 다시 돌려야 모델이 새 크기에 맞는다 (안 돌리면 테스트가 알려 준다).
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CONFIG } from '../../js/config.js';
import { modelFit } from '../../js/modelformat.js';

const here = dirname(fileURLToPath(import.meta.url));
const out = resolve(here, '../../models');
const M = CONFIG.look.models;
const names = process.argv.length > 2 ? process.argv.slice(2) : [...M.names, ...M.props];
const tmp = mkdtempSync(join(tmpdir(), 'ib-models-'));
for (const name of names) {
  const spec = JSON.parse(readFileSync(join(here, 'specs', name + '.json'), 'utf8'));
  // 차량(names)은 차체·포탑·포신으로 잘라 판정 상자에 맞추고, 통짜 모델(props: 바위·폐허·드론)은 통째로 쓴다
  const full = { name, glb: join(here, 'src', name + '.glb'), texSize: spec.texSize || M.texSize, ...(spec.tex || {}) };   // tex: { bright, gamma, sat }
  if (M.names.includes(name)) Object.assign(full, { cut: spec.cut, adjust: spec.adjust || {}, fit: modelFit(CONFIG, name) });
  const file = join(tmp, name + '.json');
  writeFileSync(file, JSON.stringify(full));
  console.log('──', name);
  execFileSync('python3', ['-I', join(here, 'convert.py'), file, out], { stdio: 'inherit' });
}
