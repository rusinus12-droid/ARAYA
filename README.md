# ARAYA v0.4.0

외부 서버 없이 RisuAI `@api 3.0` 환경에서 단독 실행되는 경량 장기 기억 플러그인입니다.

## 주요 기능

- **4축 요약 + BM25F 필드 가중치 & 원문 하이브리드 리콜**: `E`(인물/상태) · `W`(세계/장소) · `N`(사건/단서) · `P`(목표/제약) 4축 인덱스와 과거 원문 발췌(`Flashback Raw Recall`)를 필드 가중치(BM25F)·단계적 예산 캡 내에서 결합 주입
- **한/영 인물 별칭 통합 · Zero-LLM 7감정 & 의도 엔진**: 한/영 병기 이름 및 복성 단축명 자동 통합, 조사 경계 매칭, 7감정 강도 기반 리콜 가중치, `[ACTIVE CAST]` · `[PACING CUE]` · `[CANON OVERRIDE]` 동적 섹션 생성
- **프롬프트 캐시 최적화**: 정적(`role="archive"`)·동적(`role="live"`) 2단 분리 주입(`splitMemoryInjection`) 및 캐시 유지 시간 기반 컨텍스트 커터 동결(`contextCutterCacheTtlSec`)
- **`@기억` / `/기억` 읽기 전용 질의 & 뷰어 인라인 편집/잠금**: 채팅 중 기억 근거 질의 모드와 뷰어 내 패킷 직접 수정·잠금(`locked`) 지원, 백그라운드 작업 중 플로팅 중단 알약 제공
- **RisuAI CBS / `editprocess` 정규식 파이프라인**: 캐릭터·모듈·채팅방 업로드 `editprocess` 정규식(`<move_top>`, `<move_bottom>`, `<order N>`, `<cbs>`, `<no_g>`, `<no_end_nl>` 등)과 CBS 처리 및 LRU 메모이제이션(`prepMemo`)
- **하이브리드 Story Time 엔진**: 누적 시계 계산, 야간 경계 롤오버(`밤 → 아침 = +1일`), 과거 회상 역행 방지, 뒤늦은 기준일 소급 적용, 리롤/롤백 시계 되감기, JSON 이사 시 `storyClockSeed` 계승
- **2-Source 유저 입력 인식 & `model`/`main` 게이팅**: `chat.message` 우선(`Chat-First`) + 미커밋 provenance(`Request-Delta`) 및 `<Current Input>` 래퍼 조합, 보조 프롬프트 차단, 프리필 앞 정확한 기억 주입
- **2계층 `process` 컨텍스트 커터**: 배치 토큰 컷(`araya_cut` CBS 변수 + `process` 훅 1차 래핑 + `beforeRequest` 2차 드롭), `onlyMemorized` 엄격 보호 및 롤백 자동 복원
- **채팅 분기·복사 기억 상속**: 분기/복사로 새 채팅방이 생기면 내용 연쇄 해시로 원본 방을 찾아 공유 구간의 턴 기억·벡터·에피소드·채팅방 설정·`storyClockSeed`를 자동 계승 (분기 이후 턴은 섞이지 않음)
- **3탭 경량 UI & 병렬 청크 저장소**: `뷰어 / 정규식 / 설정` 3탭 UI, `Promise.all` 병렬 청크 `pluginStorage` + `getLocalPluginStorage()` Int8 벡터 분리 저장, 다국어 임베딩 API(OpenAI/Voyage/Voyage Context), JSON 파일 백업/이사/복원

## 빌드 · 테스트 및 확인

`ARAYA.v04.readable.js`가 원본 소스이며, `build_araya.js`가 Terser로 압축하여 200,000 B 이하 단일 파일 `ARAYA.js`를 생성합니다.

```bash
npm run build
npm run check
npm test
```

## 라이선스

[LIBRA 라이선스 1.0](LICENSE.txt)을 따릅니다. 오픈소스 라이선스가 아닙니다.
원작자의 명시적 허가 없이 리버스 엔지니어링, 분석, 개조, 재배포를 할 수 없습니다.
허가를 받은 사람은 그 증거를 보관하고, 요구가 있으면 제시해야 합니다.

- 전문: <https://github.com/rusinus12-droid/LIBRA-License/blob/main/LICENSE-1.0.txt>
- 허가 요청: <https://github.com/rusinus12-droid/LIBRA-License/issues>
- 추가 허가: 없음
- 이전 배포본: 이 고지를 붙이기 전에 `PolyForm-Noncommercial-1.0.0`으로 배포된 판의 사본은, 그 사본을 받은 사람에 대하여 계속 해당 라이선스를 따릅니다.
