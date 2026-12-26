import assert from "node:assert/strict";
import test from "node:test";
import type { Article } from "@curation-fyi/shared";
import { translateWithLlm } from "./llm.ts";

const articles: Article[] = ["協賛&参加レポート", "スポンサーブースクイズ解説"].map((title, i) => ({
  id: `article-${i}`,
  url: `https://example.com/${i}`,
  title: `TSKaigi 2026 ${title}`,
  summary: null,
  published_at: "2026-06-02T07:00:00.000Z",
  fetched_at: "2026-06-02T07:00:00.000Z",
  language: "ja",
  source_id: "example",
  tags: [],
  llm_tags: [],
  has_code: null,
  external_ids: {},
  metrics: {},
}));

const answers = articles.map((article, i) => ({
  i,
  article_id: article.id,
  summary_ja: [`要約 ${i}`],
}));

function run(candidates: Article[], response: unknown) {
  return translateWithLlm(candidates, {
    async json<T>(prompt: string) {
      for (const [i, article] of candidates.entries()) {
        assert.ok(prompt.includes(`${i}. 記事ID: ${article.id}\n   タイトル: ${article.title}`));
      }
      return response as T;
    },
    tokens: { input: 0, output: 0 },
    waits: { count: 0, seconds: 0 },
  });
}

for (const [name, response] of Object.entries({
  "正常な応答": answers,
  "応答の配列順だけが逆": [...answers].reverse(),
})) {
  test(name, async () => {
    const candidates = structuredClone(articles);
    const result = await run(candidates, response);
    assert.equal(result.processed, 2);
    assert.equal(result.missed, 0);
    assert.deepEqual(candidates.map((article) => article.summary_ja), answers.map((answer) => answer.summary_ja));
  });
}

for (const [name, response] of Object.entries({
  "同じ出だしのタイトルの記事が入れ替わる": [{ ...answers[1], i: 0 }, { ...answers[0], i: 1 }],
  "末尾の応答が欠落する": answers.slice(0, 1),
  "重複した番号が欠落を埋める": [answers[0], answers[0]],
  "末尾の応答のIDが違う": [answers[0], { ...answers[1], article_id: "unknown" }],
  "番号が範囲外": [answers[0], { ...answers[1], i: 2 }],
  "番号が文字列": [answers[0], { ...answers[1], i: "1" }],
})) {
  test(name, async () => {
    const candidates = structuredClone(articles);
    const result = await run(candidates, response);
    assert.equal(result.processed, 0);
    assert.equal(result.missed, 2);
    assert.equal(result.mismatched, 2);
    assert.deepEqual(result.updated, []);
    assert.deepEqual(candidates, articles);
  });
}
