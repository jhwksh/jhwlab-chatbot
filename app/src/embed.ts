// 브라우저 임베딩: EmbeddingGemma 2의 텍스트 모델(model_q4)만 받아서 씁니다.
// 파이프라인은 오디오·비전 인코더까지 받아(약 470MB) 텍스트 검색에 맞지 않아, ONNX Runtime으로 텍스트 모델만 직접 실행합니다.
// Node(embed-lib.mjs)의 파이프라인 결과와 코사인 1.00000으로 일치함을 확인했습니다.
import * as ort from "onnxruntime-web";
import { AutoTokenizer, env } from "@huggingface/transformers";

const MODEL_ID = "onnx-community/embeddinggemma-2-ONNX";
const BASE = `https://huggingface.co/${MODEL_ID}/resolve/main/onnx/`;
const CORE = "model_q4.onnx";
const DATA = "model_q4.onnx_data";
const CACHE = "jhwlab-embedding-gemma2-v1";
const QUERY_PREFIX = "task: search result | query: ";

env.allowLocalModels = false;
ort.env.wasm.numThreads = 1;
ort.env.wasm.wasmPaths = `https://cdn.jsdelivr.net/npm/onnxruntime-web@${ort.env.versions.web}/dist/`;

export type Progress = (info: { label: string; loaded: number; total: number; cached: boolean }) => void;

async function fetchCached(name: string, onProgress: Progress): Promise<Uint8Array> {
  const url = BASE + name;
  let cache: Cache | null = null;
  try { cache = await caches.open(CACHE); } catch { cache = null; }
  const hit = cache ? await cache.match(url) : undefined;
  if (hit) {
    const buf = new Uint8Array(await hit.arrayBuffer());
    onProgress({ label: name, loaded: buf.length, total: buf.length, cached: true });
    return buf;
  }
  const res = await fetch(url);
  if (!res.ok || !res.body) throw new Error(`모델 파일 다운로드 실패 (${name}, HTTP ${res.status})`);
  const total = Number(res.headers.get("Content-Length") || 0);
  const reader = res.body.getReader();
  const parts: Uint8Array[] = [];
  let loaded = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value); loaded += value.length;
    onProgress({ label: name, loaded, total, cached: false });
  }
  const buf = new Uint8Array(loaded);
  let off = 0;
  for (const p of parts) { buf.set(p, off); off += p.length; }
  try { if (cache && total && total === loaded) await cache.put(url, new Response(buf)); } catch { /* 캐시 실패해도 계속 */ }
  return buf;
}

let ready: Promise<{ tokenizer: any; session: ort.InferenceSession }> | null = null;

export function loadEmbedder(onProgress: Progress) {
  if (!ready) {
    ready = (async () => {
      const tokenizer = await AutoTokenizer.from_pretrained(MODEL_ID);
      const core = await fetchCached(CORE, onProgress);
      const data = await fetchCached(DATA, onProgress);
      const session = await ort.InferenceSession.create(core, {
        executionProviders: ["wasm"],
        externalData: [{ path: DATA, data }],
      } as any);
      return { tokenizer, session };
    })().catch(e => { ready = null; throw e; });
  }
  return ready;
}

const empty = () => new ort.Tensor("float32", new Float32Array(0), [0, 512]);

export async function embedQuestion(text: string, onProgress: Progress): Promise<number[]> {
  const { tokenizer, session } = await loadEmbedder(onProgress);
  const enc = await tokenizer(QUERY_PREFIX + text, { padding: true, truncation: true, max_length: 512 });
  const out = await session.run({
    input_ids: new ort.Tensor("int64", enc.input_ids.data, enc.input_ids.dims),
    attention_mask: new ort.Tensor("int64", enc.attention_mask.data, enc.attention_mask.dims),
    image_features: empty(), video_features: empty(), audio_features: empty(), // 텍스트만 쓰므로 빈 입력
  });
  const v = Array.from(out.sentence_embedding.data as Float32Array); // 이미 정규화된 768차원
  const n = Math.sqrt(v.reduce((a, x) => a + x * x, 0));
  return v.map(x => x / n);
}
