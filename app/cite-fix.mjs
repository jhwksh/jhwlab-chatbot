// 모델이 [ID]를 빼먹었을 때 코드가 보충합니다. 순수한 거절 답에는 붙이지 않고, 보충했다는 사실을 문구로 남깁니다.
// 청크 고르기: 질문 단어와 겹치는 정도를 가장 크게 보고(질문과 가까운 청크 우선), 답 단어 겹침을 보조로 씁니다.
// 겹치는 단어가 없으면(한국어는 조사가 붙어 단어가 잘 안 겹침) 검색 1위 청크를 보충합니다.
const REFUSAL = /자료에서 .*찾지 못했|could not find this in the material/i;
const REFUSAL_OPEN = /^(the (provided )?(material|text|document)s? (does|do) not|there is no|자료에)/i;
const wordsOf = s => new Set(s.toLowerCase().match(/[a-z0-9가-힣]{3,}/g) || []);
const overlap = (a, b) => { let n = 0; a.forEach(w => { if (b.has(w)) n++; }); return n; };

export const isPureRefusal = answer => REFUSAL.test(answer) || (REFUSAL_OPEN.test(answer.trim()) && !/\d/.test(answer));

export function ensureCitations(answer, hits, question = "") {
  if (/\[JL-\d+\]/.test(answer) || isPureRefusal(answer) || !hits.length) return { answer, auto: false };
  const qw = wordsOf(question), aw = wordsOf(answer);
  let ranked = hits
    .map(h => { const cw = wordsOf(h.chunk.text); return { id: h.chunk.id, n: overlap(qw, cw) * 3 + overlap(aw, cw), a: overlap(aw, cw) }; })
    .filter(x => x.a >= 3)
    .sort((x, y) => y.n - x.n)
    .slice(0, 2);
  if (!ranked.length) ranked = [{ id: hits[0].chunk.id }];
  return { answer: `${answer}\n\nSources (auto-added): ${ranked.map(x => `[${x.id}]`).join(" ")}`, auto: true };
}
