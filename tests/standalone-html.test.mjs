import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";

const outputDirectory = new URL("../html-version/", import.meta.url);
const outputFile = new URL("index.html", outputDirectory);

test("builds one self-contained HTML file for offline use", async () => {
  const files = await readdir(outputDirectory);
  assert.deepEqual(files, ["index.html"]);

  const html = await readFile(outputFile, "utf8");
  assert.match(html, /<div id="root"><\/div>/);
  assert.doesNotMatch(html, /<script[^>]+\bsrc=/i);
  assert.doesNotMatch(html, /<link[^>]+\brel=["']stylesheet["']/i);
  assert.doesNotMatch(html, /https?:\/\/[^"' ]+\.(?:js|css)\b/i);
});

test("standalone build contains themes, sensitivity test, and CN weapon names", async () => {
  const html = await readFile(outputFile, "utf8");

  assert.match(html, /界面外观/);
  assert.match(html, /战术薄荷/);
  assert.match(html, /灵敏度测试/);
  assert.match(html, /最适合你的 VALORANT 灵敏度/);
  assert.match(html, /requestPointerLock/);
  assert.match(html, /追猎/);
  assert.match(html, /短炮/);
  assert.match(html, /主射击射速/);
  assert.match(html, /国服中文名优先/);
  assert.doesNotMatch(html, /强盗|短管/);
});
