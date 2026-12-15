# 최소 GLB 읽기 (numpy 만 사용). 노드 변환을 적용해 삼각형 목록으로 펼친다.
import json, struct, io
import numpy as np

CT = {5120: np.int8, 5121: np.uint8, 5122: np.int16, 5123: np.uint16, 5125: np.uint32, 5126: np.float32}
NC = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4, 'MAT4': 16}

def load(path):
    b = open(path, 'rb').read()
    magic, ver, length = struct.unpack('<4sII', b[:12])
    assert magic == b'glTF', magic
    off = 12; js = None; binb = b''
    while off < length:
        clen, ctype = struct.unpack('<II', b[off:off + 8]); off += 8
        chunk = b[off:off + clen]; off += clen
        if ctype == 0x4E4F534A: js = json.loads(chunk)
        elif ctype == 0x004E4942: binb = chunk
    return js, binb

def accessor(js, binb, i):
    a = js['accessors'][i]; bv = js['bufferViews'][a['bufferView']]
    dt = np.dtype(CT[a['componentType']]); n = NC[a['type']]
    start = bv.get('byteOffset', 0) + a.get('byteOffset', 0)
    stride = bv.get('byteStride', 0)
    if stride and stride != dt.itemsize * n:
        raw = np.frombuffer(binb, dtype=np.uint8, count=stride * a['count'], offset=start).reshape(a['count'], stride)
        arr = raw[:, :dt.itemsize * n].copy().view(dt).reshape(a['count'], n)
    else:
        arr = np.frombuffer(binb, dtype=dt, count=a['count'] * n, offset=start).reshape(a['count'], n)
    if a.get('normalized'):
        arr = arr.astype(np.float32) / np.iinfo(dt).max
    return arr

def node_matrix(n):
    if 'matrix' in n: return np.array(n['matrix'], dtype=np.float64).reshape(4, 4).T
    m = np.eye(4)
    t = n.get('translation', [0, 0, 0]); r = n.get('rotation', [0, 0, 0, 1]); s = n.get('scale', [1, 1, 1])
    x, y, z, w = r
    R = np.array([[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
                  [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
                  [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]])
    m[:3, :3] = R * np.array(s); m[:3, 3] = t
    return m

def flatten(js, binb):
    """모든 프리미티브를 월드 좌표로 → [(pos Nx3, nor Nx3, uv Nx2, idx Mx3, material)]"""
    out = []
    def walk(ni, parent):
        n = js['nodes'][ni]; m = parent @ node_matrix(n)
        if 'mesh' in n:
            for p in js['meshes'][n['mesh']]['primitives']:
                at = p['attributes']
                pos = accessor(js, binb, at['POSITION']).astype(np.float64)
                nor = accessor(js, binb, at['NORMAL']).astype(np.float64) if 'NORMAL' in at else None
                uv = accessor(js, binb, at['TEXCOORD_0']).astype(np.float64) if 'TEXCOORD_0' in at else None
                idx = accessor(js, binb, p['indices']).astype(np.int64).reshape(-1, 3) if 'indices' in p else np.arange(len(pos)).reshape(-1, 3)
                pos = (np.c_[pos, np.ones(len(pos))] @ m.T)[:, :3]
                if nor is not None:
                    nm = np.linalg.inv(m[:3, :3]).T
                    nor = nor @ nm.T; nor /= np.maximum(np.linalg.norm(nor, axis=1, keepdims=True), 1e-12)
                out.append(dict(pos=pos, nor=nor, uv=uv, idx=idx, material=p.get('material')))
        for c in n.get('children', []): walk(c, m)
    sc = js['scenes'][js.get('scene', 0)]
    for ni in sc['nodes']: walk(ni, np.eye(4))
    return out

def image_bytes(js, binb, img_index):
    im = js['images'][img_index]; bv = js['bufferViews'][im['bufferView']]
    s = bv.get('byteOffset', 0)
    return binb[s:s + bv['byteLength']], im.get('mimeType')

if __name__ == '__main__':
    import sys
    from PIL import Image
    js, binb = load(sys.argv[1])
    print('generator', js.get('asset'), 'nodes', len(js['nodes']), 'meshes', len(js['meshes']), 'materials', len(js.get('materials', [])), 'images', len(js.get('images', [])), 'ext', js.get('extensionsUsed'))
    for i, m in enumerate(js.get('materials', [])): print(' mat', i, json.dumps(m)[:400])
    for i in range(len(js.get('images', []))):
        d, mt = image_bytes(js, binb, i); im = Image.open(io.BytesIO(d)); print(' img', i, mt, im.size, im.mode, len(d))
    prims = flatten(js, binb)
    for p in prims:
        print(' prim verts', len(p['pos']), 'tris', len(p['idx']), 'uv', p['uv'] is not None, 'nor', p['nor'] is not None, 'mat', p['material'], 'min', p['pos'].min(0).round(3), 'max', p['pos'].max(0).round(3))
