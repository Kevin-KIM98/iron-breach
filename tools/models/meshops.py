# 삼각형 메시 자르기·합치기 (numpy). 메시는 "삼각형 꼭짓점 배열" V[T,3,8] = pos3 + nor3 + uv2 로 다룬다.
import numpy as np

def to_soup(prims):
    out = []
    for p in prims:
        n = len(p['pos'])
        nor = p['nor'] if p['nor'] is not None else np.zeros((n, 3))
        uv = p['uv'] if p['uv'] is not None else np.zeros((n, 2))
        v = np.c_[p['pos'], nor, uv]
        out.append(v[p['idx']])
    return np.concatenate(out, 0)

def split(soup, axis, value):
    """평면 pos[axis] = value 로 자른다 → (아래쪽, 위쪽). 걸친 삼각형은 평면에서 정확히 잘라 나눈다."""
    if len(soup) == 0: return soup, soup
    d = soup[:, :, axis] - value
    lo_all = (d <= 0).all(1); hi_all = (d >= 0).all(1)
    lo = [soup[lo_all]]; hi = [soup[hi_all & ~lo_all]]
    for tri, dd in zip(soup[~(lo_all | hi_all)], d[~(lo_all | hi_all)]):
        pl, ph = [], []
        for i in range(3):
            a, b = tri[i], tri[(i + 1) % 3]; da, db = dd[i], dd[(i + 1) % 3]
            if da <= 0: pl.append(a)
            if da >= 0: ph.append(a)
            if (da < 0 and db > 0) or (da > 0 and db < 0):
                t = da / (da - db); m = a + (b - a) * t
                nn = np.linalg.norm(m[3:6]); 
                if nn > 1e-9: m[3:6] /= nn
                pl.append(m); ph.append(m)
        for poly, dst in ((pl, lo), (ph, hi)):
            for k in range(1, len(poly) - 1):
                dst.append(np.array([[poly[0], poly[k], poly[k + 1]]]))
    return np.concatenate(lo, 0) if lo else soup[:0], np.concatenate(hi, 0) if hi else soup[:0]

def area(soup):
    a = soup[:, 1, :3] - soup[:, 0, :3]; b = soup[:, 2, :3] - soup[:, 0, :3]
    return np.linalg.norm(np.cross(a, b), axis=1) / 2

def drop_slivers(soup, eps=1e-9):
    return soup[area(soup) > eps] if len(soup) else soup

def index(soup, pq=1e-4, nq=1e-2, uq=1e-4):
    """삼각형 배열 → (꼭짓점 Nx8, 인덱스 Mx3). 위치·법선·UV 가 같은 꼭짓점은 합친다."""
    flat = soup.reshape(-1, 8)
    key = np.c_[np.round(flat[:, :3] / pq), np.round(flat[:, 3:6] / nq), np.round(flat[:, 6:8] / uq)].astype(np.int64)
    _, first, inv = np.unique(key, axis=0, return_index=True, return_inverse=True)
    return flat[first], inv.reshape(-1, 3)

def bbox(soup):
    p = soup[:, :, :3].reshape(-1, 3)
    return p.min(0), p.max(0)

def affine(soup, scale, offset):
    """pos = pos*scale + offset. 법선은 비균등 배율에 맞게 고친다."""
    s = np.array(scale, dtype=np.float64); out = soup.copy()
    out[:, :, :3] = out[:, :, :3] * s + np.array(offset)
    n = out[:, :, 3:6] / s
    out[:, :, 3:6] = n / np.maximum(np.linalg.norm(n, axis=2, keepdims=True), 1e-12)
    if (s < 0).sum() % 2 == 1: out = out[:, ::-1, :]     # 뒤집히면 감는 방향도 뒤집기
    return out

def quad(p0, p1, p2, p3, uv):
    """네모 뚜껑 (법선은 p0→p1→p2 감는 방향). uv = 텍스처에서 한 점을 찍어 단색으로."""
    n = np.cross(np.array(p1) - p0, np.array(p2) - p0); n = n / np.linalg.norm(n)
    v = [np.r_[p, n, uv] for p in (p0, p1, p2, p3)]
    return np.array([[v[0], v[1], v[2]], [v[0], v[2], v[3]]])
