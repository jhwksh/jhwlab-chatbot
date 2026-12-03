// 브라우저와 Node 양쪽에서 쓰는 하이브리드 검색 (벡터 상위 10 + BM25 최대 5)
const STOP = new Set(["the","and","for","are","you","how","what","does","with","that","this","from","can","not","have","has","was","were","who","why","when","where","which","about","into","your","its","it's","there","their","they","them","will","would","could","should","than","then","but","any","all","one"]);

export function tokenize(s) {
  return (s.toLowerCase().match(/[\p{L}\p{N}]+/gu) || []).filter(t => t.length > 1 && !STOP.has(t));
}

export function cosine(a, b) { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; }

// 질문 토큰이 본문 토큰의 일부여도 센다 (부분 일치)
function bm25Scores(query, docs, k1 = 1.5, b = 0.75) {
  const q = [...new Set(tokenize(query))];
  const toks = docs.map(d => tokenize(d.text));
  const avg = toks.reduce((s, t) => s + t.length, 0) / docs.length || 1;
  const df = q.map(t => toks.filter(ts => ts.some(x => x.includes(t))).length);
  return toks.map(ts => {
    let score = 0;
    q.forEach((t, i) => {
      if (!df[i]) return;
      const tf = ts.filter(x => x.includes(t)).length;
      if (!tf) return;
      const idf = Math.log(1 + (docs.length - df[i] + 0.5) / (df[i] + 0.5));
      score += idf * (tf * (k1 + 1)) / (tf + k1 * (1 - b + b * ts.length / avg));
    });
    return score;
  });
}

export function hybridSearch(question, qVec, docs, { vectorK = 10, bm25Max = 5, threshold = 0.75 } = {}) {
  const vec = docs.map(chunk => ({ chunk, score: cosine(qVec, chunk.vector), method: "vector" }))
    .sort((a, b) => b.score - a.score);
  const top = vec.slice(0, vectorK);
  const taken = new Set(top.map(r => r.chunk.id));
  const bm = bm25Scores(question, docs)
    .map((score, i) => ({ chunk: docs[i], score, method: "bm25" }))
    .filter(r => r.score > 0 && !taken.has(r.chunk.id))
    .sort((a, b) => b.score - a.score)
    .slice(0, bm25Max);
  const max = bm[0]?.score || 1;
  bm.forEach(r => (r.score = r.score / max));
  return { results: [...top, ...bm], weak: (top[0]?.score ?? 0) < threshold };
}
