// OpenAI 호환 API 클라이언트. 서버를 바꿀 때는 주소·모델명·키만 바꾸면 됩니다.
// noThink: vLLM(Qwen3.5)처럼 chat_template_kwargs를 받는 서버에서 먼저 생각하는 단계를 끕니다. OpenAI 등은 끄세요.
export type Conn = { baseUrl: string; apiKey: string; model: string; noThink?: boolean };
const thinkOff = (c: Conn) => (c.noThink ? { chat_template_kwargs: { enable_thinking: false } } : {});
export type Msg = { role: "system" | "user" | "assistant"; content: string };

export class ApiError extends Error {
  constructor(public kind: "network" | "http" | "stream" | "timeout", message: string, public status?: number) { super(message); }
}

export function describeHttp(status: number, retryAfter?: string | null): string {
  if (status === 401) return "401 authentication error: check the server key.";
  if (status === 404) return "404: check the server path (up to /v1) and the model name.";
  if (status === 429) return `429: too many requests. Try again ${retryAfter ? `in ${retryAfter}s` : "in a moment"}.`;
  if (status >= 500) return `${status} server error: please try again in a moment.`;
  return `HTTP ${status} error`;
}

function headers(c: Conn): Record<string, string> {
  const h: Record<string, string> = { "Content-Type": "application/json" };
  if (c.apiKey) h.Authorization = `Bearer ${c.apiKey}`;
  if (c.baseUrl.includes("ngrok")) h["ngrok-skip-browser-warning"] = "1";
  return h;
}
const root = (c: Conn) => c.baseUrl.replace(/\/+$/, "");

export async function checkConnection(c: Conn): Promise<{ connected: boolean; modelFound: boolean; models: string[]; message: string }> {
  try {
    const res = await fetch(`${root(c)}/models`, { headers: headers(c) });
    if (!res.ok) return { connected: true, modelFound: false, models: [], message: describeHttp(res.status, res.headers.get("Retry-After")) };
    const json = await res.json();
    const models: string[] = (json.data || []).map((m: any) => m.id);
    const modelFound = models.includes(c.model);
    return { connected: true, modelFound, models, message: modelFound ? "Connected, model found" : `Connected, but model "${c.model}" is not on the list.` };
  } catch (e: any) {
    return { connected: false, modelFound: false, models: [], message: "Could not reach the server. Check the address (https://…/v1) and that the server (Colab/tunnel) is on." };
  }
}

const stripThink = (s: string) => s.replace(/<think>[\s\S]*?(<\/think>|$)/g, "");

export async function streamChat(c: Conn, messages: Msg[], signal: AbortSignal, onText: (full: string) => void, onThinking?: () => void): Promise<void> {
  let res: Response;
  try {
    res = await fetch(`${root(c)}/chat/completions`, {
      method: "POST", headers: headers(c), signal,
      body: JSON.stringify({ model: c.model, messages, stream: true, temperature: 0.2, ...thinkOff(c) }), // 4B 모델은 기본 온도에서 가끔 문장이 깨져 낮춥니다
    });
  } catch (e: any) {
    if (e.name === "AbortError") throw e;
    throw new ApiError("network", "Could not reach the answer server. It may be turned off right now — please try again later.");
  }
  if (!res.ok) throw new ApiError("http", describeHttp(res.status, res.headers.get("Retry-After")), res.status);
  if (!res.body) throw new ApiError("stream", "The server sent an empty response.");
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = "", full = "", done = false;
  while (!done) {
    let chunk;
    try { chunk = await reader.read(); } catch (e: any) { if (e.name === "AbortError") throw e; throw new ApiError("stream", "Error while reading the answer."); }
    if (chunk.done) break;
    buf += dec.decode(chunk.value, { stream: true });
    let nl;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl).trim(); buf = buf.slice(nl + 1);
      if (!line.startsWith("data:")) continue;
      const payload = line.slice(5).trim();
      if (payload === "[DONE]") { done = true; break; }
      let j: any;
      try { j = JSON.parse(payload); } catch { continue; }
      if (j.error) throw new ApiError("stream", `서버 오류 프레임: ${j.error.message || JSON.stringify(j.error)}`);
      const d = j.choices?.[0]?.delta;
      if (d && (d.reasoning || d.reasoning_content)) onThinking?.();
      const delta = d?.content;
      if (typeof delta === "string") { full += delta; onText(stripThink(full)); }
    }
  }
  if (!done) throw new ApiError("stream", "The answer was cut off. Please try again.");
}

export type Verdict = { grounded: boolean; noHalluc: boolean; cited: boolean; refusal: boolean; score: number; comment: string };

import { JUDGE_SYSTEM, judgeInput } from "../shared-prompts.mjs";
export { JUDGE_SYSTEM, judgeInput };

function validate(v: any): Verdict {
  const bools = ["grounded", "noHalluc", "cited", "refusal"];
  if (!v || bools.some(k => typeof v[k] !== "boolean") || !Number.isInteger(v.score) || v.score < 0 || v.score > 100 || typeof v.comment !== "string")
    throw new Error("판정 JSON 형식이 올바르지 않습니다.");
  return v as Verdict;
}

export async function judge(c: Conn, user: string): Promise<Verdict> {
  const base = { model: c.model, stream: false, temperature: 0, ...thinkOff(c) };
  const msgs: Msg[] = [{ role: "system", content: JUDGE_SYSTEM }, { role: "user", content: user }];
  const post = (extra: object, m: Msg[]) => fetch(`${root(c)}/chat/completions`, { method: "POST", headers: headers(c), body: JSON.stringify({ ...base, messages: m, ...extra }) });
  let res = await post({ response_format: { type: "json_object" } }, msgs);
  if (res.status === 400) {
    const m2 = [...msgs]; m2[1] = { role: "user", content: user + "\n\nJSON 객체 하나로만 답하세요." };
    res = await post({}, m2);
  }
  if (!res.ok) throw new Error(describeHttp(res.status));
  let j = await res.json();
  if (!(j.choices?.[0]?.message?.content || "").trim()) {
    res = await post({ chat_template_kwargs: { enable_thinking: false } }, msgs);
    if (!res.ok) throw new Error(describeHttp(res.status));
    j = await res.json();
  }
  const ch = j.choices?.[0];
  if (ch?.finish_reason !== "stop") throw new Error(`판정이 정상 종료되지 않았습니다 (${ch?.finish_reason})`);
  const text = stripThink(ch.message.content).trim().replace(/^```(?:json)?|```$/g, "").trim();
  return validate(JSON.parse(text));
}
