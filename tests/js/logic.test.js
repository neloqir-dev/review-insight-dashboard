const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Logic = require("../../docs/logic.js");

const dir = path.join(__dirname, "../../docs/data");
const meta = JSON.parse(fs.readFileSync(path.join(dir, "summary.json"), "utf8"));
const rules = Logic.toRules(meta);
const all = () => Logic.toReviews(fs.readFileSync(path.join(dir, "classified.csv"), "utf8"), rules.names);
const F = (over) => Object.assign(Logic.emptyFilters(), over);
const REF = Logic.latestDate(all());

test("分類の欄を、名前の中の「・」とまちがえずに切り分ける", () => {
  const names = rules.names;
  assert.deepEqual(Logic.splitCategories("配送・到着・品質・不良", names), ["配送・到着", "品質・不良"]);
  assert.deepEqual(Logic.splitCategories("配送・到着", names), ["配送・到着"]);
  assert.deepEqual(Logic.splitCategories("梱包・サイズ・量", names), ["梱包", "サイズ・量"]);
  assert.deepEqual(Logic.splitCategories("その他", names), ["その他"]);
});

test("画面の分け方は、分類のプログラムが出した結果と、すべての口コミで一致する", () => {
  for (const review of all()) {
    assert.deepEqual(Logic.categoriesOf(rules, review.text), review.categories, review.text);
    assert.equal(Logic.isComplaint(rules, review.rating, review.text), review.complaint, review.text);
  }
});

test("画面の集計は、分類のプログラムが出した数と一致する", () => {
  const s = Logic.summary(all());
  assert.deepEqual([s.total, s.complaints, s.average], [meta.total, meta.complaints, meta.average_rating]);
  const table = Logic.categoryTable(all(), rules.names, null);
  const expected = Object.fromEntries(meta.by_category);
  for (const row of table) assert.equal(row.bad, expected[row.name] || 0, row.name);
  const recent = Logic.scope(all(), F({ period: 30 }), REF);
  assert.deepEqual([recent.length, recent.filter((r) => r.complaint).length], [meta.recent_total, meta.recent_complaints]);
});

test("不満の種類の表は、不満の多い順。「その他」は最後で、順位を付けない", () => {
  const table = Logic.categoryTable(all(), rules.names, null);
  const ranked = table.filter((r) => r.rank !== null);
  assert.deepEqual(ranked.map((r) => r.bad), ranked.map((r) => r.bad).slice().sort((a, b) => b - a));
  assert.equal(table.at(-1).name, "その他");
  assert.equal(table.at(-1).rank, null);
  assert.ok(table[0].sample && table[0].sample.complaint && table[0].sample.categories.includes(table[0].name));
});

test("前の期間からの増減は、分類のプログラムが見つけた「増えている種類」と合う", () => {
  const filters = F({ period: 30 });
  const table = Logic.categoryTable(Logic.scope(all(), filters, REF), rules.names, Logic.previousScope(all(), filters, REF));
  for (const trend of meta.rising) {
    const row = table.find((r) => r.name === trend.category);
    assert.deepEqual([row.bad, row.before, row.change], [trend.recent, trend.previous, trend.recent - trend.previous]);
  }
  assert.equal(Logic.previousScope(all(), F({}), REF), null); // 全期間のときは、比べる相手がない
});

test("当たった言葉の場所を、全角・半角のゆれがあっても元の文の位置で返す", () => {
  const parts = Logic.segments(rules, "ダンボールがつぶれ、ｻｲｽﾞも違う。");
  assert.deepEqual(parts.filter((p) => p.hit).map((p) => [p.text, p.category]), [["ダンボール", "梱包"], ["つぶれ", "梱包"], ["ｻｲｽﾞ", "サイズ・量"]]);
  assert.equal(parts.map((p) => p.text).join(""), "ダンボールがつぶれ、ｻｲｽﾞも違う。"); // 元の文を1文字も落とさない
  assert.deepEqual(Logic.segments(rules, "とても良かったです。").map((p) => p.hit), [false]);
  assert.deepEqual(Logic.segments(rules, "梱包も配送も問題なし", ["梱包"]).filter((p) => p.hit).map((p) => p.text), ["梱包"]);
});

test("星のない口コミは、不満の言葉が含まれていれば不満として数える", () => {
  assert.equal(Logic.isComplaint(rules, null, "二度と買いません"), true);
  assert.equal(Logic.isComplaint(rules, null, "とても良かった"), false);
  assert.equal(Logic.isComplaint(rules, 3, "とても良かった"), true);
  assert.equal(Logic.isComplaint(rules, 4, "最悪"), false);
});

test("しぼり込み(商品、期間、星、良い・不満、種類、言葉)", () => {
  const reviews = all();
  const product = Logic.products(reviews)[0];
  assert.ok(Logic.filterReviews(reviews, F({ product }), REF).every((r) => r.product === product));
  assert.ok(Logic.filterReviews(reviews, F({ stars: [1, 2] }), REF).every((r) => r.rating <= 2));
  assert.ok(Logic.filterReviews(reviews, F({ sentiment: "good" }), REF).every((r) => !r.complaint));
  assert.ok(Logic.filterReviews(reviews, F({ category: "梱包" }), REF).every((r) => r.categories.includes("梱包")));
  assert.ok(Logic.filterReviews(reviews, F({ q: "梱包" }), REF).every((r) => r.text.includes("梱包")));
  assert.equal(Logic.filterReviews(reviews, F({ period: 30 }), REF).length, meta.recent_total);
  // 種類の札の件数は、種類のしぼり込みだけを外して数える
  const base = Logic.filterReviews(reviews, F({ sentiment: "bad", category: "梱包" }), REF, "category");
  assert.equal(base.length, meta.complaints);
});

test("月ごとの推移。種類を選ぶと、その種類の不満だけを数える", () => {
  const months = Logic.monthly(all(), "");
  assert.equal(months.reduce((s, m) => s + m.total, 0), meta.total);
  assert.equal(months.reduce((s, m) => s + m.bad, 0), meta.complaints);
  assert.deepEqual(months.map((m) => m.month), months.map((m) => m.month).slice().sort());
  const one = Logic.monthly(all(), "梱包");
  assert.equal(one.reduce((s, m) => s + m.bad, 0), Object.fromEntries(meta.by_category)["梱包"]);
});

test("並べ方と、ページ送り", () => {
  const reviews = all();
  const low = Logic.sortReviews(reviews, "low");
  assert.ok(low[0].rating <= low.at(-1).rating);
  assert.ok(Logic.sortReviews(reviews, "newest")[0].date >= Logic.sortReviews(reviews, "newest").at(-1).date);
  const page = Logic.paginate(reviews, 99, 20);
  assert.deepEqual([page.page, page.to, page.total], [page.pages, reviews.length, reviews.length]);
});

test("画面が使う部品が、ページにそろっている", () => {
  const html = fs.readFileSync(path.join(__dirname, "../../docs/index.html"), "utf8");
  const js = fs.readFileSync(path.join(__dirname, "../../docs/app.js"), "utf8");
  for (const m of js.matchAll(/\$\("([a-z-]+)"\)/g)) assert.ok(html.includes(`id="${m[1]}"`), m[1]);
});
