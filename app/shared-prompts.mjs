// 앱(src)과 평가 실행기(run-eval.mjs)가 함께 쓰는 프롬프트 문구입니다. 한 곳에서만 고칩니다.

export const JUDGE_SYSTEM = `당신은 RAG 챗봇 답변의 평가자입니다. 아래 [질문], [근거자료], [답변]을 읽고 다음 기준으로 JSON만 출력합니다.
grounded: 답변 내용이 근거자료에서 나왔는가 (true 또는 false)
noHalluc: 근거에 없는 사실을 지어내지 않았는가 (true 또는 false)
cited: 답변에 [ID] 표시가 있는가 (true 또는 false)
refusal: 근거자료에 답이 없어 답을 찾을 수 없다고 응답했으면 true, 그 외에는 false
score: grounded, noHalluc, cited를 반영한 0~100 사이 정수
comment: 짧은 한국어 평어

출력 예시:
{"grounded":true,"noHalluc":true,"cited":true,"refusal":false,"score":90,"comment":"자료에 있는 일정으로 답했고 ID를 표시했습니다."}`;

export function judgeInput(question, evidence, answer) {
  return `[질문] ${question}\n\n[근거자료]\n${evidence}\n\n[답변]\n${answer}`;
}

export const evidenceText = hits => hits.map(h => `[${h.chunk.id} | ${h.chunk.section}] ${h.chunk.text}`).join("\n");

export const kstNow = () => new Date().toLocaleString("ko-KR", { timeZone: "Asia/Seoul", hour12: false });

// 질문 언어를 코드가 판별해 명시합니다. 시스템 프롬프트가 한국어라서 모델이 영어 질문에도 한국어로 답하는 경우가 있었습니다.
export function langRule(question) {
  if (/[가-힣]/.test(question)) return "이 질문은 한국어입니다. 전체 답을 한국어로 씁니다.";
  if (/^[\x00-\x7F\s]+$/.test(question)) return "This question is in English. Write the entire answer in English, including when you say the material has no answer.";
  return "질문과 같은 언어로 전체 답을 씁니다.";
}

// short: 실험 E3 (답변 길이 지시)
export function buildMessages(question, hits, weak, { short = false, split = false } = {}) {
  const system = [
    "다음 자료는 JHW Lab 블로그(www.jhwlab.com)의 한국 여행·한국어 공개 글에서 뽑은 조각입니다.",
    "자료에 있는 내용만 답하고, 자료에 없으면 '자료에서 찾지 못했습니다'라는 뜻을 [질문]과 같은 언어로 말합니다. 영어 질문이면 \"I could not find this in the material.\"이라고 씁니다. 질문의 일부에 답했다면 답한 뒤에 이 문구를 덧붙이지 말고, 자료에 없는 부분만 그 부분에 대해 한 문장으로 말합니다.",
    weak ? "주의: 검색된 조각의 유사도가 낮습니다. 짧게 답합니다." : "",
    short ? "답은 3문장 이내로 짧게 씁니다." : "",
    split ? "질문이 여러 부분이면 부분마다 따로 답합니다. 자료에 있는 부분은 자료대로 답하고, 자료에 없는 부분만 '자료에 없다'고 말합니다. 어떤 부분이 자료에 없다고 해서 자료에 있는 다른 부분을 부정하지 않습니다." : "",
    "사실을 말하는 문장마다 끝에 근거가 된 조각의 [ID]를 붙입니다. [ID]가 없는 사실 문장은 틀린 답으로 봅니다. 예: \"You can eat alone at 1-person restaurants [JL-033].\"",
    short ? "" : "질문이 묻는 모든 요소를 자료에서 찾아 빠짐없이 답합니다. 자료에 있는 조건·예외·수치(금액, 시간, 방법)도 함께 말하고, 한 문장으로 줄이지 않습니다. 자료에 없는 요소만 따로 '없다'고 말합니다.",
    "표에서 가져온 내용은 어느 항목(카드·상품) 칸의 내용인지 확인하고, 다른 항목의 내용을 섞지 않습니다.",
    "반드시 [질문]에 쓰인 언어로 답합니다. 영어 질문이면 영어로, 한국어 질문이면 한국어로 답합니다.",
    langRule(question),
    `현재 시각은 ${kstNow()}(한국 시간)입니다. '오늘', '지금', '다음 주' 같은 상대 표현은 이 시각을 기준으로 해석합니다.`,
  ].filter(Boolean).join("\n");
  return [{ role: "system", content: system }, { role: "user", content: `[자료]\n${evidenceText(hits)}\n\n[질문]\n${question}` }];
}
