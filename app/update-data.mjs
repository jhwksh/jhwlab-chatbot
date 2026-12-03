// 블로그 피드를 받아 청크를 만들고 임베딩까지 한 번에 갱신합니다.
import fs from "fs";
import { embed } from "./embed-lib.mjs";

const FEED = "https://www.jhwlab.com/feeds/posts/default?alt=json&max-results=150";
const feed = await (await fetch(FEED)).json();

const clean = html => html.replace(/<(script|style)[\s\S]*?<\/\1>/g, "")
  .replace(/<\/(p|div|h\d|li|tr)>|<br\s*\/?>/g, "\n").replace(/<\/t[dh]>/g, " ")
  .replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">")
  .split("\n").map(s => s.replace(/\s+/g, " ").trim()).filter(Boolean);

const posts = feed.feed.entry
  .map(e => ({ url: e.link.find(x => x.rel === "alternate").href, title: e.title.$t.replace(/\s+/g, " ").trim(), date: e.published.$t, lines: clean(e.content.$t) }))
  .sort((a, b) => a.date.localeCompare(b.date)); // 오래된 글부터: 새 글이 늘어도 기존 ID가 유지됩니다.

const chunks = [];
const add = (p, section, body) => {
  if (!body || body.length < 120) return;
  chunks.push({ id: `JL-${String(chunks.length + 1).padStart(3, "0")}`, text: `${p.title}. ${body}`.slice(0, 1400), url: p.url, section });
};
for (const p of posts) {
  const l = p.lines;
  const q = l.findIndex(x => x.includes("Quick Summary"));
  if (q >= 0) add(p, "Quick Summary", l[q + 1]);
  else add(p, "Overview", l.find(x => /^[A-Za-z]/.test(x) && x.length > 120 && !/^(K-|CHAPTER)/.test(x)));
  const a = l.findIndex(x => /^3\./.test(x)), b = l.findIndex(x => /^4\./.test(x));
  if (a >= 0 && b > a) add(p, l[a].replace(/^3\.\s*/, ""), l.slice(a + 1, b).join(" "));
}
fs.mkdirSync("public", { recursive: true });
fs.writeFileSync("public/chunks.json", JSON.stringify(chunks, null, 2), "utf8");
console.log(`글 ${posts.length}개 → 청크 ${chunks.length}개`);

const out = [];
for (const [i, c] of chunks.entries()) {
  const vector = await embed(c.text, "doc");
  if (vector.length !== 768 || !vector.every(Number.isFinite)) throw new Error(`벡터 이상: ${c.id}`);
  out.push({ ...c, vector });
  process.stdout.write(`\r임베딩 ${i + 1}/${chunks.length}`);
}
fs.writeFileSync("public/moducon-docs.json", JSON.stringify(out), "utf8");
console.log("\n저장: public/chunks.json, public/moducon-docs.json");
