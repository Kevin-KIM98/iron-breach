# GLB → 게임용 파일 (models/<name>.json + .bin + 텍스처 jpg)
# 사용: node tools/models/build.mjs  (이 파일을 직접 부를 일은 없다: python3 -I convert.py <spec.json> <outdir>)
import sys, json, io, os
import numpy as np
from PIL import Image
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import glb, meshops as M

spec = json.load(open(sys.argv[1])); outdir = sys.argv[2]; os.makedirs(outdir, exist_ok=True)
name = spec['name']
js, binb = glb.load(spec['glb'])
soup = M.to_soup(glb.flatten(js, binb))

# 1) 축 맞추기: 앞 = +z, 위 = +y, 바닥 y=0, 가운데 x=z=0, 길이를 1로
perm = spec.get('axes', [0, 1, 2]); sign = spec.get('signs', [1, 1, 1])
s2 = soup.copy()
s2[:, :, :3] = soup[:, :, :3][:, :, perm] * sign; s2[:, :, 3:6] = soup[:, :, 3:6][:, :, perm] * sign
if np.linalg.det(np.eye(3)[perm] * np.array(sign)[:, None]) < 0: s2 = s2[:, ::-1, :]
lo, hi = M.bbox(s2)
L = hi[2] - lo[2]
s2 = M.affine(s2, [1 / L] * 3, [-(lo[0] + hi[0]) / 2 / L, -lo[1] / L, -(lo[2] + hi[2]) / 2 / L])
lo, hi = M.bbox(s2)
print('normalized bbox', lo.round(3), hi.round(3), 'tris', len(s2))

parts = {}
cut = spec.get('cut')
if not cut:
    parts['hull'] = s2
else:
    # 2) 포탑 떼기: y > ty 이고 x·z 가 포탑 범위 안
    below, above = M.split(s2, 1, cut['ty'])
    xl, rest = M.split(above, 0, cut['x0']); rest, xr = M.split(rest, 0, cut['x1'])
    zb, rest = M.split(rest, 2, cut['z0'])
    hull = [below, xl, xr, zb]
    # 3) 포신(+포방패) 떼기: 포탑 앞면 gz 보다 앞
    tur, front = M.split(rest, 2, cut['gz'])
    if 'gx' in cut:      # 포신 옆으로 벗어난 앞쪽 조각은 포탑에 남긴다
        fl, front = M.split(front, 0, -cut['gx']); front, fr = M.split(front, 0, cut['gx'])
        tur = np.concatenate([tur, fl, fr], 0)
    tur_box = M.bbox(tur)
    if 'gy' in cut:      # 포신 아래로 벗어난 앞쪽 조각은 포탑에 남긴다 (gyTo: 'hull' 이면 차체로)
        fd, front = M.split(front, 1, cut['gy'])
        if cut.get('gyTo') == 'hull': hull.append(fd)
        else: tur = np.concatenate([tur, fd], 0)
    parts = {'hull': np.concatenate(hull, 0), 'turret': tur, 'gun': front}
for k in parts: parts[k] = M.drop_slivers(parts[k])
adj = spec.get('adjust', {})
# 2-0) 포신 눕히기: 생성된 모델의 포신이 위로 들려 있으면 수평으로 돌려 놓는다 (게임이 포 각도를 직접 돌리므로 원본은 수평이어야 한다)
if cut and adj.get('gunLevel'):
    g = parts['gun']; P = g[:, :, :3].reshape(-1, 3); z0, z1 = P[:, 2].min(), P[:, 2].max(); Lg = z1 - z0
    def mid(f0, f1):
        m = (P[:, 2] >= z0 + f0 * Lg) & (P[:, 2] <= z0 + f1 * Lg); q = P[m]
        return (q[:, 1].min() + q[:, 1].max()) / 2, q[:, 2].mean()
    (ya, za), (yb, zb) = mid(0.35, 0.5), mid(0.8, 0.95)
    ang = np.arctan2(yb - ya, zb - za); c, sn = np.cos(ang), np.sin(ang)
    py = ya - (za - z0) * np.tan(ang); pz = z0                       # 포신 축이 자른 면과 만나는 점
    for o in (0, 3):                                                # 위치(0)와 법선(3)을 같은 각도로
        y = g[:, :, o + 1] - (py if o == 0 else 0); z = g[:, :, o + 2] - (pz if o == 0 else 0)
        g[:, :, o + 1] = y * c - z * sn + (py if o == 0 else 0); g[:, :, o + 2] = y * sn + z * c + (pz if o == 0 else 0)
    cut['boreY'] = float(py)
    print(' gun levelled by', round(float(np.degrees(ang)), 1), 'deg, boreY', round(float(py), 3))
