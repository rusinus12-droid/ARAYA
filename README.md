# ARAYA v0.3.7

외부 서버 없이 RisuAI `@api 3.0` 환경에서 단독 실행되는 경량 장기 기억 플러그인입니다.

## 주요 기능

- **4축 요약 + 원문 하이브리드 리콜**: `E`(인물/상태) · `W`(세계/장소) · `N`(사건/단서) · `P`(목표/제약) 4축 인덱스와 과거 원문 발췌(`Flashback Raw Recall`)를 예산 내에서 결합 주입
- **RisuAI CBS / `editprocess` 정규식 파이프라인**: 캐릭터·모듈·채팅방 업로드 `editprocess` 정규식(`<move_top>`, `<move_bottom>`, `<order N>`, `<cbs>`, `<no_g>`, `<no_end_nl>` 등)과 CBS 처리 및 정규식 변경 시 기존 기억 재결합 보존
- **하이브리드 Story Time 엔진**: 누적 시계 계산, 야간 경계 롤오버(`밤 → 아침 = +1일`), 과거 회상 역행 방지, 뒤늦은 기준일 소급 적용, 리롤/롤백 시계 되감기, JSON 이사 시 `storyClockSeed` 계승
- **2-Source 유저 입력 인식 & `model`/`main` 게이팅**: `chat.message` 우선(`Chat-First`) + 미커밋 provenance(`Request-Delta`) 및 `<Current Input>` 래퍼 조합, 보조 프롬프트 차단, 프리필 앞 정확한 기억 주입
- **2계층 `process` 컨텍스트 커터**: 배치 토큰 컷(`araya_cut` CBS 변수 + `process` 훅 1차 래핑 + `beforeRequest` 2차 드롭) 및 롤백 자동 복원
- **채팅 분기·복사 기억 상속**: 분기/복사로 새 채팅방이 생기면 내용 연쇄 해시로 원본 방을 찾아 공유 구간의 턴 기억·벡터·에피소드·채팅방 설정·`storyClockSeed`를 자동 계승 (분기 이후 턴은 섞이지 않음)
- **3탭 경량 UI & 저장소**: `뷰어 / 정규식 / 설정` 3탭 UI, 청크 분할 `pluginStorage` + `getLocalPluginStorage()` Int8 벡터 분리 저장, 다국어 임베딩 API(OpenAI/Voyage/Voyage Context), JSON 파일 백업/이사/복원

## 테스트 및 확인

```bash
npm run check
npm test
```

## 라이선스

이 프로젝트는 [PolyForm Noncommercial License 1.0.0](./LICENSE) (`PolyForm-Noncommercial-1.0.0`) 하에 배포됩니다. 비상업적 용도의 사용·수정·배포가 허용되며, 상업적 이용은 별도 허가가 필요합니다. 자세한 전문은 [LICENSE](./LICENSE) 또는 <https://polyformproject.org/licenses/noncommercial/1.0.0>에서 확인할 수 있습니다.

- `Required Notice: Copyright (c) 2026 rusinus12`
