# IRON BREACH 작업 규칙 (Claude Code)

- 기획서: design/plan.md. 기획서에 없는 기능은 먼저 제안하고 승인 후 만든다.
- 숫자(능력치·속도·피해)는 js/config.js 에만 둔다. 코드에 하드코딩 금지.
- 게임 규칙은 js/sim/ 에 두고 three.js·DOM을 import 하지 않는다. 화면은 render.js/ui.js 가 sim 상태를 읽기만 한다.
- 기능을 추가하면 test/sim.test.mjs 에 완료 기준 테스트를 같이 추가하고 `node test/sim.test.mjs` 가 전부 통과해야 커밋한다.
- 빌드 도구 없음. 단일 index.html + ES 모듈. three.js는 vendor/ 상대경로.
- js·css 를 고치면 커밋 전에 `node tools/stamp.mjs` 로 index.html 의 판 번호를 다시 찍는다 (모든 모듈을 같은 판으로 받게 하는 번호. 안 찍으면 테스트가 실패한다).
- 게임 루프(js/main.js)에서 화면·소리·HUD 호출은 guard(js/guard.js)로 감싼다: 한 부분의 오류가 조작·진행을 멈추면 안 된다.
- 성능 상한: 그리기 호출 ≤ 250, 삼각형 ≤ 40만, 파티클 ≤ 300, 탱크 1대 ≤ 9천 삼각형 (window.__IB.info() 또는 주소에 `?fps` 로 확인). 숫자는 config.perf.
- 탱크 생김새: 경·중형·중전차·보스·대전차포·드론은 실사풍 3D 모델(models/ 의 json·bin·jpg, 불러오기 js/modelassets.js · 읽기 js/modelformat.js). 모델을 받기 전·못 받았을 때는 js/models.js (코드 조립). 드론은 자르지 않는 통짜 모델이고 크기·프로펠러 자리는 config.look.models.drone. 어느 쪽이든 판정 상자(config 의 hull·turret)에서 0.4m 넘게 벗어나면 테스트가 실패한다 (예외: 대전차포의 뒤로 뻗은 다리·포 뒷부분은 판정 없는 장식, 허용 길이는 config.look.models.decor).
- 배경(하늘·모래 언덕·바위·먼 폐허·부서진 벽·잔돌·그을음)은 js/scenery.js. 화면 장식일 뿐 충돌·판정은 js/sim 그대로다. 바위·폐허 건물은 models/ 의 통짜 모델(config.look.models.props). 숫자는 config.look 의 sky·scenery·skyline, 배경 삼각형 상한은 config.perf.sceneryTriangles.
- config 의 hull·turret·gunLength 숫자를 바꾸면 `node tools/models/build.mjs` 로 models/ 를 다시 만든다 (python3 + numpy + Pillow 필요, 원본은 tools/models/src/). 안 만들면 테스트가 실패한다.
- 소리는 js/audio.js 에서 합성한다(음원 파일 없음). 새 사건에 소리를 붙일 때는 js/sfxmap.js 의 cuesFor 와 audio.js 의 RECIPES 를 같이 고친다.
- 게임 방식: **기지 탈환 미션**(기획서 ⑬ — 미션 선택 → 아군 배치 → 전투·지휘·드론 → 기지 점령 → 별·보상) + 사격장. 웨이브 서바이벌은 없앴다(기획서의 웨이브 내용은 지난 기록). 규칙은 js/sim/mission.js(배치·지휘·드론 호출·점령·결과) · allies.js(아군 전차·「발견」) · ai.js(적·드론) · aim.js(예측 조준·조준 보정) · map.js(미션 전장), 숫자는 config 의 missions · allies · support · aim · command · difficulty. 미션을 늘릴 때는 config.missions.list 와 map.js 의 MISSION_LAYOUTS 를 같이 늘린다(적 ≤ maxEnemies 12, 아군 ≤ maxAllies 6).
- 화면: js/ui.js(전투 HUD·정비소) · js/missionui.js(미션 카드·배치 지도·결과) · js/main.js(흐름·저장). 저장 키는 ironbreach.save.v2 (스크랩·업그레이드·해금·별·조준 보정).
- 개발 단계: M1 사격장(완료) → M2 적 AI·승패 + 폰 터치 조작(완료) → M3 정비소·해금·보스(완료) → M4 연출·사운드·텍스처·탱크 모델(완료) → 기지 탈환 미션 1~3(완료, 폰 확인 뒤 10개로 확장 예정) → M5 모바일 다듬기·검수.
- PC 없이 폰으로 확인하는 경우가 많다: 터치 조작(js/input.js)을 깨뜨리지 말 것. GitHub Pages(main / root)로 배포된다.
- 화면 검수: `index.html?test&god#m1` (미션 번호는 #m1~#m3, 사격장은 #range) 로 열면 시작 화면 없이 추천 배치로 무적 전투가 바로 시작된다. `&menu` = 시작 화면에서 멈춤, `&deploy` = 배치 화면에서 멈춤. window.__IB.setInput({...}) 로 입력, window.__IB.command('order'|'focus'|'recon'|'strike') 로 지휘·드론, openDeploy() / beginBattle() / showResult(), 정비소는 openShop() / closeShop() (전투 전에만 열린다). `?test` 에서는 저장 기록을 읽지도 쓰지도 않는다(`&save` 를 붙이면 씀).