# 2-1) 자른 자리 막기: 차체 윗면(포탑 밑)과 포탑 바닥에 뚜껑. 색은 차체 갑판의 한 점을 찍어 쓴다
if cut:
    hsoup = parts['hull']; nrm = np.cross(hsoup[:, 1, :3] - hsoup[:, 0, :3], hsoup[:, 2, :3] - hsoup[:, 0, :3])
    ar = np.linalg.norm(nrm, axis=1); upf = (nrm[:, 1] / np.maximum(ar, 1e-12) > 0.95) & (hsoup[:, :, 1].mean(1) > cut['ty'] * 0.85)
    big = np.argmax(np.where(upf, ar, 0)); cap_uv = hsoup[big, :, 6:8].mean(0)
    if cut.get('capFromTurret'):   # 뚜껑 색을 포탑(방패)의 가장 큰 면에서 찍는다
        tt = parts['turret']; cap_uv = tt[np.argmax(M.area(tt)), :, 6:8].mean(0)
    if 'capFrom' in cut:   # 뚜껑 색을 찍을 자리를 직접 지정 (x, z): 그 자리에 가장 가까운 윗면 삼각형
        cc = hsoup[:, :, [0, 2]].mean(1); d = np.linalg.norm(cc - cut['capFrom'], axis=1) + np.where(upf, 0, 9)
        cap_uv = hsoup[np.argmin(d), :, 6:8].mean(0)
    # 포탑을 자른 단면의 바깥 테두리(볼록 껍질)를 살짝 줄여 뚜껑으로 쓴다 → 포탑 밑에 꼭 가려진다
    tp = parts['turret'][:, :, :3].reshape(-1, 3); ring = tp[np.abs(tp[:, 1] - cut['ty']) < 1e-6][:, [0, 2]]
    pts = sorted(set(map(tuple, np.round(ring, 5))))
    def half(ps):
        h = []
        for q in ps:
            while len(h) >= 2 and (h[-1][0] - h[-2][0]) * (q[1] - h[-2][1]) - (h[-1][1] - h[-2][1]) * (q[0] - h[-2][0]) <= 0: h.pop()
            h.append(q)
        return h
    hullpts = np.array(half(pts)[:-1] + half(pts[::-1])[:-1])        # 반시계 (x,z 평면)
    hull_box = M.bbox(parts['hull'])
    if 'capZMin' in cut: hullpts[:, 1] = np.maximum(hullpts[:, 1], cut['capZMin'])
    cen = hullpts.mean(0)
    def fan(y, shrink, up):
        pp = cen + (hullpts - cen) * shrink; tris = []
        for k in range(len(pp)):
            a2, b2 = pp[k], pp[(k + 1) % len(pp)]
            tri = [[cen[0], y, cen[1]], [a2[0], y, a2[1]], [b2[0], y, b2[1]]]
            # (x,z) 반시계는 위에서 보면 시계 방향 → 법선이 -y. 위를 보게 하려면 뒤집는다
            if up: tri = tri[::-1]
            n = [0, 1 if up else -1, 0]
            tris.append([np.r_[t, n, cap_uv] for t in tri])
        return np.array(tris)
    yh = cut['ty'] - 0.001; yt = cut['ty'] + 0.0005
    def skirt(y, shrink, depth):         # 뚜껑 가장자리에서 갑판까지 내려오는 얇은 벽 (포탑이 앞으로 옮겨져 뚜껑이 드러나도 틈이 안 보이게)
        pp = cen + (hullpts - cen) * shrink; tris = []
        for k in range(len(pp)):
            a2, b2 = pp[k], pp[(k + 1) % len(pp)]
            e = np.array([b2[0] - a2[0], 0, b2[1] - a2[1]]); n = np.cross(e, [0, 1, 0]); n = n / max(np.linalg.norm(n), 1e-9)
            if np.dot(n[[0, 2]], (a2 + b2) / 2 - cen) < 0: n = -n
            q = [[a2[0], y, a2[1]], [b2[0], y, b2[1]], [b2[0], y - depth, b2[1]], [a2[0], y - depth, a2[1]]]
            for tri in ([q[0], q[1], q[2]], [q[0], q[2], q[3]]):
                if np.dot(np.cross(np.subtract(tri[1], tri[0]), np.subtract(tri[2], tri[0])), n) < 0: tri = tri[::-1]
                tris.append([np.r_[t, n, cap_uv] for t in tri])
        return np.array(tris)
    cs = cut.get('capHull', 1.0)
    parts['hull'] = np.concatenate([parts['hull'], fan(yh, cs, True), skirt(yh, cs, cut.get('capSkirt', 0.02))], 0)
    parts['turret'] = np.concatenate([parts['turret'], fan(yt, cut.get('capTurret', 0.97), False)], 0)
    print(' cap uv', cap_uv.round(3))
