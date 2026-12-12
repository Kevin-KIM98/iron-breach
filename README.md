# IRON BREACH

3인칭 3D 탱크 웨이브 서바이벌 (three.js, 브라우저). 기획서는 [design/plan.md](design/plan.md).

## 바로 플레이
GitHub Pages: **https://kevin-kim98.github.io/iron-breach/** (Settings → Pages → main 브랜치 / root 로 켜야 열립니다)
PC는 키보드·마우스, 폰은 가로 화면 터치 조작.

## 현재 단계: M2 전투 (완료)
- **웨이브 서바이벌** (폐허의 교차로 200×200m, 15웨이브): 적 5종 — 정찰 경전차 · 주력 전차 · 중전차 · 대전차포 · 자폭 드론
- 적 AI: 시야 120m(대전차포 150m), 반응 시간, 조준 오차, 예측 조준, 엄폐물 피해 다니기, 끼이면 후진
- 웨이브: 적 수 4 + 1.6×n, 필드 최대 16대, 정비 시간 20초(바로 시작 가능), 보급 상자(수리·탄약)
- 피격 방향 표시, 패배·승리 화면, 스크랩(정비소는 M3)
- 폰 터치 조작: 왼쪽 조이스틱 · 오른쪽 드래그 조준 · 발사/기관총/탄 교체/조준경 버튼
- **사격장 연습** 모드 (M1) 도 그대로 있음 — 주소 끝에 `#range`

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
| (PC) W / S | 전진 · 후진 |
| A / D | 차체 회전 |
| 마우스 | 포탑 조준 |
| 좌클릭 | 주포 발사 |
| 우클릭 누르기 | 조준경(1인칭) |
| Space | 기관총 |
| 1 / 2 | 철갑탄 · 고폭탄 |
| Shift | 포탑 고정하고 둘러보기 |
| 휠 | 카메라 거리 |
| Enter | 정비 시간에 다음 웨이브 바로 시작 |

폰: 왼쪽 아래 끌기 = 이동, 오른쪽 화면 끌기 = 조준, 버튼 = 발사·기관총·탄 교체·조준경, II = 일시정지.

## 자동 검수
```bash
node test/sim.test.mjs
```
시뮬레이션만 따로 돌려 완료 기준을 확인합니다 (현재 65개).

## 구조
```
js/config.js     모든 능력치 숫자 (밸런스는 여기만)
js/sim/          게임 규칙 — three.js 없이 동작 (테스트 가능)
  math.js        각도·탄도 계산
  combat.js      충돌·장갑·도탄 판정
  core.js        탱크 이동·조준·발사·피해 (플레이어·적 공용)
  ai.js          적 5종 행동 · 드론
  waves.js       웨이브 진행 · 보급 상자
  map.js         사격장 / 폐허의 교차로 배치
  world.js       월드 생성 · 한 스텝 진행
js/render.js     three.js 화면·연출
js/ui.js         HUD
js/input.js      키보드·마우스
js/main.js       고정 타임스텝 루프
vendor/three/    three.js r187 (three.module.js + three.core.js)
```
