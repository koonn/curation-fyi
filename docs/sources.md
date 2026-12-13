# ソースの運用

ソースマスタは `data/sources.yaml`。有効/無効は `enabled`、収集の除外は `exclude` で指定する。

## exclude — 収集対象から外す

キュレーションの対象外（製品告知・リリースノート等）をソース単位のパターンで弾く。

```yaml
- id: vercel-blog
  # ...
  exclude:
    url_contains: ["/changelog/"]     # URL にこの文字列を含むものを除外
    title_matches: ["Changelog"]      # タイトルがこの正規表現に合うものを除外（大文字小文字は無視）
  enabled: true
```

- どちらか一方でも条件に合えば除外する
- `collect` は除外対象を**取り込まない**。件数は `✓ <id>: ... / 除外 N 件` としてログに出る
- 判定は `packages/pipeline/src/exclude.ts` の `isExcluded()` に集約してあり、収集と `prune` で同じ規則を使う

## prune — 既存記事を exclude 条件に揃える

`exclude` を足しただけでは、既に取り込んだ記事は残る。`prune` が消す。

```sh
pnpm prune-excluded --dry-run   # 件数だけ出す。何も書き込まない
pnpm prune-excluded             # 実行
```

その月の記事が0件になった場合は月ファイルごと削除する。
**pnpm の組み込みコマンド `pnpm prune` と衝突するため、スクリプト名は `prune-excluded`**（CLI サブコマンド名は `prune`）。

## 現在の除外設定（2026-08-16 時点）

| ソース | 条件 | 削除した既存記事 | 理由 |
|---|---|---:|---|
| vercel-blog | `url_contains: /changelog/` | 881 | 新機能・料金・提携の告知。技術記事は `/blog/` 側にある |
| discord-engineering | `title_matches: Changelog, Patch Notes` | 23 | アプリの更新告知 |

削除後の記事数は 3945 → **3041 件**（-22.9%）。

`discord-engineering` は名前に反して Discord の一般ブログで、
未タグ12件を判定した際に技術記事は `How We Moved Discord Voice to the Edge` の1本だけだった。
Changelog / Patch Notes を除いてもプロフィール機能の告知・提携発表などが残るが、
機械的に切れるパターンがないため今回は対象外にしている。ソースごと無効化するかは別途判断。

## Kaggle（fetcher: kaggle_api）

Kaggle に RSS は無い（Medium の旧ブログフィードは 2020-09 で停止、`/blog` は JS 描画、sitemap は 404）。
公式 API `https://api.kaggle.com/v1/<Service>/<Method>` に JSON を POST して取る。実装は `packages/pipeline/src/fetchers/kaggle.ts`。

| ソース | `kaggle.feed` | 呼ぶ API | 掲載先 |
|---|---|---|---|
| kaggle-blog | `blog` | `search.SearchApiService/ListEntities`（TOPIC 型を `writeUpTypes: ["BLOG"]` で絞る。新しい順） | Tech |
| kaggle-writeups | `writeups` | `discussions.DiscussionApiService/ListTopics`（HOT、解法 write-up カテゴリ） | Tech |
| kaggle-discussions | `discussions` | 同上（HOT、カテゴリ指定なし）＋ `min_votes` | Social |

### トークン

- 環境変数 `KAGGLE_API_TOKEN`（Bearer）。Kaggle の Settings → API → Create New Token で発行する
- CI では GitHub Secrets の `KAGGLE_API_TOKEN` を `collect.yml` が渡す
- 未設定のときは kaggle の3ソースだけが失敗（`KAGGLE_API_TOKEN が未設定`）し、他のソースは収集を続ける

### 落とし穴（2026-11-14 実測）

- 検索 API に `documentTypes: ["BLOG"]` を渡すと 400 `Unsupported document types: [Blog]`。
  Blog は内部で Writeup 扱いなので、TOPIC 型を Writeup の種別で絞る
