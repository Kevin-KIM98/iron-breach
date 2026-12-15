import sys, os, json
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import glb, meshops as M
js, binb = glb.load(sys.argv[1]); soup = M.to_soup(glb.flatten(js, binb))
lo, hi = M.bbox(soup); L = hi[2] - lo[2]
soup = M.affine(soup, [1 / L] * 3, [-(lo[0] + hi[0]) / 2 / L, -lo[1] / L, -(lo[2] + hi[2]) / 2 / L])
c = soup[:, :, :3].mean(1); a = M.area(soup)
print('bbox', *[x.round(3) for x in M.bbox(soup)])
print('y-slices: y  xmin xmax zmin zmax area')
ys = np.linspace(0, c[:, 1].max() + 1e-6, 25)
for y0, y1 in zip(ys[:-1], ys[1:]):
    m = (c[:, 1] >= y0) & (c[:, 1] < y1)
    if m.sum(): print(f'{y0:.3f}-{y1:.3f} n={m.sum():4d} x[{c[m,0].min():+.3f},{c[m,0].max():+.3f}] z[{c[m,2].min():+.3f},{c[m,2].max():+.3f}] area={a[m].sum():.4f}')
print('z-slices for y>%s: z  xmin xmax ymin ymax' % sys.argv[2])
ty = float(sys.argv[2]); up = c[:, 1] > ty
zs = np.linspace(-0.5, 0.5, 26)
for z0, z1 in zip(zs[:-1], zs[1:]):
    m = up & (c[:, 2] >= z0) & (c[:, 2] < z1)
    if m.sum(): print(f'{z0:+.2f} n={m.sum():4d} x[{c[m,0].min():+.3f},{c[m,0].max():+.3f}] y[{c[m,1].min():.3f},{c[m,1].max():.3f}]')
