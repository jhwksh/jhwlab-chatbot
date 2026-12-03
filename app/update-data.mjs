// 블로그 피드를 받아 청크를 만들고 임베딩까지 한 번에 갱신합니다.
import fs from "fs";
import { embed } from "./embed-lib.mjs";

const FEED = "https://www.jhwlab.com/feeds/posts/default?alt=json&max-results=150";
const feed = await (await fetch(FEED)).json();

// 표는 한 줄 문장으로 펴면 칸이 섞이므로, 데이터 행마다 "항목: 열이름 = 값; …" 형태로 바꿉니다.
const stripTags = s => s.replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
const tableToLines = html => html.replace(/<table[\s\S]*?<\/table>/g, t => {
  const rows = (t.match(/<tr[\s\S]*?<\/tr>/g) || []).map(r => (r.match(/<t[dh][\s\S]*?<\/t[dh]>/g) || []).map(stripTags));
  if (rows.length < 2) return t;
  const head = rows[0];
  return "<p>" + rows.slice(1).filter(r => r.some(Boolean)).map(r =>
    `${r[0]}: ` + r.slice(1).map((v, j) => `${head[j + 1] || `칸${j + 1}`} = ${v}`).join("; ")
  ).join("</p><p>") + "</p>";
});

const clean = html => tableToLines(html).replace(/<(script|style)[\s\S]*?<\/\1>/g, "")
  .replace(/<\/(p|div|h\d|li|tr)>|<br\s*\/?>/g, "\n").replace(/<\/t[dh]>/g, " ")
  .replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">")
  .split("\n").map(s => s.replace(/\s+/g, " ").trim()).filter(Boolean);

// 답 아래에 보여 줄 대표 사진: 글의 첫 사진이 기본이고, 첫 사진이 내용과 맞지 않는 글만 번호를 바꿉니다(0부터).
// 예: 교통카드 글은 첫 사진이 사람 사진이라 카드 세 장이 나온 두 번째 사진(1)을 씁니다.
const IMAGE_PICK = { "seoul-transit-guide-2026-5-essential": 1 };
const thumb = u => u.replace(/\/w\d+-h\d+\//, "/w480/").replace(/\/s\d+(-[a-z]+)?\//, "/s480/"); // 작게 줄여 빨리 뜨게 함
const imageOf = (html, url) => {
  const imgs = [...html.matchAll(/<img[^>]*src="(https:\/\/[^"]+)"/g)].map(m => m[1]);
  const slug = Object.keys(IMAGE_PICK).find(k => url.includes(k));
  const pick = imgs[slug ? IMAGE_PICK[slug] : 0] || imgs[0];
  return pick ? thumb(pick) : undefined;
};

const posts = feed.feed.entry
  .map(e => { const url = e.link.find(x => x.rel === "alternate").href; return { url, title: e.title.$t.replace(/\s+/g, " ").trim(), date: e.published.$t, lines: clean(e.content.$t), image: imageOf(e.content.$t, url) }; })
  .sort((a, b) => a.date.localeCompare(b.date)); // 오래된 글부터: 새 글이 늘어도 기존 ID가 유지됩니다.

const chunks = [];
const add = (p, section, body) => {
  if (!body || body.length < 120) return;
  chunks.push({ id: `JL-${String(chunks.length + 1).padStart(3, "0")}`, text: `${p.title}. ${body}`.slice(0, 1400), url: p.url, section, ...(p.image ? { image: p.image } : {}) });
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
