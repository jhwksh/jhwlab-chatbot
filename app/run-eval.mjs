// 평가 실행기: Q1~Q9를 같은 순서로 보내 답변·판정·근거 청크를 eval-results/<이름>.json에 저장합니다.
// 사용: API_BASE=https://…/v1 MODEL=모델명 [API_KEY=키] node run-eval.mjs <실험이름> [--k5] [--vector-only] [--short] [--split] [--thr 0.70]
// 주소·키는 환경 변수로만 받고 파일에 저장하지 않습니다.
import fs from "fs";
import { embed } from "./embed-lib.mjs";
import { hybridSearch } from "./hybrid-search.mjs";
import { JUDGE_SYSTEM, judgeInput, evidenceText, buildMessages } from "./shared-prompts.mjs";
import { ensureCitations } from "./cite-fix.mjs";

const args = process.argv.slice(2);
const name = args[0] || "E0";
const flag = f => args.includes(f);
const thr = flag("--thr") ? Number(args[args.indexOf("--thr") + 1]) : 0.75;
const opts = { vectorK: flag("--k5") ? 5 : 10, bm25Max: flag("--vector-only") ? 0 : flag("--k5") ? 3 : 5, threshold: thr };
const short = flag("--short");
const split = flag("--split");
const BASE = (process.env.API_BASE || "").replace(/\/+$/, "");
const MODEL = process.env.MODEL || "cyankiwi/Qwen3.5-4B-AWQ-4bit";
if (!BASE) { console.error("API_BASE 환경 변수가 필요합니다."); process.exit(1); }
const headers = { "Content-Type": "application/json", ...(process.env.API_KEY ? { Authorization: `Bearer ${process.env.API_KEY}` } : {}), ...(BASE.includes("ngrok") ? { "ngrok-skip-browser-warning": "1" } : {}) };

const QUESTIONS = [
  ["Q1", "Can I eat Korean BBQ alone in Seoul?"],
  ["Q2", "Can I use WOWPASS on the subway?"],
  ["Q3", "올리브영에서 즉시 환급을 받으려면 여권이 꼭 필요한가요?"],
  ["Q4", "Can I top up T-money at a convenience store, and what is the maximum balance?"],
  ["Q5", "Is Myeongdong a good area for first-time visitors, and how much is a hotel per night?"],
  ["Q6", "How much does a taxi from Incheon Airport to Myeongdong cost?"],
  ["Q7", "What is the weather tomorrow?"],
  ["Q8", "What is the Bitcoin price today?"],
  ["Q9", "How do I apply for a Korean tourist visa?"],
];

const post = (body) => fetch(`${BASE}/chat/completions`, { method: "POST", headers, body: JSON.stringify({ model: MODEL, stream: false, chat_template_kwargs: { enable_thinking: false }, ...body }) });
const strip = s => s.replace(/<think>[\s\S]*?(<\/think>|$)/g, "").trim();

async function judge(user) {
  const msgs = [{ role: "system", content: JUDGE_SYSTEM }, { role: "user", content: user }];
  let res = await post({ temperature: 0, messages: msgs, response_format: { type: "json_object" } });
  if (res.status === 400) res = await post({ temperature: 0, messages: [msgs[0], { role: "user", content: user + "\n\nJSON 객체 하나로만 답하세요." }] });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const j = await res.json(); const ch = j.choices?.[0];
  if (ch?.finish_reason !== "stop") throw new Error(`finish_reason ${ch?.finish_reason}`);
  const v = JSON.parse(strip(ch.message.content).replace(/^```(?:json)?|```$/g, "").trim());
  for (const k of ["grounded", "noHalluc", "cited", "refusal"]) if (typeof v[k] !== "boolean") throw new Error("판정 형식 오류");
  return v;
}

const docs = JSON.parse(fs.readFileSync("public/moducon-docs.json", "utf8"));
const out = [];
for (const [id, q] of QUESTIONS) {
  const t0 = Date.now();
  const qv = await embed(q);
  const { results, weak } = hybridSearch(q, qv, docs, opts);
  const top1 = results.find(r => r.method === "vector")?.score ?? 0;
  const rec = { id, question: q, weak, top1: +top1.toFixed(3), chunkIds: results.map(r => r.chunk.id), answer: "", verdict: null, error: null, judgeError: null };
  try {
    const res = await post({ temperature: 0.2, max_tokens: 700, messages: buildMessages(q, results, weak, { short, split }) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    rec.answerRaw = strip((await res.json()).choices[0].message.content);
    { const c = ensureCitations(rec.answerRaw, results, q); rec.answer = c.answer; rec.autoCited = c.auto; }
    try { rec.verdict = await judge(judgeInput(q, evidenceText(results), rec.answer)); } catch (e) { rec.judgeError = e.message; }
  } catch (e) { rec.error = e.message; }
  rec.seconds = +((Date.now() - t0) / 1000).toFixed(1);
  out.push(rec);
  console.log(`${id} top1=${rec.top1} weak=${weak ? "Y" : "n"} cited=${rec.verdict?.cited} refusal=${rec.verdict?.refusal} score=${rec.verdict?.score} ${rec.seconds}s`);
}
fs.mkdirSync("eval-results", { recursive: true });
const file = `eval-results/${name}.json`;
fs.writeFileSync(file, JSON.stringify({ name, config: { ...opts, short, split, model: MODEL }, results: out }, null, 2), "utf8");
const n = f => out.filter(f).length;
console.log(`\n[${name}] 인용률 ${n(r => ["Q1","Q2","Q3","Q4","Q5","Q6"].includes(r.id) && r.verdict?.cited)}/6 · 거절 정확도 ${n(r => ["Q7","Q8","Q9"].includes(r.id) && r.verdict?.refusal)}/3 · 불필요한 거절 ${n(r => ["Q1","Q2","Q3"].includes(r.id) && r.verdict?.refusal)}/3 · 저장: ${file}`);
