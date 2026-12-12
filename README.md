# IRON BREACH

3인칭 3D 탱크 웨이브 서바이벌 (three.js, 브라우저). 기획서는 [design/plan.md](design/plan.md).

## 현재 단계: M1 사격장
탱크 조작 · 포탑 · 사격 · 장갑 각도(정면 0.7 / 측면 1.0 / 후면 1.5배) · 도탄 · 고폭탄 범위 피해 · 기관총 과열 · 표적 격파와 재생성.

## 실행
ES 모듈이라 파일을 더블클릭하면 안 열립니다. 로컬 서버로 여세요.

```bash
python -m http.server 8000      # 또는: npx serve .
# 브라우저에서 http://localhost:8000
```

GitHub Pages를 켜면(Settings → Pages → main 브랜치) 주소 하나로 PC·폰 어디서든 열립니다.

## 조작
| 입력 | 동작 |
|---|---|
| W / S | 전진 · 후진 |
| A / D | 차체 회전 |
| 마우스 | 포탑 조준 |
| 좌클릭 | 주포 발사 |
| 우클릭 누르기 | 조준경(1인칭) |
| Space | 기관총 |
| 1 / 2 | 철갑탄 · 고폭탄 |
| Shift | 포탑 고정하고 둘러보기 |
| 휠 | 카메라 거리 |

## 자동 검수
```bash
node test/sim.test.mjs
```
시뮬레이션만 따로 돌려 완료 기준을 확인합니다 (현재 38개).

## 구조
```
js/config.js     모든 능력치 숫자 (밸런스는 여기만)
js/sim/          게임 규칙 — three.js 없이 동작 (테스트 가능)
  math.js        각도·탄도 계산
  combat.js      충돌·장갑·도탄 판정
  world.js       사격장 배치·이동·포탄·피해
js/render.js     three.js 화면·연출
js/ui.js         HUD
js/input.js      키보드·마우스
js/main.js       고정 타임스텝 루프
vendor/three/    three.js r187 (three.module.js + three.core.js)
```
