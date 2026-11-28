// 画面の演出:口コミが1件ずつ届き、種類ごとの箱に仕分けられていく様子を再現する。
// 使っているのは、実際に分類した結果(直近の不満の口コミ)で、ここで作った値ではない。
(function () {
  "use strict";

  var SAMPLE_SIZE = 16;
  var STEP_MS = 1100;
  var reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var timers = [];
  var data = null;

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function buildBins(maxCount) {
    var list = document.getElementById("bins");
    list.textContent = "";
    var bins = {};
    data.categories.forEach(function (name) {
      var item = el("li", "bin");
      item.appendChild(el("span", "bin-name", name));
      var track = el("span", "bin-track");
      var bar = el("span", "bin-bar");
      bar.style.background = data.color(name);
      track.appendChild(bar);
      item.appendChild(track);
      var count = el("span", "bin-count", "0");
      item.appendChild(count);
      list.appendChild(item);
      bins[name] = { item: item, bar: bar, count: count, value: 0, max: maxCount };
    });
    return bins;
  }

  function play() {
    timers.forEach(clearTimeout);
    timers = [];
    var button = document.getElementById("sorter-again");
    var bubble = document.getElementById("incoming-bubble");
    var text = document.getElementById("incoming-text");
    var tags = document.getElementById("incoming-tags");
    var label = document.getElementById("incoming-label");
    var note = document.getElementById("sorter-note");

    var sample = data.reviews.filter(function (r) { return r.complaint; }).slice(-SAMPLE_SIZE);
    var totals = {};
    sample.forEach(function (r) { r.categories.forEach(function (name) { totals[name] = (totals[name] || 0) + 1; }); });
    var maxCount = Math.max.apply(null, Object.keys(totals).map(function (k) { return totals[k]; }).concat([1]));
    var bins = buildBins(maxCount);
    note.textContent = "直近の不満の口コミ " + sample.length + "件を、実際の分類結果のとおりに再現しています。";
    button.disabled = true;

    function show(index) {
      if (index === sample.length) {
        label.textContent = sample.length + "件の仕分けが終わりました";
        bubble.classList.remove("is-in");
        button.disabled = false;
        return;
      }
      var review = sample[index];
      label.textContent = "届いた口コミ " + (index + 1) + " / " + sample.length;
      text.textContent = review.text;
      tags.textContent = "";
      bubble.classList.remove("is-in");
      void bubble.offsetWidth;
      bubble.classList.add("is-in");

      timers.push(setTimeout(function () {
        review.categories.forEach(function (name) {
          var bin = bins[name];
          if (!bin) return;
          var tag = el("span", "bubble-tag", name);
          tag.style.background = data.color(name);
          tags.appendChild(tag);
          bin.value += 1;
          bin.count.textContent = String(bin.value);
          bin.bar.style.width = Math.round(bin.value / bin.max * 100) + "%";
          bin.item.classList.remove("is-hit");
          void bin.item.offsetWidth;
          bin.item.classList.add("is-hit");
        });
      }, reduceMotion ? 0 : STEP_MS * 0.45));
      timers.push(setTimeout(function () { show(index + 1); }, reduceMotion ? 0 : STEP_MS));
    }
    show(0);
  }

  document.addEventListener("app:ready", function (event) {
    data = event.detail;
    document.getElementById("sorter-again").addEventListener("click", play);
    play();
  });
})();
