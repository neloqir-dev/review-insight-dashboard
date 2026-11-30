// 一覧画面:data/classified.csv(分類した口コミ)と data/summary.json(分け方の決まり)を読み込んで表示する。
// 集計と判断は logic.js にあり、ここは表示と操作だけを受け持つ。
(function () {
  "use strict";
  var Logic = window.ReviewLogic;

  var state = {
    reviews: [], rules: null, meta: {}, reference: "",
    filters: Logic.emptyFilters(), sort: "newest", size: 10, page: 1,
    open: {}, chart: null, tryRating: 2
  };
  state.filters.sentiment = "bad";

  function $(id) { return document.getElementById(id); }
  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }
  function pressed(nodes, test) {
    Array.prototype.forEach.call(nodes, function (node) { node.setAttribute("aria-pressed", String(test(node))); });
  }
  function shortDate(iso) { var p = iso.split("-"); return p[0] + "/" + Number(p[1]) + "/" + Number(p[2]); }
  function starsText(n) { return n === null ? "星なし" : "★".repeat(n) + "☆".repeat(5 - n); }
  function periodLabel() { return state.filters.period ? "直近" + state.filters.period + "日" : "全期間"; }

  // 当たった言葉に印を付けながら、本文を入れる
  function fillMarked(node, text, only) {
    node.textContent = "";
    Logic.segments(state.rules, text, only).forEach(function (part) {
      if (!part.hit) { node.appendChild(document.createTextNode(part.text)); return; }
      var mark = el("mark", "", part.text);
      mark.title = "「" + part.category + "」の言葉";
      node.appendChild(mark);
    });
  }

  // ---------- 全体のまとめ ----------
  function renderOverview(scoped) {
    var s = Logic.summary(scoped);
    $("average").textContent = s.average === null ? "–" : s.average.toFixed(1);
    $("score-count").textContent = s.total.toLocaleString("ja-JP") + "件の口コミ(" + periodLabel() + ")";
    $("bad-count").textContent = s.complaints.toLocaleString("ja-JP") + "件";
    $("bad-percent").textContent = "全体の " + s.complaintPercent + "%";

    var list = $("star-bars");
    list.textContent = "";
    s.stars.forEach(function (row) {
      var li = el("li");
      var button = el("button", "star-bar" + (row.star <= state.rules.complaintMaxRating ? " is-bad" : ""));
      button.type = "button";
      button.setAttribute("aria-pressed", String(state.filters.stars.indexOf(row.star) !== -1));
      button.setAttribute("aria-label", "星" + row.star + " " + row.count + "件、" + row.percent + "パーセント。押すと、この星だけにしぼります");
      button.appendChild(el("span", "star-name", "★" + row.star));
      var track = el("span", "track");
      var fill = el("span", "fill");
      fill.style.width = row.percent + "%";
      track.appendChild(fill);
      button.appendChild(track);
      button.appendChild(el("span", "star-count", row.count + "件"));
      button.appendChild(el("span", "star-percent", row.percent + "%"));
      button.addEventListener("click", function () {
        // 星の棒で選ぶときは、良い・不満のしぼり込みを外す(星5を押して0件、とならないように)
        var only = state.filters.stars.length === 1 && state.filters.stars[0] === row.star;
        state.filters.stars = only ? [] : [row.star];
        if (!only) state.filters.sentiment = "all";
        state.page = 1;
        update();
        $("voices-title").scrollIntoView({ block: "start", behavior: "smooth" });
      });
      li.appendChild(button);
      list.appendChild(li);
    });
  }

  function renderTerms(scoped) {
    var terms = $("terms");
    terms.textContent = "";
    var first = Logic.earliestDate(scoped), last = Logic.latestDate(scoped);
    [
      ["対象", scoped.length.toLocaleString("ja-JP") + "件" + (state.filters.product ? "(" + state.filters.product + ")" : "(すべての商品)")],
      ["期間", scoped.length ? shortDate(first) + " 〜 " + shortDate(last) : "—"],
      ["不満の決め方", "星" + state.rules.complaintMaxRating + "以下を不満として数える"],
      ["種類の決め方", "決めた言葉が含まれているかで分ける(AIは使っていません)"]
    ].forEach(function (item) {
      var div = el("div");
      div.appendChild(el("dt", "", item[0]));
      div.appendChild(el("dd", "", item[1]));
      terms.appendChild(div);
    });
  }

  // 全体の傾向の文は、分類のプログラムが全体について作ったもの。商品や期間でしぼっているときは出さない
  function renderDigest() {
    var list = $("digest");
    list.textContent = "";
    var whole = !state.filters.product && !state.filters.period;
    list.hidden = !whole || !(state.meta.sentences || []).length;
    if (list.hidden) return;
    state.meta.sentences.forEach(function (sentence) { list.appendChild(el("li", "", sentence)); });
  }

  // ---------- 不満の種類の表 ----------
  function renderCategories(scoped) {
    var previous = Logic.previousScope(state.reviews, state.filters, state.reference);
    var rows = Logic.categoryTable(scoped, state.rules.names, previous);
    var max = Math.max.apply(null, rows.map(function (r) { return r.bad; }).concat([1]));
    $("change-head").textContent = previous ? "前の" + state.filters.period + "日から" : "増減";
    var body = $("cat-rows");
    body.textContent = "";
    rows.forEach(function (row) {
      var tr = el("tr", "cat" + (state.filters.category === row.name ? " is-selected" : "") + (row.name === Logic.OTHER ? " is-other" : ""));
      tr.appendChild(el("td", "rank", row.rank === null ? "—" : String(row.rank)));
      var th = el("th");
      th.scope = "row";
      var button = el("button", "cat-name", row.name);
      button.type = "button";
      button.setAttribute("aria-pressed", String(state.filters.category === row.name));
      button.addEventListener("click", function () {
        state.filters.category = state.filters.category === row.name ? "" : row.name;
        state.page = 1;
        update();
        if (state.filters.category) $("voices-title").scrollIntoView({ block: "start", behavior: "smooth" });
      });
      th.appendChild(button);
      if (row.name === Logic.OTHER) th.appendChild(el("small", "", "どの言葉にも当たらなかった口コミ"));
      tr.appendChild(th);
      tr.appendChild(el("td", "num bad", row.bad + "件"));
      var barCell = el("td", "bar-col");
      var bar = el("span", "bar");
      var track = el("span", "track");
      var fill = el("span", "fill");
      fill.style.width = (row.bad / max * 100) + "%";
      track.appendChild(fill);
      bar.appendChild(track);
      bar.appendChild(el("span", "share", row.share + "%"));
      barCell.appendChild(bar);
      tr.appendChild(barCell);
      tr.appendChild(el("td", "num good", row.good + "件"));
      var change = el("td", "num change");
      if (row.change === null) change.textContent = "—";
      else if (row.change === 0) change.textContent = "変わらず";
      else {
        change.classList.add(row.change > 0 ? "is-up" : "is-down");
        change.appendChild(el("span", "arrow", row.change > 0 ? "▲" : "▼"));
        change.appendChild(document.createTextNode(Math.abs(row.change) + "件"));
        change.setAttribute("aria-label", (row.change > 0 ? "増えた " : "減った ") + Math.abs(row.change) + "件(前は" + row.before + "件)");
      }
      tr.appendChild(change);
      var sample = el("td", "sample-col");
      if (row.sample) fillMarked(sample, row.sample.text, row.name === Logic.OTHER ? [] : [row.name]);
      else sample.textContent = "—";
      tr.appendChild(sample);
      body.appendChild(tr);
    });
  }

  // ---------- 月ごとの推移 ----------
  function renderTrend(scoped) {
    var category = state.filters.category;
    var months = Logic.monthly(scoped, category);
    $("trend-note").textContent = (category ? "「" + category + "」の不満の件数" : "不満の件数") + "(棒)と、星の平均(線)です。";

    var table = $("month-table");
    table.textContent = "";
    var head = el("tr");
    head.appendChild(el("th", "", "月")).scope = "row";
    var bad = el("tr");
    bad.appendChild(el("th", "", "不満")).scope = "row";
    var avg = el("tr");
    avg.appendChild(el("th", "", "星の平均")).scope = "row";
    months.forEach(function (m, i) {
      head.appendChild(el("th", "num", Number(m.month.slice(5)) + "月")).scope = "col";
      var cell = el("td", "num", m.bad + "件");
      if (i > 0 && m.bad !== months[i - 1].bad) {
        var up = m.bad > months[i - 1].bad;
        cell.appendChild(el("small", up ? "is-up" : "is-down", (up ? "▲" : "▼") + Math.abs(m.bad - months[i - 1].bad)));
      }
      bad.appendChild(cell);
      avg.appendChild(el("td", "num", m.average === null ? "—" : m.average.toFixed(1)));
    });
    table.appendChild(head);
    table.appendChild(bad);
    table.appendChild(avg);

    if (state.chart) { state.chart.destroy(); state.chart = null; }
    var canvas = $("chart-month");
    canvas.setAttribute("aria-label", "月ごとの不満の件数と星の平均。数は、下の表と同じです。");
    if (!window.Chart || !months.length) return;
    var css = getComputedStyle(document.documentElement);
    var ink = css.getPropertyValue("--ink").trim(), badColor = css.getPropertyValue("--bad").trim();
    var muted = css.getPropertyValue("--muted").trim(), line = css.getPropertyValue("--line").trim();
    state.chart = new Chart(canvas, {
      data: {
        labels: months.map(function (m) { return Number(m.month.slice(5)) + "月"; }),
        datasets: [
          { type: "bar", label: "不満の件数", data: months.map(function (m) { return m.bad; }), backgroundColor: badColor, yAxisID: "y", maxBarThickness: 44, order: 2 },
          { type: "line", label: "星の平均", data: months.map(function (m) { return m.average; }), borderColor: ink, backgroundColor: "#fff",
            borderWidth: 2, pointRadius: 4, pointBorderWidth: 2, yAxisID: "y2", order: 1 }
        ]
      },
      options: {
        responsive: true, maintainAspectRatio: false, animation: false,
        interaction: { mode: "index", intersect: false },
        plugins: { legend: { position: "bottom", labels: { color: ink, boxWidth: 14, font: { size: 12 } } } },
        scales: {
          x: { grid: { display: false }, border: { color: line }, ticks: { color: muted } },
          y: { beginAtZero: true, grace: "10%", grid: { color: line }, border: { display: false },
               ticks: { color: muted, precision: 0, maxTicksLimit: 5 }, title: { display: true, text: "件", color: muted } },
          y2: { position: "right", min: 1, max: 5, grid: { display: false }, border: { display: false },
                ticks: { color: muted, stepSize: 1 }, title: { display: true, text: "星", color: muted } }
        }
      }
    });
  }

  // ---------- 口コミの一覧 ----------
  function renderFilters(scoped) {
    pressed($("sentiment").children, function (b) { return b.dataset.sentiment === state.filters.sentiment; });

    var stars = $("star-chips");
    stars.textContent = "";
    [5, 4, 3, 2, 1].forEach(function (star) {
      var b = el("button", "chip", "★" + star);
      b.type = "button";
      b.setAttribute("aria-pressed", String(state.filters.stars.indexOf(star) !== -1));
      b.setAttribute("aria-label", "星" + star + "でしぼる");
      b.addEventListener("click", function () {
        var i = state.filters.stars.indexOf(star);
        if (i === -1) state.filters.stars.push(star); else state.filters.stars.splice(i, 1);
        state.page = 1;
        update();
      });
      stars.appendChild(b);
    });

    // 種類の札の件数は、種類以外のしぼり込みをかけた状態で数える
    var base = Logic.filterReviews(state.reviews, state.filters, state.reference, "category");
    var cats = $("cat-chips");
    cats.textContent = "";
    var all = el("button", "chip", "すべての種類");
    all.type = "button";
    all.setAttribute("aria-pressed", String(!state.filters.category));
    all.addEventListener("click", function () { state.filters.category = ""; state.page = 1; update(); });
    cats.appendChild(all);
    state.rules.names.forEach(function (name) {
      var n = base.filter(function (r) { return r.categories.indexOf(name) !== -1; }).length;
      var b = el("button", "chip", name);
      b.type = "button";
      b.appendChild(el("span", "chip-count", String(n)));
      b.setAttribute("aria-pressed", String(state.filters.category === name));
      b.addEventListener("click", function () {
        state.filters.category = state.filters.category === name ? "" : name;
        state.page = 1;
        update();
      });
      cats.appendChild(b);
    });
  }

  function renderVoices() {
    var all = Logic.sortReviews(Logic.filterReviews(state.reviews, state.filters, state.reference), state.sort);
    var pageData = Logic.paginate(all, state.page, state.size);
    state.page = pageData.page;
    $("voices-count").textContent = all.length
      ? pageData.from + "〜" + pageData.to + "件 / 全" + all.length.toLocaleString("ja-JP") + "件"
      : "0件";

    var list = $("voice-list");
    list.textContent = "";
    pageData.items.forEach(function (review) {
      var li = el("li", "voice " + (review.complaint ? "is-bad" : "is-good"));
      var meta = el("p", "voice-meta");
      var stars = el("span", "voice-stars", starsText(review.rating));
      stars.setAttribute("aria-label", review.rating === null ? "星なし" : "星" + review.rating);
      meta.appendChild(stars);
      meta.appendChild(el("span", "voice-kind", review.complaint ? "不満" : "良い"));
      meta.appendChild(el("time", "", shortDate(review.date)));
      meta.appendChild(el("span", "voice-product", review.product));
      li.appendChild(meta);

      var body = el("p", "voice-text");
      var long = review.text.length > 120 && !state.open[review.id];
      fillMarked(body, long ? review.text.slice(0, 110) + "…" : review.text);
      li.appendChild(body);
      if (review.text.length > 120) {
        var more = el("button", "link", state.open[review.id] ? "たたむ" : "続きを読む");
        more.type = "button";
        more.addEventListener("click", function () { state.open[review.id] = !state.open[review.id]; renderVoices(); });
        li.appendChild(more);
      }

      var tags = el("p", "voice-tags");
      review.categories.forEach(function (name) {
        tags.appendChild(el("span", "tag" + (name === Logic.OTHER ? " tag-other" : ""), name));
      });
      li.appendChild(tags);
      list.appendChild(li);
    });
    $("empty").hidden = all.length > 0;

    var box = $("pager-buttons");
    box.textContent = "";
    $("pager").hidden = all.length === 0;
    $("size").value = String(state.size);
    if (pageData.pages <= 1) return;
    var add = function (label, page, current, disabled) {
      var b = el("button", current ? "is-current" : "", label);
      b.type = "button";
      b.disabled = !!disabled;
      if (current) b.setAttribute("aria-current", "page");
      b.addEventListener("click", function () { state.page = page; renderVoices(); $("voices-title").scrollIntoView({ block: "start" }); });
      box.appendChild(b);
    };
    add("前へ", pageData.page - 1, false, pageData.page === 1);
    // ページが多いときは、前後だけを出す
    var from = Math.max(1, pageData.page - 2), to = Math.min(pageData.pages, from + 4);
    from = Math.max(1, to - 4);
    for (var p = from; p <= to; p++) add(String(p), p, p === pageData.page);
    add("次へ", pageData.page + 1, false, pageData.page === pageData.pages);
  }

  function update() {
    var scoped = Logic.scope(state.reviews, state.filters, state.reference);
    pressed(document.querySelectorAll(".period button"), function (b) { return Number(b.dataset.period) === state.filters.period; });
    renderOverview(scoped);
    renderTerms(scoped);
    renderDigest();
    renderCategories(scoped);
    renderTrend(scoped);
    renderFilters(scoped);
    renderVoices();
  }

  // ---------- 分け方をためす ----------
  function renderTry() {
    var text = $("try-text").value;
    var stars = $("try-stars");
    stars.textContent = "";
    [1, 2, 3, 4, 5].forEach(function (n) {
      var b = el("button", "chip", "★" + n);
      b.type = "button";
      b.setAttribute("aria-pressed", String(state.tryRating === n));
      b.addEventListener("click", function () { state.tryRating = n; renderTry(); });
      stars.appendChild(b);
    });
    var bad = Logic.isComplaint(state.rules, state.tryRating, text);
    var verdict = $("try-verdict");
    verdict.textContent = bad ? "不満として数えます" : "良い口コミとして数えます";
    verdict.className = "try-verdict " + (bad ? "is-bad" : "is-good");
    fillMarked($("try-marked"), text || "(口コミの文を入れてください)");
    var cats = $("try-cats");
    cats.textContent = "";
    Logic.categoriesOf(state.rules, text).forEach(function (name) {
      cats.appendChild(el("li", "tag" + (name === Logic.OTHER ? " tag-other" : ""), name));
    });
    $("try-hint").textContent = "星" + state.tryRating + "は、" + (bad ? "星" + state.rules.complaintMaxRating + "以下なので不満です。" : "星" + (state.rules.complaintMaxRating + 1) + "以上なので良い口コミです。") +
      "印の付いた言葉が、種類を決めた言葉です。";
  }

  function renderRules() {
    var list = $("rules-list");
    list.textContent = "";
    state.rules.categories.forEach(function (c) {
      var div = el("div");
      div.appendChild(el("dt", "", c.name));
      div.appendChild(el("dd", "", c.keywords.join("、")));
      list.appendChild(div);
    });
  }

  function bind() {
    $("product").addEventListener("change", function (event) { state.filters.product = event.target.value; state.page = 1; update(); });
    Array.prototype.forEach.call(document.querySelectorAll(".period button"), function (b) {
      b.addEventListener("click", function () { state.filters.period = Number(b.dataset.period); state.page = 1; update(); });
    });
    Array.prototype.forEach.call($("sentiment").children, function (b) {
      b.addEventListener("click", function () { state.filters.sentiment = b.dataset.sentiment; state.page = 1; update(); });
    });
    $("search").addEventListener("input", function (event) { state.filters.q = event.target.value; state.page = 1; renderFilters(); renderVoices(); });
    $("sort").addEventListener("change", function (event) { state.sort = event.target.value; state.page = 1; renderVoices(); });
    $("size").addEventListener("change", function (event) { state.size = Number(event.target.value); state.page = 1; renderVoices(); });
    $("try-text").addEventListener("input", renderTry);
  }

  Promise.all([
    fetch("data/summary.json", { cache: "no-cache" }).then(function (r) { return r.ok ? r.json() : {}; }),
    fetch("data/classified.csv", { cache: "no-cache" }).then(function (r) {
      if (r.status === 404) return "";
      if (!r.ok) throw new Error("classified.csv: " + r.status);
      return r.text();
    })
  ]).then(function (results) {
    state.meta = results[0] || {};
    state.rules = Logic.toRules(state.meta);
    state.reviews = Logic.toReviews(results[1], state.rules.names);
    if (!state.reviews.length) { $("updated").textContent = ""; $("no-data").hidden = false; return; }
    state.reference = Logic.latestDate(state.reviews);
    $("updated").textContent = state.meta.generated_at ? "集計した日時 " + state.meta.generated_at : "";
    $("sample-banner").hidden = state.meta.mode !== "sample";
    Logic.products(state.reviews).forEach(function (name) {
      var option = el("option", "", name);
      option.value = name;
      $("product").appendChild(option);
    });
    $("content").hidden = false;
    bind();
    renderRules();
    renderTry();
    update();
  }).catch(function (error) {
    console.error(error);
    $("updated").textContent = "";
    $("load-error").hidden = false;
  });
})();
