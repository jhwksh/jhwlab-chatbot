import fs from "fs";
import { embed } from "./embed-lib.mjs";
import { hybridSearch, cosine } from "./hybrid-search.mjs";

const args = process.argv.slice(2);
const docs = JSON.parse(fs.readFileSync("public/moducon-docs.json", "utf8"));

if (args[0] === "--compare") {
  const q = JSON.parse(fs.readFileSync("public/question-vector.json", "utf8"));
  const n = await embed(args[1]);
  console.log("cosine(browser, node) =", cosine(q, n).toFixed(5));
  process.exit(0);
}
const hybrid = args.includes("--hybrid");
for (const q of args.filter(a => a !== "--hybrid")) {
  const qv = await embed(q);
  console.log(`\n질문: ${q}`);
  if (hybrid) {
    const { results, weak } = hybridSearch(q, qv, docs);
    console.log(weak ? "⚠ 근거 약함 (벡터 1위 < 0.75)" : "근거 충분");
    results.forEach((r, i) => console.log(`${String(i + 1).padStart(2)}. ${r.chunk.id} ${r.score.toFixed(3)} ${r.method.padEnd(6)} ${r.chunk.text.slice(0, 60)}`));
  } else {
    docs.map(c => ({ c, s: cosine(qv, c.vector) })).sort((a, b) => b.s - a.s).slice(0, 11)
      .forEach((r, i) => console.log(`${String(i + 1).padStart(2)}. ${r.c.id} ${r.s.toFixed(3)} ${r.c.text.slice(0, 60)}`));
  }
}
