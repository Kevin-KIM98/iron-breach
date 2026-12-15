# 3D 모델 만들기

게임이 쓰는 실사풍 모델(`models/` — 탱크 4종·대전차포 + 통짜 모델 드론·바위·폐허 건물)을 원본에서 다시 만드는 도구입니다.

```
node tools/models/build.mjs            # 전부 (config.look.models 의 names + props)
node tools/models/build.mjs heavy      # 한 종만
```

필요: `python3`, `numpy`, `Pillow`.

- `src/이름.glb` — Higgsfield(그림 → 3D)로 만든 원본 모델. `src/이름.jpg` 는 그때 쓴 기준 그림.
- `specs/이름.json` — 원본을 어디서 자를지(`cut`: 포탑 높이 `ty`, 포탑 범위 `x0·x1·z0`, 포신 시작 `gz` 등). 길이를 1로 맞춘 좌표.
  - `adjust`(대전차포처럼 모양이 다를 때): `gunLevel` 들린 포신을 수평으로, `hullZ` 차체 길이에 맞출 구간(뒤로 뻗은 다리 제외), `hullWiden`·`turretWiden` 너비 배율, `turretZ` 회전축에 올 자리, `gunThick` 포신 굵기 배율.
  - 통짜 모델(드론·바위·폐허)은 자르지 않고 통째로 쓴다 (길이 1 · 바닥 y=0 으로 맞춰 저장, 게임에서 크기를 곱한다). 드론의 프로펠러 자리는 `config.look.models.drone.rotor` — 모델을 새로 만들면 테스트가 어긋남을 알려 준다. `texSize` 그림 크기, `tex`: `{ bright 평균 밝기, gamma, sat 채도 }`.
- `convert.py` — 차체·포탑·포신으로 자르고, `js/config.js` 의 판정 상자에 맞게 늘이고 줄인 뒤 `models/이름.json·bin·jpg` 로 저장.
- `slices.py <glb> <높이>` — 자를 위치를 정할 때 단면 크기를 찍어 보는 도구.

판정 상자 숫자(`hull`·`turret`·`gunLength`)를 바꾸면 반드시 다시 돌립니다. 안 돌리면 `node test/sim.test.mjs` 가 실패로 알려 줍니다.