for k, v in parts.items():
    a, b = M.bbox(v); print(' part', k, 'tris', len(v), 'min', a.round(3), 'max', b.round(3))

# 4) 판정 상자에 맞추기 (fit 이 있으면)
fit = spec.get('fit')
meta = {'name': name, 'parts': {}}
if fit and cut:
    h, tu, gl = fit['hull'], fit['turret'], fit['gunLength']
    top = h['y'] + h['h'] / 2
    # 차체: 폭·길이·윗면 높이(자른 높이 ty → top)
    a, b = hull_box
    hz = adj.get('hullZ', [a[2], b[2]])                        # 차체 길이에 맞출 구간 (대전차포: 뒤로 뻗은 다리는 빼고 맞춘다)
    hs = [h['w'] / (b[0] - a[0]) * adj.get('hullWiden', 1), top / cut.get('hullTopY', cut['ty']), h['l'] / (hz[1] - hz[0])]
    base = cut['ty'] * hs[1]                                   # 포탑이 얹히는 높이 (차체와 같은 배율)
    parts['hull'] = M.affine(parts['hull'], hs, [0, 0, -(hz[0] + hz[1]) / 2 * hs[2]])
    # 포탑: 포탑 중심 기준 좌표 (원점 = 포탑 회전축, 높이 tu.y)
    a, b = tur_box
    core_h = cut.get('turretTop', b[1]) - cut['ty']          # 큐폴라 같은 돌출을 뺀 몸통 높이
    ts = [tu['w'] / (b[0] - a[0]) * adj.get('turretWiden', 1), (tu['y'] + tu['h'] / 2 - base) / core_h, tu['l'] / (b[2] - a[2])]
    toff = [-(a[0] + b[0]) / 2 * ts[0], base - cut['ty'] * ts[1] - tu['y'], -(a[2] + b[2]) / 2 * ts[2]]
    if 'turretZ' in adj:                                       # 포탑 앞뒤는 차체와 같은 배율로, 이 자리(방패)가 회전축에 오게
        ts[2] = hs[2]; toff[2] = -adj['turretZ'] * ts[2]
    parts['turret'] = M.affine(parts['turret'], ts, toff)
    # 포: 포 기울임 축(포탑 앞 tu.l/2 - 0.2, 높이 tu.y) 기준. 끝이 gunLength 에 오게, 굵기는 포탑 배율을 따른다
    g = parts['gun']; a, b = M.bbox(g)
    by = cut.get('boreY', (a[1] + b[1]) / 2)
    pz = tu['l'] / 2 - adj.get('pivotInset', 0.2)             # 포탑 중심 기준 축 위치
    z_start = b[2] - (b[2] - a[2])                             # = a[2] (자른 면)
    start_local = (a[2] * ts[2] + toff[2]) - pz               # 자른 면이 포탑 배율로 가는 자리 (이어지게)
    gs_z = (gl - start_local) / (b[2] - a[2])
    gs = [ts[0], ts[1], gs_z]
    if 'gunThick' in adj:                                      # 굵기를 따로 정하면 가로·세로 같은 배율 (포신이 납작해지지 않게)
        gt = adj['gunThick'] * min(ts[0], ts[1]); gs = [gt, gt, gs_z]
    parts['gun'] = M.affine(g, gs, [-(a[0] + b[0]) / 2 * gs[0], -by * gs[1], start_local - a[2] * gs_z])
    meta['fit'] = fit
