// Node 임베딩: EmbeddingGemma 2 (q4). 브라우저(src/embed.ts)와 같은 모델·같은 접두어·같은 pooling을 씁니다.
import { pipeline } from "@huggingface/transformers";

export const MODEL_ID = "onnx-community/embeddinggemma-2-ONNX";
const PREFIX = { query: "task: search result | query: ", doc: "title: none | text: " };
let extractor;

export async function loadEmbedder() {
  extractor ??= await pipeline("feature-extraction", MODEL_ID, { dtype: "q4", device: "cpu" });
  return extractor;
}

// kind: "query"(질문) 또는 "doc"(청크). 평균 pooling 후 L2 정규화된 768차원 배열을 돌려줍니다.
export async function embed(text, kind = "query") {
  const ex = await loadEmbedder();
  const out = await ex(PREFIX[kind] + text, { pooling: "mean", normalize: true });
  return Array.from(out.data);
}
