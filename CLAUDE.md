# IRON BREACH 작업 규칙 (Claude Code)

- 기획서: design/plan.md. 기획서에 없는 기능은 먼저 제안하고 승인 후 만든다.
- 숫자(능력치·속도·피해)는 js/config.js 에만 둔다. 코드에 하드코딩 금지.
- 게임 규칙은 js/sim/ 에 두고 three.js·DOM을 import 하지 않는다. 화면은 render.js/ui.js 가 sim 상태를 읽기만 한다.
- 기능을 추가하면 test/sim.test.mjs 에 완료 기준 테스트를 같이 추가하고 `node test/sim.test.mjs` 가 전부 통과해야 커밋한다.
- 빌드 도구 없음. 단일 index.html + ES 모듈. three.js는 vendor/ 상대경로.
- 성능 상한: 그리기 호출 ≤ 250, 삼각형 ≤ 40만, 파티클 ≤ 300 (window.__IB.info() 로 확인).
- 개발 단계: M1 사격장(완료) → M2 적 AI·웨이브·승패 + 폰 터치 조작(완료) → M3 정비소·해금·보스(완료) → M4 연출·사운드·Blender 모델 → M5 모바일 다듬기·검수.
- PC 없이 폰으로 확인하는 경우가 많다: 터치 조작(js/input.js)을 깨뜨리지 말 것. GitHub Pages(main / root)로 배포된다.
- 화면 검수: `index.html?test&god#waves` 로 열면 시작 화면 없이 무적으로 바로 시작, window.__IB.setInput({...}) 로 입력을 넣을 수 있다. `?test` 에서는 저장된 해금 기록을 읽지 않는다(`&save` 를 붙이면 읽음). 정비소는 window.__IB.openShop() / closeShop().
