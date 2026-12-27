import assert from "node:assert/strict";
import { test } from "node:test";
import type { Source } from "@curation-fyi/shared";
import { loadSources } from "../sources.ts";
import { fetchHtmlList } from "./htmlList.ts";

const deepseek = loadSources().find((s) => s.id === "deepseek-news") as Source;

function stubFetch(t: { after(fn: () => void): void }, listHtml: string): void {
  const original = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = original;
  });
  globalThis.fetch = (async (input: string | URL | Request) => {
    const body = String(input) === deepseek.html_list?.list_url ? listHtml : "<title>Release | DeepSeek API Docs</title>";
    return new Response(body, { headers: { "content-type": "text/html" } });
  }) as typeof fetch;
}

test("末尾スラッシュの有無によらず記事リンクを拾い、同じURLに揃える", async (t) => {
  stubFetch(t, '<a href="/news/news261214/">a</a><a href="/news/news261113">b</a>');
  const { items } = await fetchHtmlList(deepseek, new Set<string>());
  assert.deepEqual(
    items.map((i) => [i.url, i.published_at.slice(0, 10)]).sort(),
    [
      ["https://api-docs.deepseek.com/news/news261113", "2026-11-13"],
      ["https://api-docs.deepseek.com/news/news261214", "2026-12-14"],
    ],
  );
});

test("一覧から1件も取り出せないときは失敗にする", async (t) => {
  stubFetch(t, '<a href="/changed/261214">a</a>');
  await assert.rejects(fetchHtmlList(deepseek, new Set<string>()), /1件も取り出せない/);
});

test("候補がすべて既知なら失敗にしない", async (t) => {
  stubFetch(t, '<a href="/news/news261214/">a</a>');
  const { items } = await fetchHtmlList(deepseek, new Set(["https://api-docs.deepseek.com/news/news261214"]));
  assert.deepEqual(items, []);
});
