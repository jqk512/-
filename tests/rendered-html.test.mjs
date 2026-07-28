import assert from "node:assert/strict";
import test from "node:test";

async function render() {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);

  return worker.fetch(
    new Request("http://localhost/", {
      headers: { accept: "text/html" },
    }),
    {
      ASSETS: {
        fetch: async () => new Response("Not found", { status: 404 }),
      },
    },
    {
      waitUntil() {},
      passThroughOnException() {},
    },
  );
}

test("server-renders the finished crosshair product", async () => {
  const response = await render();
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /^text\/html\b/i);

  const html = await response.text();
  assert.match(html, /<html[^>]+lang=["']zh-CN["']/i);
  assert.match(html, /无畏准星实验室/);
  assert.match(html, /不是找一个准星/);
  assert.match(html, /鼠标 DPI/);
  assert.match(html, /颜色反应/);
  assert.match(html, /瞄准测试/);
  assert.match(html, /灵敏度测试/);
  assert.match(html, /界面外观/);
  assert.match(html, /13\.01 格式/);
  assert.doesNotMatch(html, /codex-preview|Your site is taking shape|Codex is working/i);
});

test("ships product-specific metadata and no disposable starter", async () => {
  const response = await render();
  const html = await response.text();

  assert.match(
    html,
    /<title>无畏准星实验室｜个性化 VALORANT 准星生成器<\/title>/i,
  );
  assert.match(
    html,
    /生成可直接导入 VALORANT 的个性化原生准星代码/,
  );
  assert.doesNotMatch(html, /react-loading-skeleton|_sites-preview/i);
});
