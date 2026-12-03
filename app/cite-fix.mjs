// 모델이 [ID]를 빼먹었을 때 코드가 보충합니다. 거절 답에는 붙이지 않고, 보충했다는 사실을 문구로 남깁니다.
const REFUSAL = /자료에서 찾지 못했습니다|could not find this in the material/i;
const wordsOf = s => new Set(s.toLowerCase().match(/[a-z0-9가-힣]{4,}/g) || []);

export function ensureCitations(answer, hits) {
  if (/\[JL-\d+\]/.test(answer) || REFUSAL.test(answer) || !hits.length) return { answer, auto: false };
  const aw = wordsOf(answer);
  const ranked = hits
    .map(h => { const cw = wordsOf(h.chunk.text); let n = 0; aw.forEach(w => { if (cw.has(w)) n++; }); return { id: h.chunk.id, n }; })
    .filter(x => x.n >= 3)
    .sort((a, b) => b.n - a.n)
    .slice(0, 2);
  if (!ranked.length) return { answer, auto: false };
  return { answer: `${answer}\n\nSources (auto-added): ${ranked.map(x => `[${x.id}]`).join(" ")}`, auto: true };
}