- 検索 API の `HOTNESS` は**累計の人気**（2018年の入門 Exercise が上位）。「いま伸びている」は ListTopics の HOT で取る
- ListTopics は `pageSize` を大きくしても **20件で打ち切られ**、HOT には次ページが無い
- `votes` は 0 のとき項目ごと省かれる（`commentCount` も同様）
- Blog の記事パスは `discussionDocument.newCommentUrl`（`/blog/<slug>#<commentId>`）。`#` 以降は URL 正規化で落ちる
- hot Discussion に混ざる write-up は `/writeups/...` の URL で返るため、kaggle-writeups と URL で重複排除される

### min_votes（kaggle-discussions）

**10 のまま**（2026-12-13 に実データで見直した。PER-1711）。10/31〜12/13 の Topic 2,249件を検索 API で取り、
取り込み済み46件と突き合わせた。11/14〜12/05 の投稿で10票以上になった42件のうち34件（約8割）を取り込んでいて、
取りこぼしの多くは hot 20件に入らなかったもの。1週あたりの取り込み見込みは 5票で約30件・10票で約11件（実績9.5件）・
20票で約3件。技術・知見の共有でない投稿（運営への要望・不具合・お礼など）の割合は 10〜19票で約6割、5〜9票で約55%、
20票以上でも約4割で、**票数ではノイズと良い投稿を分けられない**。ノイズはタイトルの除外で減らす（次節）。

票数は記事の `metrics.kaggle_votes` に残る（hot で見るたびに最新の値へ上書きされる）。次に見直すときは
`data/articles/` だけで帯ごとの件数を出せる。しきい値で落ちた投稿は残らないので、その件数は API で取り直す。

### タイトルの除外（kaggle-discussions）

`exclude.title_matches` で運営への要望・不具合・お礼・お祝いを落とす。採用前に上の 2,249件に当て、
除外される投稿のうち技術・知見の共有を誤って落とすもの（誤爆）を全件目視で数えた。

| パターン | 除外（全体） | 誤爆 | 除外（10票以上） | 取り込み済み46件から |
|---|---:|---:|---:|---:|
| `\brequest(s\|ed\|ing)?\b` | 59 | 0 | 3 | 2 |
| `\bstuck in\b` | 29 | 0 | 3 | 2 |
| `\bpetition` | 1 | 0 | 1 | 1 |
| `\bextend` | 3 | 0 | 1 | 1 |
| `\bcongratulations?\b` | 4 | 0 | 2 | 0 |
| `\bthank` | 12 | 1 | 0 | 0 |
| 合計（重なりを除く） | 107 | 1 | 9 | 5 |

- 語の境界（`\b`）が要る。`Petition` は `competition` に当たり（102件）、`Request` は `request_id` を扱う技術投稿に当たる
- `stuck` 単独は「Stuck at 0.18: What 1,350 Agent Evaluations Taught Me」「Open problems we are stuck on」など技術投稿3件に当たるため、
  `stuck in`（stuck in Queue / PENDING）に絞った。「…last submission stuck for 5 days」のような言い方は残る
- `thank` の誤爆1件は大会の締めくくりの要約（「Data Golf 2026 Closing Summary: Thank you, and where to find everything」、1票）
- 取り込み済みの5件は `prune` を走らせるまで残る

### Kaggle Blog

最新の投稿は 2026-06-09 で、2026-11-14 に収集を始めてから新着は0件（API で取れる Blog は全部で23件、すべて取り込み済み）。
1回1リクエストで失敗も無いので残す。**2027-03 に見直し、それまで新着0件なら外す。**

### 入れていないもの

- Notebook（`kernels.KernelsApiService/ListKernels` の HOTNESS）: 提出用ノート・授業課題が多くノイズ過多
- Reddit r/kaggle: 宣伝・BAN の愚痴・募集が主体で Kaggle 上の話題を反映しない。UA 次第で 403 / 429
- Kaggle 公式 Bluesky: 2026-07-08 以降更新が無い
