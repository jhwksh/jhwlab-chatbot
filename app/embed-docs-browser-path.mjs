import fs from "fs";
import { embed } from "./embed-lib.mjs";

const chunks = JSON.parse(fs.readFileSync("public/chunks.json", "utf8"));
const out = [];
for (const [i, c] of chunks.entries()) {
  const vector = await embed(c.text, "doc");
  const ok = vector.length === 768 && vector.every(Number.isFinite);
  const len = Math.sqrt(vector.reduce((s, x) => s + x * x, 0));
  console.log(`[${i + 1}/${chunks.length}] ${c.id} dim=${vector.length} finite=${ok} L2=${len.toFixed(4)}`);
  out.push({ id: c.id, text: c.text, url: c.url, section: c.section, vector });
}
fs.writeFileSync("public/moducon-docs.json", JSON.stringify(out), "utf8");
console.log("saved public/moducon-docs.json");
