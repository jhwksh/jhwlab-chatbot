import { useEffect, useRef, useState } from "react";
import { hybridSearch } from "../hybrid-search.mjs";
import { ensureCitations } from "../cite-fix.mjs";
import { embedQuestion } from "./embed";
import { ApiError, checkConnection, judge, judgeInput, streamChat, type Conn, type Verdict } from "./llm";
import { buildPrompt, evidenceText, type Chunk, type Hit } from "./prompt";

type Turn = {
  id: number; question: string; stage: string; answer: string; hits: Hit[]; weak: boolean;
  verdict?: Verdict; judgeError?: string; error?: string; stopped?: boolean; done: boolean;
  thumb?: "up" | "down"; stars?: number; // 사람 피드백
};
type Status = { connected: boolean; modelFound: boolean; message: string; models: string[] } | null;

const load = (k: string, d: string) => { try { return localStorage.getItem(k) ?? d; } catch { return d; } };
const save = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* 저장 불가여도 동작 */ } };
const SAMPLES = ["Can I eat Korean BBQ alone in Seoul?", "Can I use WOWPASS?", "What is the weather tomorrow?"];

export default function App() {
  const [baseUrl, setBaseUrl] = useState(load("baseUrl", ""));
  const [model, setModel] = useState(load("model", "cyankiwi/Qwen3.5-4B-AWQ-4bit"));
  const [apiKey, setApiKey] = useState(""); // 키는 저장하지 않습니다
  const [status, setStatus] = useState<Status>(null);
  const [docs, setDocs] = useState<Chunk[]>([]);
  const [docsErr, setDocsErr] = useState("");
  const [turns, setTurns] = useState<Turn[]>([]);
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const [dl, setDl] = useState("");
  const abort = useRef<AbortController | null>(null);
  const [noThink, setNoThink] = useState(load("noThink", "1") === "1");
  const conn: Conn = { baseUrl, apiKey, model, noThink };

  useEffect(() => {
    fetch(`${import.meta.env.BASE_URL}moducon-docs.json`)
      .then(r => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); })
      .then(setDocs)
      .catch(e => setDocsErr(`자료(moducon-docs.json)를 불러오지 못했습니다: ${e.message}`));
  }, []);

  const connect = async () => {
    save("baseUrl", baseUrl); save("model", model);
    setStatus({ connected: false, modelFound: false, message: "확인 중…", models: [] });
    setStatus(await checkConnection(conn));
  };

  const patch = (id: number, p: Partial<Turn>) => setTurns(ts => ts.map(t => (t.id === id ? { ...t, ...p } : t)));

  const ask = async (question: string) => {
    if (!question.trim() || busy || !docs.length) return;
    const id = Date.now();
    setTurns(ts => [...ts, { id, question, stage: "임베딩", answer: "", hits: [], weak: false, done: false }]);
    setQ(""); setBusy(true);
    const ctl = new AbortController(); abort.current = ctl;
    let answer = "", hits: Hit[] = [];
    try {
      const qv = await embedQuestion(question, p => {
        const pct = p.total ? Math.round((p.loaded / p.total) * 100) : 0;
        setDl(p.cached ? `${p.label}: 캐시에서 불러옴` : `${p.label}: 다운로드 ${pct}%`);
      });
      setDl("");
      (window as any).questionVector = qv;
      console.log("questionVector", qv);
      console.log(JSON.stringify(qv));
      patch(id, { stage: "검색" });
      const r = hybridSearch(question, qv, docs);
      hits = r.results as Hit[];
      patch(id, { hits, weak: r.weak, stage: "생성" });
      await streamChat(conn, buildPrompt(question, hits, r.weak), ctl.signal,
        t => { answer = t; patch(id, { answer: t, stage: "생성" }); },
        () => patch(id, { stage: "생각 중 (모델이 먼저 생각합니다)" }));
    } catch (e: any) {
      if (e.name === "AbortError") patch(id, { stopped: true, done: true, stage: "중지됨" });
      else patch(id, { error: e instanceof ApiError ? e.message : `오류: ${e.message}`, done: true, stage: "오류" });
      setBusy(false); setDl(""); return;
    }
    { const c = ensureCitations(answer, hits, question); if (c.auto) { answer = c.answer; patch(id, { answer }); } } // 모델이 [ID]를 빼먹으면 코드가 보충
    patch(id, { stage: "판정" });
    try {
      const verdict = await judge(conn, judgeInput(question, evidenceText(hits), answer));
      patch(id, { verdict, done: true, stage: "완료" });
    } catch (e: any) {
      patch(id, { judgeError: e.message, done: true, stage: "완료" });
    }
    setBusy(false);
  };

  const copy = (s: string) => navigator.clipboard?.writeText(s);

  // 사람 피드백: 이 브라우저(localStorage)에 기록하고, 아래 버튼으로 JSON을 복사해 README 평가에 씁니다.
  const record = (t: Turn) => ({
    id: t.id, time: new Date(t.id).toISOString(), question: t.question, answer: t.answer,
    chunkIds: t.hits.map(h => h.chunk.id), weak: t.weak, judge: t.verdict ?? null, judgeError: t.judgeError ?? null,
    human: { thumb: t.thumb ?? null, stars: t.stars ?? null },
  });
  const setFeedback = (t: Turn, p: Partial<Turn>) => {
    patch(t.id, p);
    try {
      const all: any[] = JSON.parse(localStorage.getItem("feedback-log") || "[]");
      const rec = record({ ...t, ...p });
      const i = all.findIndex(r => r.id === t.id);
      if (i >= 0) all[i] = rec; else all.push(rec);
      localStorage.setItem("feedback-log", JSON.stringify(all));
    } catch { /* 저장 불가여도 화면에는 반영 */ }
  };
  const exportAll = () => copy(JSON.stringify(turns.filter(t => t.done).map(record), null, 2));

  return (
    <main>
      <h1>JHW Lab 안내 챗봇</h1>
      <p className="lead">
        한국 여행·한국어 질문에 <a href="https://www.jhwlab.com" target="_blank" rel="noreferrer">jhwlab 블로그</a>의 공개 글로
        답하고 출처를 보여 줍니다. 자료에 없는 질문(날씨 등)에는 없다고 답합니다. 첫 질문에서 검색용 임베딩 모델(약 170MB)을 내려받습니다.
      </p>

      <section className="card">
        <h2>API 서버 연결</h2>
        <label>주소 (/v1까지)<input value={baseUrl} onChange={e => setBaseUrl(e.target.value)} placeholder="https://…/v1" /></label>
        <label>키 (Colab은 아무 값)<input type="password" value={apiKey} onChange={e => setApiKey(e.target.value)} placeholder="local" /></label>
        <label>모델명<input value={model} onChange={e => setModel(e.target.value)} /></label>
        <label className="check">
          <input type="checkbox" checked={noThink} onChange={e => { setNoThink(e.target.checked); save("noThink", e.target.checked ? "1" : "0"); }} />
          {" "}모델의 생각 단계 끄기 (vLLM·Qwen용. OpenAI 등에서는 끄세요)
        </label>
        <button onClick={connect}>연결 확인</button>
        {status && (
          <p className={status.connected && status.modelFound ? "ok" : "warn"}>
            {status.message}{status.models.length > 0 && !status.modelFound ? ` (목록: ${status.models.join(", ")})` : ""}
          </p>
        )}
        {docsErr ? <p className="warn">{docsErr}</p> : <p className="muted">자료 청크 {docs.length}개 로드됨</p>}
      </section>

      <div className="samples">
        {SAMPLES.map(s => <button key={s} className="chip" onClick={() => ask(s)} disabled={busy}>{s}</button>)}
      </div>
      <form className="ask" onSubmit={e => { e.preventDefault(); ask(q); }}>
        <input value={q} onChange={e => setQ(e.target.value)} placeholder="질문을 입력하세요" />
        <button disabled={busy || !docs.length}>보내기</button>
        {busy && <button type="button" onClick={() => abort.current?.abort()}>중지</button>}
      </form>
      {dl && <p className="muted">{dl}</p>}
      {turns.some(t => t.done) && <p><button className="chip" onClick={exportAll}>평가 기록 전체 JSON 복사 (질문·답·판정·사람 피드백)</button></p>}

      {turns.map(t => (
        <section key={t.id} className="card turn">
          <p className="q">Q. {t.question}</p>
          <p className="stage">단계: {t.stage}</p>
          {t.weak && t.hits.length > 0 && <p className="warn">근거가 약합니다. 검색된 자료와 답을 원문으로 확인하세요.</p>}
          {t.answer && <p className="a">{t.answer}{t.stopped && " (중지됨)"}</p>}
          {t.error && (
            <div className="banner">{t.error} <button onClick={() => ask(t.question)} disabled={busy}>재시도</button></div>
          )}
          {t.hits.length > 0 && (
            <div className="sources">
              {t.hits.map(h => (
                <details key={h.chunk.id} className="src">
                  <summary>{h.chunk.id} · {h.chunk.section.slice(0, 28)} · {h.method} {h.score.toFixed(2)}</summary>
                  <p className="muted">{h.chunk.text.slice(0, 220)}…</p>
                  <a href={h.chunk.url} target="_blank" rel="noreferrer">원문 보기</a>
                </details>
              ))}
            </div>
          )}
          {t.verdict && (
            <p className="evidence">
              <b>출처 근거(자동 판정)</b>{" "}
              근거에서 나옴 {t.verdict.grounded ? "✅" : "❌"} · 지어낸 사실 없음 {t.verdict.noHalluc ? "✅" : "❌"} · [ID] 인용 {t.verdict.cited ? "✅" : "❌"} · 자료 없음으로 거절 {t.verdict.refusal ? "예" : "아니오"}
              <br /><span className="muted">문장이 자연스러운 것과 출처가 있는 답은 다릅니다. 위 항목이 출처 쪽이고, 읽기 좋은지는 아래 사람 피드백으로 남깁니다.</span>
            </p>
          )}
          {t.done && !t.error && t.answer && (
            <div className="feedback">
              <b>사람 피드백</b>{" "}
              <button className={t.thumb === "up" ? "on" : "off"} onClick={() => setFeedback(t, { thumb: "up" })}>👍 도움됨</button>{" "}
              <button className={t.thumb === "down" ? "on" : "off"} onClick={() => setFeedback(t, { thumb: "down" })}>👎 아쉬움</button>{" "}
              {[1, 2, 3, 4, 5].map(n => (
                <button key={n} className={(t.stars ?? 0) >= n ? "star on" : "star off"} aria-label={`${n}점`} onClick={() => setFeedback(t, { stars: n })}>★</button>
              ))}
              {t.verdict && t.stars && (
                <span className="muted"> · 자동 {t.verdict.score}점 / 사람 {t.stars * 20}점{Math.abs(t.verdict.score - t.stars * 20) >= 30 ? " (차이 큼)" : ""}</span>
              )}
            </div>
          )}
          {t.verdict && (
            <details className="badge">
              <summary>판정 {t.verdict.score}점 · {t.verdict.comment}</summary>
              <pre>{JSON.stringify(t.verdict, null, 2)}</pre>
              <button onClick={() => copy(JSON.stringify(t.verdict, null, 2))}>판정 JSON 복사</button>{" "}
              <button onClick={() => copy(JSON.stringify({ question: t.question, chunks: t.hits.map(h => ({ id: h.chunk.id, text: h.chunk.text })), answer: t.answer }, null, 2))}>입력 JSON 복사</button>
            </details>
          )}
          {t.judgeError && <p className="warn">judgeError: {t.judgeError}</p>}
        </section>
      ))}
    </main>
  );
}
