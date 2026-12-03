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
const SAMPLES: [string, string][] = [["🍖 Korean BBQ alone?", "Can I eat Korean BBQ alone in Seoul?"], ["💳 Can I use WOWPASS?", "Can I use WOWPASS?"], ["🚕 Airport → Myeongdong taxi", "How much is a taxi from Incheon Airport to Myeongdong?"]];
// 서버 주소를 모르는 사용자도 바로 질문할 수 있게 기본값을 채워 둡니다(설정에서 바꿀 수 있음). 개인 Colab 서버라 켜져 있는 동안만 동작합니다.
const DEFAULT_BASE = "https://gaming-finlike-directive.ngrok-free.dev/v1";
const DEFAULT_MODEL = "cyankiwi/Qwen3.5-4B-AWQ-4bit";

const STAGE_TEXT: Record<string, string> = {
  임베딩: "Understanding your question…", 검색: "Searching the guides…", 생성: "Writing the answer…", "생각 중 (모델이 먼저 생각합니다)": "Thinking…",
};
const titleOf = (c: Chunk) => c.text.split(/\.\s/)[0].slice(0, 70);

export default function App() {
  const [baseUrl, setBaseUrl] = useState(load("baseUrl", DEFAULT_BASE));
  const [model, setModel] = useState(load("model", DEFAULT_MODEL));
  const [apiKey, setApiKey] = useState("local"); // 키는 저장하지 않습니다
  const [status, setStatus] = useState<Status>(null);
  const [docs, setDocs] = useState<Chunk[]>([]);
  const [docsErr, setDocsErr] = useState("");
  const [turns, setTurns] = useState<Turn[]>([]);
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const [dl, setDl] = useState("");
  const [openSettings, setOpenSettings] = useState(false);
  const dev = new URLSearchParams(location.search).has("dev"); // 설정은 주소 끝에 ?dev=1을 붙였을 때만 보입니다
  const abort = useRef<AbortController | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);
  const [noThink, setNoThink] = useState(load("noThink", "1") === "1");
  const conn: Conn = { baseUrl, apiKey, model, noThink };

  useEffect(() => {
    fetch(`${import.meta.env.BASE_URL}moducon-docs.json`)
      .then(r => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); })
      .then(setDocs)
      .catch(e => setDocsErr(`Could not load the guide data (moducon-docs.json): ${e.message}`));
  }, []);
  useEffect(() => { endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" }); }, [turns, dl]);

  const connect = async () => {
    save("baseUrl", baseUrl); save("model", model);
    setStatus({ connected: false, modelFound: false, message: "Checking…", models: [] });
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
        setDl(p.cached ? "" : `First visit only: downloading the search model (${pct}%)`);
      });
      setDl("");
      (window as any).questionVector = qv;
      patch(id, { stage: "검색" });
      const r = hybridSearch(question, qv, docs);
      hits = r.results as Hit[];
      patch(id, { hits, weak: r.weak, stage: "생성" });
      await streamChat(conn, buildPrompt(question, hits, r.weak), ctl.signal,
        t => { answer = t; patch(id, { answer: t, stage: "생성" }); },
        () => patch(id, { stage: "생각 중 (모델이 먼저 생각합니다)" }));
    } catch (e: any) {
      if (e.name === "AbortError") patch(id, { stopped: true, done: true, stage: "중지됨" });
      else patch(id, { error: e instanceof ApiError ? e.message : `Error: ${e.message}`, done: true, stage: "오류" });
      setBusy(false); setDl(""); return;
    }
    { const c = ensureCitations(answer, hits, question); if (c.auto) { answer = c.answer; patch(id, { answer }); } } // 모델이 [ID]를 빼먹으면 코드가 보충
    patch(id, { stage: "판정", done: true });
    setBusy(false); // 답이 나온 시점에 입력을 풀고, 자동 판정은 뒤에서 이어서 합니다
    try {
      const verdict = await judge(conn, judgeInput(question, evidenceText(hits), answer));
      patch(id, { verdict, stage: "완료" });
    } catch (e: any) {
      patch(id, { judgeError: e.message, stage: "완료" });
    }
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

  // 답에서 [JL-000]로 인용한 청크만 출처로 보여 줍니다. 인용이 없는 답(자료 없음 등)에는 출처와 사진을 보여 주지 않습니다.
  const sourcesOf = (t: Turn) => {
    const ids = Array.from(new Set(t.answer.match(/JL-\d+/g) || []));
    return ids.map(id => t.hits.find(h => h.chunk.id === id)).filter((h): h is Hit => !!h);
  };
  // 사진은 인용한 글마다 한 장씩(같은 글의 청크는 한 번만), 관련 있는 순서대로 최대 2장.
  const photosOf = (t: Turn) => {
    const seen = new Set<string>();
    const top = t.hits[0]?.score ?? 0;
    // 첫 사진은 항상, 둘째 사진은 검색 점수가 1등과 비슷할 때만 (덜 관련된 글의 사진이 끼는 것을 막음)
    return sourcesOf(t).filter(h => h.chunk.image && !seen.has(h.chunk.url) && seen.add(h.chunk.url))
      .filter((h, i) => i === 0 || (h.method === "vector" && h.score >= top - 0.06)).slice(0, 2);
  };
  const bodyOf = (a: string) => a.split("\n\nSources (auto-added):")[0];

  return (
    <div className="app">
      <header className="top">
        <div className="banner-img" style={{ backgroundImage: "url(https://blogger.googleusercontent.com/img/b/R29vZ2xl/AVvXsEgbK-sPZXTFPsaF8D_UJjaMTIX1ZSJOnthlx_TlQFuZe6jQARlVDiUBZAi2NYf8spmu7Mo6e9IKwqi0ZIriuamcV6o96PuZQfbouqqm0WyktkA2jIrzyqQpQpX5Vey4y-ku_d2CNtAB_lirIPqboOKzpMBI4rk-PT-z6r4vZqAz9ydtg1Mq-WLR-9QInTs/w1000/SE-f3e53519-0b6d-4759-af3b-e329bb3f42ae.jpg)" }}>
          {dev && <button className="gear" onClick={() => setOpenSettings(o => !o)} aria-expanded={openSettings}>⚙ Settings</button>}
        </div>
        <div className="welcome">
          <h1>Ask me anything about Korea</h1>
          <p className="lead">Friendly tips for your trip, from the <a href="https://www.jhwlab.com" target="_blank" rel="noreferrer">JHW Lab</a> travel guides. Every answer shows where it came from.</p>
        </div>
      </header>

      {dev && openSettings && (
        <section className="settings">
          <h2>Settings (developer)</h2>
          <p className="muted">This chatbot connects to a server that writes the answers (OpenAI-compatible API). If the default server is off, change the address here.</p>
          <label>Server address (up to /v1)<input value={baseUrl} onChange={e => setBaseUrl(e.target.value)} placeholder="https://…/v1" /></label>
          <label>Key (use "local" if none)<input type="password" value={apiKey} onChange={e => setApiKey(e.target.value)} placeholder="local" /></label>
          <label>Model name<input value={model} onChange={e => setModel(e.target.value)} /></label>
          <label className="check">
            <input type="checkbox" checked={noThink} onChange={e => { setNoThink(e.target.checked); save("noThink", e.target.checked ? "1" : "0"); }} />
            {" "}Turn off the model's thinking step (for vLLM/Qwen; leave off for OpenAI)
          </label>
          <button onClick={connect}>Check connection</button>
          {status && (
            <p className={status.connected && status.modelFound ? "ok" : "warn"}>
              {status.message}{status.models.length > 0 && !status.modelFound ? ` (목록: ${status.models.join(", ")})` : ""}
            </p>
          )}
          {docsErr ? <p className="warn">{docsErr}</p> : <p className="muted">{docs.length} guide passages loaded</p>}
          {turns.some(t => t.done) && <button className="ghost" onClick={exportAll}>Copy all review records (JSON)</button>}
        </section>
      )}

      <main className="chat">
        {turns.length === 0 && (
          <div className="empty">
            <div className="bubble bot">Hi! 👋 I'm your Korea travel buddy. Ask me about transport, food, shopping and more. English works best.</div>
            <div className="samples">
              {SAMPLES.map(([label, s]) => <button key={s} className="chip" onClick={() => ask(s)} disabled={busy || !docs.length}>{label}</button>)}
            </div>
            {docsErr && <p className="warn">{docsErr}</p>}
          </div>
        )}

        {turns.map(t => (
          <div key={t.id} className="turn">
            <div className="bubble me">{t.question}</div>
            <div className="bubble bot">
              {!t.answer && !t.error && !t.stopped && <span className="typing">{STAGE_TEXT[t.stage] || "Preparing an answer…"}</span>}
              {t.answer && <p className="a">{bodyOf(t.answer)}{t.stopped && " (stopped)"}</p>}
              {t.error && (
                <div className="banner">
                  {t.error}
                  <div className="row">
                    <button onClick={() => ask(t.question)} disabled={busy}>Try again</button>
                    {dev && <button className="ghost" onClick={() => setOpenSettings(true)}>Open settings</button>}
                  </div>
                </div>
              )}
              {t.weak && t.hits.length > 0 && t.answer && t.done && sourcesOf(t).length === 0 && <p className="note">The guides may not fully cover this. Please check the sources below.</p>}
              {t.done && photosOf(t).length > 0 && (
                <div className="photos">
                  {photosOf(t).map(h => (
                    <a key={h.chunk.url} className="photo" href={h.chunk.url} target="_blank" rel="noreferrer">
                      <img src={h.chunk.image} alt={titleOf(h.chunk)} loading="lazy" onError={e => { (e.currentTarget.parentElement as HTMLElement).style.display = "none"; }} />
                      <span>{titleOf(h.chunk)}</span>
                    </a>
                  ))}
                </div>
              )}
              {t.hits.length > 0 && t.answer && sourcesOf(t).length > 0 && (
                <div className="sources">
                  {sourcesOf(t).map(h => (
                    <a key={h.chunk.id} className="src" href={h.chunk.url} target="_blank" rel="noreferrer" title={`${h.chunk.id} · ${h.method} ${h.score.toFixed(2)}`}>
                      📄 {titleOf(h.chunk)}
                    </a>
                  ))}
                </div>
              )}
              {t.done && !t.error && t.answer && (
                <div className="after">
                  <span className="muted">Was this helpful?</span>
                  <button className={t.thumb === "up" ? "mini on" : "mini"} onClick={() => setFeedback(t, { thumb: "up" })} aria-label="Helpful">👍</button>
                  <button className={t.thumb === "down" ? "mini on" : "mini"} onClick={() => setFeedback(t, { thumb: "down" })} aria-label="Not helpful">👎</button>
                </div>
              )}
              {t.done && t.answer && !t.error && (
                <details className="eval">
                  <summary>Answer check (for reviewers){t.verdict ? ` · auto ${t.verdict.score}` : t.judgeError ? "" : " · checking…"}</summary>
                  {t.verdict && (
                    <p className="evidence">
                      근거에서 나옴 {t.verdict.grounded ? "✅" : "❌"} · 지어낸 사실 없음 {t.verdict.noHalluc ? "✅" : "❌"} · [ID] 인용 {t.verdict.cited ? "✅" : "❌"} · 자료 없음으로 거절 {t.verdict.refusal ? "예" : "아니오"}
                      <br /><span className="muted">{t.verdict.comment}</span>
                    </p>
                  )}
                  {t.judgeError && <p className="warn">Check error: {t.judgeError}</p>}
                  <div className="feedback">
                    <span className="muted">별점 </span>
                    {[1, 2, 3, 4, 5].map(n => (
                      <button key={n} className={(t.stars ?? 0) >= n ? "star on" : "star off"} aria-label={`${n}점`} onClick={() => setFeedback(t, { stars: n })}>★</button>
                    ))}
                    {t.verdict && t.stars && (
                      <span className="muted"> · 자동 {t.verdict.score}점 / 사람 {t.stars * 20}점{Math.abs(t.verdict.score - t.stars * 20) >= 30 ? " (차이 큼)" : ""}</span>
                    )}
                  </div>
                  <p className="muted">검색된 자료 {t.hits.length}개: {t.hits.slice(0, 6).map(h => `${h.chunk.id}(${h.method} ${h.score.toFixed(2)})`).join(", ")}…</p>
                  {t.verdict && <button className="ghost" onClick={() => copy(JSON.stringify(t.verdict, null, 2))}>Copy verdict JSON</button>}
                </details>
              )}
            </div>
          </div>
        ))}
        {dl && <p className="muted dl">{dl}</p>}
        <div ref={endRef} />
      </main>

      <form className="composer" onSubmit={e => { e.preventDefault(); ask(q); }}>
        <input value={q} onChange={e => setQ(e.target.value)} placeholder="Ask a question…" aria-label="Question" />
        {busy ? <button type="button" onClick={() => abort.current?.abort()}>Stop</button> : <button disabled={!docs.length || !q.trim()}>Send</button>}
      </form>
    </div>
  );
}