# 5) 저장
# 저장 형식(v2): 꼭짓점을 16비트로 줄여 담는다 (폰에서 받는 양을 절반 이하로).
#   부위마다 차례로: 위치 Uint16×3 (min~max 를 0~65535 로) · 법선 Int8×3 (×127) · UV Uint16×2 (0~1 을 0~65535 로) · 삼각형 Uint16×3
#   각 덩어리는 4바이트 경계에 맞춘다. 읽는 쪽은 js/modelformat.js
def pad4(b): return b + b'\0' * (-len(b) % 4)
blob = b''
for k, v in parts.items():
    verts, idx = M.index(v)
    assert len(verts) < 65536, (k, len(verts))
    a, b = verts[:, :3].min(0), verts[:, :3].max(0)
    span = np.maximum(b - a, 1e-9)
    qp = np.round((verts[:, :3] - a) / span * 65535).astype('<u2')
    nn = verts[:, 3:6] / np.maximum(np.linalg.norm(verts[:, 3:6], axis=1, keepdims=True), 1e-9)
    qn = np.round(nn * 127).astype('i1')
    uv = verts[:, 6:8]; assert uv.min() > -1e-3 and uv.max() < 1 + 1e-3, (k, uv.min(), uv.max())
    qu = np.round(np.clip(uv, 0, 1) * 65535).astype('<u2')
    meta['parts'][k] = {'verts': len(verts), 'tris': len(idx), 'off': len(blob), 'min': [round(float(x), 4) for x in a], 'max': [round(float(x), 4) for x in b]}
    blob += pad4(qp.tobytes()) + pad4(qn.tobytes()) + pad4(qu.tobytes()) + pad4(idx.astype('<u2').tobytes())
    print(' out', k, 'verts', len(verts), 'tris', len(idx), 'min', a.round(2), 'max', b.round(2))
meta['v'] = 2
meta['tris'] = sum(p['tris'] for p in meta['parts'].values())
meta['bytes'] = len(blob)
open(os.path.join(outdir, name + '.bin'), 'wb').write(blob)
# 텍스처
mat = js['materials'][0]; pbr = mat['pbrMetallicRoughness']
def tex(ti): 
    d, _ = glb.image_bytes(js, binb, js['textures'][ti]['source']); return Image.open(io.BytesIO(d)).convert('RGB')
size = spec.get('texSize') or 1024
from PIL import ImageDraw
raw = tex(pbr['baseColorTexture']['index']); W, H = raw.size
# UV 가 덮는 자리 표시 → 빈 자리는 가까운 색으로 번지게 채운다 (멀리서 볼 때 검은 이음새가 생기지 않게)
mask = Image.new('L', (W, H), 0); dr = ImageDraw.Draw(mask)
uvs = soup[:, :, 6:8] * [W, H]
for t in uvs: dr.polygon([tuple(x) for x in t], fill=255, outline=255)
m = np.asarray(mask) > 0; img = np.asarray(raw).astype(np.float32)
print(' uv coverage', round(float(m.mean()), 3), 'covered mean', img[m].mean(0).round(1))
mean_col = img[m].mean(0)
for _ in range(spec.get('pad', 24)):
    acc = np.zeros_like(img); cnt = np.zeros(m.shape, np.float32)
    for dy, dx in ((0, 1), (0, -1), (1, 0), (-1, 0)):
        sm = np.roll(m, (dy, dx), (0, 1)); si = np.roll(img, (dy, dx), (0, 1))
        acc += si * sm[..., None]; cnt += sm
    new = (~m) & (cnt > 0)
    if not new.any(): break
    img[new] = acc[new] / cnt[new][:, None]; m = m | new
img[~m] = mean_col
# 밝기: 생성된 색 지도는 조명을 뺀 어두운 값이라 사진 느낌이 나게 끌어올린다
g = spec.get('gamma', 0.85); x = (img / 255.0) ** g
gain = spec.get('bright', 95) / 255.0 / max(x[np.asarray(mask) > 0].mean(), 1e-6)
x = x * gain
if 'sat' in spec:                                              # 채도 (1 = 그대로, 0 = 회색)
    lum = (x * [0.299, 0.587, 0.114]).sum(-1, keepdims=True); x = lum + (x - lum) * spec['sat']
x = np.clip(x, 0, 1)
def save(arr, suffix):
    Image.fromarray((arr * 255).astype(np.uint8)).resize((size, size), Image.LANCZOS).save(os.path.join(outdir, name + suffix), quality=spec.get('q', 86), optimize=True, progressive=True)
save(x, '.jpg')
meta['map'] = name + '.jpg'
json.dump(meta, open(os.path.join(outdir, name + '.json'), 'w'), separators=(',', ':'))
print('saved', {f: os.path.getsize(os.path.join(outdir, f)) for f in sorted(os.listdir(outdir)) if f.startswith(name)})
