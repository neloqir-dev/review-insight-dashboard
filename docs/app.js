// ダッシュボード:data/classified.csv(分類済みの口コミ)と data/summary.json を読み込んで表示する
(function () {
  "use strict";

  var VOICES_STEP = 5;
  // 種類ごとの色(色覚の違いがあっても見分けやすい組み合わせ)。最後は「その他」用
  var PALETTE = ["#0072b2", "#e69f00", "#009e73", "#cc79a7", "#d55e00", "#56b4e9", "#7a5195", "#8a8f8c"];

  var state = {
    reviews: [], categories: [], threshold: 3, product: "", months: 6,
    category: "", voicesShown: VOICES_STEP, charts: {}
  };

  function parseCsv(text) {
    var rows = [];
    var row = [];
    var field = "";
    var quoted = false;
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

  function toReviews(text) {
    var rows = parseCsv(text.replace(/^﻿/, ""));
    var head = rows.shift() || [];
    return rows.map(function (r) {
      var item = {};
      head.forEach(function (name, i) { item[name] = r[i] || ""; });
      return {
        date: item["日付"],
        month: item["日付"].slice(0, 7),
        product: item["商品名"],
        rating: item["評価"] === "" ? null : Number(item["評価"]),
        complaint: item["判定"] === "不満",
        categories: item["分類"] ? item["分類"].split("・").reduce(mergeSplit, []) : [],
        text: item["本文"]
      };
    });
  }

  // 「配送・到着」のように名前に「・」を含む分類があるため、分類名の一覧と照らして元に戻す
  function mergeSplit(list, part) {
    var last = list[list.length - 1];
    if (last !== undefined && state.categories.indexOf(last) === -1) {
      list[list.length - 1] = last + "・" + part;
    } else {
      list.push(part);
    }
    return list;
  }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function color(name) {
    var index = state.categories.indexOf(name);
    if (index === -1 || index === state.categories.length - 1) return PALETTE[PALETTE.length - 1];
    return PALETTE[index % (PALETTE.length - 1)];
  }

  function css(name) { return getComputedStyle(document.documentElement).getPropertyValue(name).trim(); }

  function monthLabel(month) { var p = month.split("-"); return Number(p[1]) + "月"; }

  function addMonths(month, delta) {
    var p = month.split("-");
    var d = new Date(Date.UTC(Number(p[0]), Number(p[1]) - 1 + delta, 1));
    return d.getUTCFullYear() + "-" + String(d.getUTCMonth() + 1).padStart(2, "0");
  }

  function visibleReviews() {
    var latest = state.reviews.length ? state.reviews[state.reviews.length - 1].month : "";
    var from = state.months ? addMonths(latest, -(state.months - 1)) : "";
    return state.reviews.filter(function (r) {
      return (!state.product || r.product === state.product) && r.month >= from;
    });
  }

  function countByCategory(reviews) {
    var counts = {};
    state.categories.forEach(function (name) { counts[name] = 0; });
    reviews.forEach(function (r) {
      if (!r.complaint) return;
      r.categories.forEach(function (name) { if (name in counts) counts[name] += 1; });
    });
    return state.categories
      .map(function (name) { return { name: name, count: counts[name] }; })
      .filter(function (c) { return c.count > 0; })
      .sort(function (a, b) { return b.count - a.count; });
  }

  function replaceChart(key, canvasId, config, label) {
    if (state.charts[key]) state.charts[key].destroy();
    var canvas = document.getElementById(canvasId);
    canvas.setAttribute("aria-label", label);
    state.charts[key] = window.Chart ? new Chart(canvas, config) : null;
  }

  function axis(extra) {
    var base = { grid: { color: css("--line") }, border: { display: false }, ticks: { color: css("--muted"), font: { size: 11 } } };
    Object.keys(extra || {}).forEach(function (k) { base[k] = extra[k]; });
    return base;
  }

  function drawCategoryChart(counts) {
    replaceChart("category", "chart-category", {
      type: "bar",
      data: {
        labels: counts.map(function (c) { return c.name; }),
        datasets: [{
          data: counts.map(function (c) { return c.count; }),
          backgroundColor: counts.map(function (c) { return color(c.name); }),
          borderRadius: 4
        }]
      },
      options: {
        indexAxis: "y",
        responsive: true,
        maintainAspectRatio: false,
        animation: false,
        onClick: function (event, items) {
          if (items.length) { selectCategory(counts[items[0].index].name); }
        },
        plugins: {
          legend: { display: false },
          tooltip: { displayColors: false, callbacks: { label: function (item) { return item.raw + "件"; } } }
        },
        scales: {
          x: axis({ beginAtZero: true, ticks: { color: css("--muted"), precision: 0, font: { size: 11 } } }),
          y: axis({ grid: { display: false }, ticks: { color: css("--ink"), font: { size: 12 } } })
        }
      }
    }, "不満の種類ごとの件数。" + counts.map(function (c) { return c.name + " " + c.count + "件"; }).join("、"));
  }

  function drawRatingChart(reviews) {
    var counts = [5, 4, 3, 2, 1].map(function (star) {
      return reviews.filter(function (r) { return r.rating === star; }).length;
    });
    var accent = css("--accent");
    var muted = css("--out") || css("--muted");
    replaceChart("rating", "chart-rating", {
      type: "bar",
      data: {
        labels: ["★5", "★4", "★3", "★2", "★1"],
        datasets: [{
          data: counts,
          backgroundColor: [5, 4, 3, 2, 1].map(function (star) { return star <= state.threshold ? css("--up") : accent; }),
          borderRadius: 4
        }]
      },
      options: {
        indexAxis: "y",
        responsive: true,
        maintainAspectRatio: false,
        animation: false,
        plugins: {
          legend: { display: false },
          tooltip: { displayColors: false, callbacks: { label: function (item) { return item.raw + "件"; } } }
        },
        scales: {
          x: axis({ beginAtZero: true, ticks: { color: css("--muted"), precision: 0, font: { size: 11 } } }),
          y: axis({ grid: { display: false }, ticks: { color: css("--ink"), font: { size: 12 } } })
        }
      }
    }, "評価の内訳。" + counts.map(function (c, i) { return "星" + (5 - i) + " " + c + "件"; }).join("、"));
    void muted;
  }

  function drawMonthChart(reviews, counts) {
    var months = [];
    reviews.forEach(function (r) { if (months.indexOf(r.month) === -1) months.push(r.month); });
    months.sort();
    var datasets = counts.map(function (c) {
      return {
        label: c.name,
        backgroundColor: color(c.name),
        data: months.map(function (month) {
          return reviews.filter(function (r) {
            return r.complaint && r.month === month && r.categories.indexOf(c.name) !== -1;
          }).length;
        })
      };
    });
    replaceChart("month", "chart-month", {
      type: "bar",
      data: { labels: months.map(monthLabel), datasets: datasets },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: false,
        interaction: { mode: "index", intersect: false },
        plugins: {
          legend: { position: "bottom", labels: { color: css("--ink"), boxWidth: 12, font: { size: 11 } } },
          tooltip: { callbacks: { label: function (item) { return item.dataset.label + " " + item.raw + "件"; } } }
        },
        scales: {
          x: axis({ stacked: true, grid: { display: false } }),
          y: axis({ stacked: true, beginAtZero: true, ticks: { color: css("--muted"), precision: 0, font: { size: 11 } } })
        }
      }
    }, "月ごとの不満の件数(種類別の積み上げ)。対象は " + months.map(monthLabel).join("、"));
  }

  function selectCategory(name) {
    state.category = name;
    state.voicesShown = VOICES_STEP;
    renderVoices(visibleReviews());
  }

  function renderVoices(reviews) {
    var counts = countByCategory(reviews);
    if (!counts.some(function (c) { return c.name === state.category; })) {
      state.category = counts.length ? counts[0].name : "";
    }
    var tabs = document.getElementById("voice-tabs");
    tabs.textContent = "";
    counts.forEach(function (c) {
      var chip = el("button", "chip", c.name);
      chip.type = "button";
      chip.appendChild(el("small", "", c.count + "件"));
      chip.setAttribute("aria-pressed", String(c.name === state.category));
      chip.addEventListener("click", function () { selectCategory(c.name); });
      tabs.appendChild(chip);
    });

    var voices = reviews.filter(function (r) {
      return r.complaint && r.categories.indexOf(state.category) !== -1;
    }).sort(function (a, b) { return b.date.localeCompare(a.date); });
    var container = document.getElementById("voices");
    container.textContent = "";
    voices.slice(0, state.voicesShown).forEach(function (r) {
      var item = el("div", "voice");
      var meta = el("div", "voice-meta");
      meta.appendChild(el("span", "", r.date));
      if (r.rating !== null) {
        var stars = el("span", "stars", "★".repeat(r.rating) + "☆".repeat(5 - r.rating));
        stars.setAttribute("aria-label", "評価 " + r.rating);
        meta.appendChild(stars);
      }
      if (r.product) meta.appendChild(el("span", "", r.product));
      item.appendChild(meta);
      item.appendChild(el("p", "", r.text));
      container.appendChild(item);
    });
    if (!voices.length) container.appendChild(el("p", "empty", "この範囲には、不満の口コミがありません。"));
    document.getElementById("more").hidden = voices.length <= state.voicesShown;
  }

  function setTile(id, value, unit) {
    var node = document.getElementById(id);
    node.textContent = value;
    if (unit) node.appendChild(el("small", "", unit));
  }

  function render() {
    var reviews = visibleReviews();
    var complaints = reviews.filter(function (r) { return r.complaint; }).length;
    var rated = reviews.filter(function (r) { return r.rating !== null; });
    var average = rated.length ? rated.reduce(function (s, r) { return s + r.rating; }, 0) / rated.length : null;
    var counts = countByCategory(reviews);

    setTile("tile-total", reviews.length.toLocaleString("ja-JP"), "件");
    setTile("tile-average", average === null ? "–" : average.toFixed(1), average === null ? "" : " / 5");
    setTile("tile-rate", reviews.length ? String(Math.round(complaints / reviews.length * 100)) : "–", reviews.length ? "%" : "");
    setTile("tile-top", counts.length ? counts[0].name + "(" + counts[0].count + "件)" : "なし");

    drawCategoryChart(counts);
    drawRatingChart(reviews);
    drawMonthChart(reviews, counts);
    renderVoices(reviews);
  }

  function renderSummary(summary) {
    var list = document.getElementById("summary");
    (summary.sentences || []).forEach(function (sentence) {
      list.appendChild(el("li", sentence.indexOf("増えています") !== -1 ? "rising" : "", sentence));
    });
    document.getElementById("updated").textContent =
      summary.reference_date ? summary.reference_date + " までの口コミを集計" : "";
    document.getElementById("sample-banner").hidden = summary.mode !== "sample";
    document.getElementById("rating-hint").textContent =
      "★" + state.threshold + "以下を「不満」として数えています。";
  }

  function bindControls() {
    var products = [];
    state.reviews.forEach(function (r) { if (r.product && products.indexOf(r.product) === -1) products.push(r.product); });
    var select = document.getElementById("product");
    products.sort().forEach(function (name) { select.appendChild(new Option(name, name)); });
    select.parentNode.hidden = products.length < 2;
    select.addEventListener("change", function (event) { state.product = event.target.value; render(); });
    document.getElementById("period").addEventListener("change", function (event) {
      state.months = Number(event.target.value);
      render();
    });
    document.getElementById("more").addEventListener("click", function () {
      state.voicesShown += VOICES_STEP;
      renderVoices(visibleReviews());
    });
    window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", render);
  }

  Promise.all([
    fetch("data/summary.json", { cache: "no-cache" }).then(function (r) { return r.ok ? r.json() : null; }),
    fetch("data/classified.csv", { cache: "no-cache" }).then(function (r) { return r.ok ? r.text() : ""; })
  ]).then(function (results) {
    var summary = results[0];
    if (!summary || !results[1]) {
      document.getElementById("updated").textContent = "";
      document.getElementById("no-data").hidden = false;
      return;
    }
    state.categories = summary.categories || [];
    state.threshold = summary.complaint_max_rating || 3;
    state.reviews = toReviews(results[1]);
    if (!state.reviews.length) {
      document.getElementById("updated").textContent = "";
      document.getElementById("no-data").hidden = false;
      return;
    }
    document.getElementById("content").hidden = false;
    renderSummary(summary);
    bindControls();
    render();
    document.dispatchEvent(new CustomEvent("app:ready", { detail: {
      reviews: state.reviews, categories: state.categories, color: color, mode: summary.mode
    } }));
  }).catch(function (error) {
    console.error(error);
    document.getElementById("updated").textContent = "";
    document.getElementById("load-error").hidden = false;
  });
})();
