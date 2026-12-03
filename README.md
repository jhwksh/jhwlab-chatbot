# JHW Lab 안내 챗봇

[JHW Lab 블로그](https://www.jhwlab.com)의 공개 글을 근거로 한국 여행·한국어 질문에 답하는 RAG 챗봇입니다. 답변마다 근거 청크와 원문 링크를 보여 주고, 답변 품질을 자동으로 판정하며, 사람 피드백도 남길 수 있습니다.

- 배포 주소: https://jhwksh.github.io/jhwlab-chatbot/
- 저장소: https://github.com/jhwksh/jhwlab-chatbot
- 기획 문서: [PRD.md](PRD.md)
- 평가 세트·루브릭·실험 결과: [EVAL.md](EVAL.md)

## 무엇을 하나요
1. 질문을 브라우저에서 임베딩합니다(EmbeddingGemma 2, 첫 질문에 약 175MB를 내려받고 이후 캐시를 씁니다).
2. 코사인 유사도(벡터 상위 10개)와 BM25(겹치지 않는 후보 최대 5개)를 합친 하이브리드 검색으로 청크를 찾습니다.
3. 검색된 청크를 `[ID | 섹션] 본문` 형식으로 프롬프트에 넣어, OpenAI 호환 API로 답변을 스트리밍합니다(중지 가능).
4. 답변 아래에 출처 칩(ID·섹션·검색 방식·점수·원문 링크)을 보여 줍니다.
5. 벡터 1위 유사도가 0.75보다 낮으면 "근거가 약합니다" 경고를 띄웁니다. 자료에 없는 질문에는 "자료에서 찾지 못했습니다"로 답하게 했습니다.
6. 답변이 끝나면 같은 서버로 자동 판정(LLM-as-a-Judge)을 받아 점수·평어를 표시하고, 사람 피드백(👍/👎, 별점)을 남기게 합니다.

## 사용법
1. 배포 주소(또는 로컬)를 엽니다.
2. 첫 화면에 **API 서버 주소(`/v1`까지)**, **키**, **모델명**을 넣고 "연결 확인"을 누릅니다.
   - 이 앱에는 답변을 만드는 서버가 들어 있지 않습니다. OpenAI 호환 서버(vLLM, Ollama 등)가 필요합니다.
   - 키는 저장하지 않고 이 브라우저 안에서만 씁니다. 주소와 모델명만 `localStorage`에 저장합니다.
   - 키가 필요 없는 서버는 아무 값(`local`)을 넣습니다.
   - vLLM(Qwen 계열)이면 "생각 단계 끄기"를 켜 두고, OpenAI 등은 끄세요.
3. 예시 질문 버튼을 누르거나 직접 질문합니다. 첫 질문에서는 임베딩 모델을 내려받는 동안 진행률이 보입니다.
4. 서버 주소가 `https://`가 아니면 배포된 페이지에서 막힙니다(혼합 콘텐츠). 로컬 Ollama(`http://localhost:11434/v1`)는 `OLLAMA_ORIGINS`에 배포 주소의 출처를 허용해야 합니다.

연결이 안 될 때: 주소 → (401이면) 키 → (404이면) `/v1` 경로와 모델명 순서로 확인하세요. Colab 서버는 끄면 터널 주소가 바뀌니 새 주소를 넣어야 합니다.

## 로컬 실행
```bash
cd app
npm ci
npm run dev
```
Windows PowerShell에서 `npm.ps1`이 막히면 `npm.cmd`를 쓰세요.

## 자료 갱신
블로그에 새 글이 올라오면 아래를 실행하고 다시 배포합니다.
```bash
cd app
npm run update-data
```
블로그 피드를 받아 청크를 만들고(`public/chunks.json`), 임베딩해서 `public/moducon-docs.json`을 다시 만듭니다. 청크는 글마다 "Quick Summary" 요약 하나와, "알아 둘 점" 절이 있으면 하나 더입니다. 현재 글 22개 → 청크 42개입니다. 청크 본문을 원문과 하나씩 대조하는 검수는 아직 하지 않았습니다.

검색만 따로 점검하려면:
```bash
node check-retrieval.mjs --hybrid "Can I use WOWPASS?" "What is the weather tomorrow?"
```

## 평가 실행
같은 질문 9개(Q1~Q9)를 서버에 보내 답·판정·근거 청크를 `app/eval-results/`에 저장합니다. 주소와 키는 환경 변수로만 받고 파일에 저장하지 않습니다.
```bash
cd app
API_BASE=https://…/v1 MODEL=모델명 node run-eval.mjs E0
API_BASE=https://…/v1 MODEL=모델명 node run-eval.mjs E1 --k5
```
옵션: `--k5`(근거 5+3개), `--vector-only`, `--short`(3문장 이내), `--split`, `--thr 0.70`(약한 근거 임계값). 질문, 루브릭, 실험 결과와 해석은 [EVAL.md](EVAL.md)에 있습니다.

## 알려진 한계
- 답변 모델(Qwen3.5 4B)이 작아서, 자료에 있는 문장을 반대로 읽는 경우가 있습니다. 예: "T-money를 편의점에서 충전할 수 있나요?"에 "No"라고 답했습니다(프롬프트 3종으로 시험했지만 고치지 못했고, EVAL.md에 기록). 더 큰 모델로 바꾸는 것이 남은 후보입니다.
- 자동 판정은 이런 오류를 일관되게 잡지 못했습니다(같은 틀린 답이 60점도, 95점도 받음). 그래서 중요한 내용은 출처 링크로 직접 확인하세요.
- 사람 피드백은 이 브라우저에만 저장되고, 서버로 모이지 않습니다. 화면의 "평가 기록 전체 JSON 복사" 버튼으로 내보냅니다.
- 영어 블로그 글이 자료라서 BM25는 비영어 질문에 거의 도움이 되지 않고, 임베딩 검색에 의존합니다. 8개 언어로 택시 질문을 시험했을 때 검색은 모두 맞는 글을 찾았지만, 러시아어 답변에서 야간 시간이 틀리게 나온 적이 있습니다.
- 정적 앱이라 서버에 키를 보관하지 않습니다. 실사용(상시 서버, 프록시)은 [PRD.md](PRD.md)의 "실사용으로 옮길 때"에 정리했습니다.

## 폴더 구성
```
PRD.md, EVAL.md, README.md
.github/workflows/deploy.yml   GitHub Pages 배포
app/
  src/                         화면(React), 임베딩, API 클라이언트
  public/chunks.json           청크(id, text, url, section)
  public/moducon-docs.json     청크 + 768차원 벡터(정적 벡터스토어)
  hybrid-search.mjs            벡터 + BM25 검색(브라우저·Node 공용)
  shared-prompts.mjs           답변·판정 프롬프트(앱·평가 실행기 공용)
  update-data.mjs, run-eval.mjs, check-retrieval.mjs, embed-*.mjs
  eval-results/                실험 결과 JSON(E0~E4)
```
