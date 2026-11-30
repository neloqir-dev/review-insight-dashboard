// 画面とテストの両方から使う、集計と判断の部分。
// 分類の決まり(どの言葉でどの分類に入れるか)は、分類のプログラム(rules.py)と同じにしてある。
// ブラウザでは window.ReviewLogic、Node.js では require で読み込む。
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.ReviewLogic = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  var OTHER = "その他";
  var DAY = 24 * 60 * 60 * 1000;

  function parseCsv(text) {
    var rows = [], row = [], field = "", quoted = false;
    for (var i = 0; i < text.length; i++) {
      var c = text[i];
      if (quoted) {
        if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
        else if (c === '"') { quoted = false; }
        else { field += c; }
      } else if (c === '"') {
        quoted = true;
      } else if (c === ",") {
        row.push(field); field = "";
      } else if (c === "\n" || c === "\r") {
        if (c === "\r" && text[i + 1] === "\n") i++;
        row.push(field); field = "";
        if (row.length > 1 || row[0] !== "") rows.push(row);
        row = [];
      } else {
        field += c;
      }
    }
    if (field !== "" || row.length) { row.push(field); rows.push(row); }
    return rows;
  }

  // 分類の欄は「・」でつないで書かれているが、「配送・到着」のように名前の中にも「・」がある。
  // そのため、分類の名前の一覧と照らし合わせて切り分ける。
  function splitCategories(text, names) {
    var ordered = names.slice().sort(function (x, y) { return y.length - x.length; });
    var rest = text, found = [];
    while (rest) {
      var hit = null;
      for (var i = 0; i < ordered.length; i++) {
        if (rest.indexOf(ordered[i]) === 0) { hit = ordered[i]; break; }
      }
      if (!hit) return found.length ? found.concat([rest]) : [rest];
      found.push(hit);
      rest = rest.slice(hit.length).replace(/^・/, "");
    }
    return found.length ? found : [OTHER];
  }

  function toReviews(text, names) {
    var rows = parseCsv(text.replace(/^﻿/, ""));
    var head = rows.shift() || [];
    return rows.map(function (r, index) {
      var item = {};
      head.forEach(function (name, i) { item[name] = r[i] || ""; });
      return {
        id: index,
        date: item["日付"],
        product: item["商品名"],
        rating: item["評価"] === "" ? null : Number(item["評価"]),
        complaint: item["判定"] === "不満",
        categories: splitCategories(item["分類"], names || []),
        text: item["本文"]
      };
    });
  }

  function normalize(text) { return String(text || "").normalize("NFKC").trim(); }

  // ---------- 分類の決まり(rules.py と同じ) ----------
  function isComplaint(rules, rating, text) {
    if (rating !== null && rating !== undefined) return rating <= rules.complaintMaxRating;
    var n = normalize(text);
    return rules.negativeWords.some(function (word) { return n.indexOf(word) !== -1; });
  }

  function categoriesOf(rules, text) {
    var n = normalize(text);
    var found = rules.categories.filter(function (c) {
      return c.keywords.some(function (k) { return n.indexOf(k) !== -1; });
    }).map(function (c) { return c.name; });
    return found.length ? found : [OTHER];
  }

  // 本文のどこが、分類の言葉に当たったか。[開始, 終了, 分類の名前] の一覧を、重なりをまとめて返す。
  // 全角・半角のゆれをそろえてから探すので、元の文字の位置に戻す対応表を作っている。
  function matches(rules, text, only) {
    var source = String(text || "");
    var norm = "", starts = [], ends = [];
    for (var i = 0; i < source.length;) {
      // 半角カナの濁点・半濁点(ｽﾞ → ズ)は、前の文字とまとめてからそろえる
      var chunk = source[i], next = i + 1;
      while (next < source.length && /[\uFF9E\uFF9F\u3099\u309A]/.test(source[next])) chunk += source[next++];
      var piece = chunk.normalize("NFKC");
      for (var j = 0; j < piece.length; j++) { norm += piece[j]; starts.push(i); ends.push(next); }
      i = next;
    }
    var found = [];
    rules.categories.forEach(function (category) {
      if (only && only.indexOf(category.name) === -1) return;
      category.keywords.forEach(function (keyword) {
        var from = 0, at;
        while (keyword && (at = norm.indexOf(keyword, from)) !== -1) {
          found.push([starts[at], ends[at + keyword.length - 1], category.name]);
          from = at + keyword.length;
        }
      });
    });
    found.sort(function (a, b) { return a[0] - b[0] || b[1] - a[1]; });
    var merged = [];
    found.forEach(function (range) {
      var last = merged[merged.length - 1];
      if (last && range[0] < last[1]) { last[1] = Math.max(last[1], range[1]); }
      else merged.push(range.slice());
    });
    return merged;
  }

  // 本文を、当たった所とそうでない所に分ける(画面で、当たった所に印を付けるため)
  function segments(rules, text, only) {
    var source = String(text || ""), out = [], at = 0;
    matches(rules, source, only).forEach(function (range) {
      if (range[0] > at) out.push({ text: source.slice(at, range[0]), hit: false });
      out.push({ text: source.slice(range[0], range[1]), hit: true, category: range[2] });
      at = range[1];
    });
    if (at < source.length) out.push({ text: source.slice(at), hit: false });
    return out;
  }

  // ---------- しぼり込み ----------
  function toTime(date) { return Date.parse(date + "T00:00:00Z"); }

  // period は日数(0 はすべて)。reference は、いちばん新しい口コミの日付
  function inPeriod(review, period, reference) {
    return !period || toTime(review.date) > toTime(reference) - period * DAY;
  }

  function emptyFilters() { return { product: "", period: 0, stars: [], sentiment: "all", category: "", q: "" }; }

  function passes(review, filters, reference, skip) {
    if (skip !== "product" && filters.product && review.product !== filters.product) return false;
    if (skip !== "period" && !inPeriod(review, filters.period, reference)) return false;
    if (skip !== "stars" && filters.stars.length && filters.stars.indexOf(review.rating) === -1) return false;
    if (skip !== "sentiment" && filters.sentiment === "bad" && !review.complaint) return false;
    if (skip !== "sentiment" && filters.sentiment === "good" && review.complaint) return false;
    if (skip !== "category" && filters.category && review.categories.indexOf(filters.category) === -1) return false;
    if (skip !== "q" && filters.q.trim() && normalize(review.text).toLowerCase().indexOf(normalize(filters.q).toLowerCase()) === -1) return false;
    return true;
  }

  function filterReviews(reviews, filters, reference, skip) {
    return reviews.filter(function (r) { return passes(r, filters, reference, skip); });
  }

  // 商品と期間だけでしぼった「集計の対象」。上のまとめと表は、これをもとに作る
  function scope(reviews, filters, reference) {
    return reviews.filter(function (r) {
      return (!filters.product || r.product === filters.product) && inPeriod(r, filters.period, reference);
    });
  }

  // ---------- 集計 ----------
  function percent(part, whole) { return whole ? Math.round(part / whole * 100) : 0; }

  function summary(reviews) {
    var rated = reviews.filter(function (r) { return r.rating !== null; });
    var sum = rated.reduce(function (s, r) { return s + r.rating; }, 0);
    var stars = [5, 4, 3, 2, 1].map(function (star) {
      var count = rated.filter(function (r) { return r.rating === star; }).length;
      return { star: star, count: count, percent: percent(count, rated.length) };
    });
    var complaints = reviews.filter(function (r) { return r.complaint; }).length;
    return {
      total: reviews.length,
      rated: rated.length,
      average: rated.length ? Math.round(sum / rated.length * 10) / 10 : null,
      stars: stars,
      complaints: complaints,
      complaintPercent: percent(complaints, reviews.length)
    };
  }

  // 分類ごとの表。previous は、1つ前の同じ長さの期間の口コミ(増減を出すため。なければ null)
  function categoryTable(reviews, names, previous) {
    var totalBad = reviews.filter(function (r) { return r.complaint; }).length;
    var rows = names.map(function (name) {
      var own = reviews.filter(function (r) { return r.categories.indexOf(name) !== -1; });
      var bad = own.filter(function (r) { return r.complaint; });
      var latest = bad.slice().sort(function (a, b) { return a.date < b.date ? 1 : a.date > b.date ? -1 : b.id - a.id; })[0] || null;
      var before = previous ? previous.filter(function (r) { return r.complaint && r.categories.indexOf(name) !== -1; }).length : null;
      return {
        name: name, bad: bad.length, good: own.length - bad.length,
        share: percent(bad.length, totalBad), sample: latest,
        before: before, change: before === null ? null : bad.length - before
      };
    });
    // 不満の多い順。「その他」は、数にかかわらず最後に置く
    rows.sort(function (a, b) { return (a.name === OTHER) - (b.name === OTHER) || b.bad - a.bad || b.good - a.good; });
    var rank = 0, used = {};
    rows.forEach(function (row) {
      row.rank = row.name === OTHER ? null : ++rank;
      // 「いちばん新しい不満の声」が、上の行と同じ口コミにならないようにする(ほかにあれば、次に新しいものを出す)
      var own = reviews.filter(function (r) { return r.complaint && r.categories.indexOf(row.name) !== -1; })
        .sort(function (a, b) { return a.date < b.date ? 1 : a.date > b.date ? -1 : b.id - a.id; });
      var fresh = own.filter(function (r) { return !used[r.id]; })[0];
      if (fresh) row.sample = fresh;
      if (row.sample) used[row.sample.id] = true;
    });
    return rows;
  }

  // 1つ前の、同じ長さの期間の口コミ(期間が「すべて」のときは null)
  function previousScope(reviews, filters, reference) {
    if (!filters.period) return null;
    var end = toTime(reference) - filters.period * DAY, start = end - filters.period * DAY;
    return reviews.filter(function (r) {
      var t = toTime(r.date);
      return (!filters.product || r.product === filters.product) && t > start && t <= end;
    });
  }

  // 月ごとの、件数・不満の件数・星の平均
  function monthly(reviews, category) {
    var months = {};
    reviews.forEach(function (r) {
      var key = r.date.slice(0, 7);
      var m = months[key] || (months[key] = { month: key, total: 0, bad: 0, sum: 0, rated: 0 });
      m.total++;
      if (r.complaint && (!category || r.categories.indexOf(category) !== -1)) m.bad++;
      if (r.rating !== null) { m.sum += r.rating; m.rated++; }
    });
    return Object.keys(months).sort().map(function (key) {
      var m = months[key];
      return { month: key, total: m.total, bad: m.bad, average: m.rated ? Math.round(m.sum / m.rated * 10) / 10 : null };
    });
  }

  var SORTS = {
    newest: function (a, b) { return (a.date < b.date ? 1 : a.date > b.date ? -1 : 0) || b.id - a.id; },
    low: function (a, b) { return (a.rating === null) - (b.rating === null) || a.rating - b.rating || SORTS.newest(a, b); },
    high: function (a, b) { return (a.rating === null) - (b.rating === null) || b.rating - a.rating || SORTS.newest(a, b); }
  };
  function sortReviews(reviews, key) { return reviews.slice().sort(SORTS[key] || SORTS.newest); }

  function paginate(items, page, size) {
    var pages = Math.max(1, Math.ceil(items.length / size));
    var current = Math.min(Math.max(1, page), pages);
    var start = (current - 1) * size;
    return { items: items.slice(start, start + size), page: current, pages: pages,
      from: items.length ? start + 1 : 0, to: Math.min(start + size, items.length), total: items.length };
  }

  function products(reviews) {
    var seen = {};
    reviews.forEach(function (r) { if (r.product) seen[r.product] = true; });
    return Object.keys(seen).sort(function (a, b) { return a.localeCompare(b, "ja"); });
  }

  function latestDate(reviews) {
    return reviews.reduce(function (max, r) { return r.date > max ? r.date : max; }, "");
  }
  function earliestDate(reviews) {
    return reviews.reduce(function (min, r) { return !min || r.date < min ? r.date : min; }, "");
  }

  // summary.json の決まりを、画面で使う形に直す
  function toRules(data) {
    return {
      categories: (data.rules || []).map(function (c) { return { name: c.name, keywords: c.keywords.map(normalize) }; }),
      negativeWords: (data.negative_words || []).map(normalize),
      complaintMaxRating: data.complaint_max_rating || 3,
      names: data.categories || []
    };
  }

  return {
    OTHER: OTHER,
    toReviews: toReviews, splitCategories: splitCategories, toRules: toRules, normalize: normalize,
    isComplaint: isComplaint, categoriesOf: categoriesOf, matches: matches, segments: segments,
    emptyFilters: emptyFilters, filterReviews: filterReviews, scope: scope, previousScope: previousScope,
    summary: summary, categoryTable: categoryTable, monthly: monthly,
    sortReviews: sortReviews, paginate: paginate, products: products,
    latestDate: latestDate, earliestDate: earliestDate, percent: percent
  };
});
