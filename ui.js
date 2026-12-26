(function () {
  'use strict';
  var SL = window.SL;
  var RW = window.RW;

  var BASE_METHODS = ['srs_wor', 'srs_wr', 'strat_prop', 'strat_neyman', 'strat_cost', 'cluster', 'sys'];
  var EXT_DEFAULTS = {
    target: 'mean', interval: 'wald', p0: 0.32, labRr: 1, biasNr: 0.5, mnar: 0.15,
    adj: 'none', bCv: 0, qBias: 0.45
  };

  var state = {
    N: 5000, H: 3, d: 3, sv: 0.5, skew: 0, order: 'random', seed: 2024,
    method: 'srs_wor', n: 120, clusterSize: 20, costRatio: 1, R: 2000, tol: 0.2,
    stage: 'design', pilotN: 40, rr: 0.8, merge: true, batchSize: 100
  };
  for (var ek in EXT_DEFAULTS) state[ek] = EXT_DEFAULTS[ek];

  var $ = function (id) { return document.getElementById(id); };

  var pop = null, plan = null, sim = null, seData = null;
  var spopCache = null, spopCacheKey = '';
  var pilot = null, formal = null, formalCombine = null;
  var lastUnits = null;
  var ledger = [];
  try {
    var saved = JSON.parse(localStorage.getItem('sld_ledger') || '[]');
    if (Array.isArray(saved)) ledger = saved.slice(0, 50);
  } catch (e) {}

  function isExt() {
    return state.target !== 'mean' || state.adj !== 'none' || state.labRr < 0.999999 ||
      state.method === 'pps' || state.method === 'quota';
  }

  function cfgRW() {
    return {
      method: state.method, n: state.n, clusterSize: state.clusterSize, costRatio: state.costRatio,
      target: state.target, interval: state.interval, adj: state.adj,
      rr: state.labRr, biasNr: state.biasNr, qBias: state.qBias, bCv: state.bCv
    };
  }

  function ensureSpop() {
    var key = [state.seed, state.p0, state.labRr, state.biasNr, state.mnar, state.qBias, state.bCv, state.clusterSize].join('|');
    if (!spopCache || spopCacheKey !== key) {
      spopCache = RW.enrich(pop, { seed: state.seed, p0: state.p0, rr: state.labRr, biasNr: state.biasNr, mnar: state.mnar, qBias: state.qBias, bCv: state.bCv });
      spopCacheKey = key;
    }
    return spopCache;
  }

  function curTruth() { return isExt() ? RW.truth(ensureSpop(), cfgRW()) : pop.muTrue; }
  function tgtLabel() {
    return state.target === 'prop' ? '比例' : (state.target === 'total' ? '总量' : '均值');
  }
  function fmtHalf(x) {
    if (!isFinite(x)) return '—';
    if (state.target === 'total') return x >= 100 ? Math.round(x).toLocaleString() : x.toFixed(2);
    return x.toFixed(state.target === 'prop' ? 4 : 3);
  }

  function syncHash() {
    if (location.hash === '#edit') history.replaceState(null, '', location.pathname + location.search);
  }
  if (location.hash === '#edit') syncHash();

  var COLORS = ['#24476b', '#356b8c', '#4f8fa8', '#7aaec4', '#a2c7d8', '#c7dfe8'];
  function layerColor(h, H) {
    if (H <= COLORS.length) return COLORS[h % COLORS.length];
    var t = H <= 1 ? 0 : h / (H - 1);
    var r = Math.round(36 + (199 - 36) * t), g = Math.round(71 + (223 - 71) * t), b = Math.round(107 + (232 - 107) * t);
    return 'rgb(' + r + ',' + g + ',' + b + ')';
  }

  function fmt(x, d) { return (x == null || isNaN(x)) ? '—' : Number(x).toFixed(d == null ? 3 : d); }

  function methodLabel(m) {
    var map = {
      srs_wor: '简单随机(无放回)', srs_wr: '简单随机(有放回)', strat_prop: '分层比例',
      strat_neyman: '分层内曼', strat_cost: '分层成本最优', cluster: '整群', sys: '系统',
      pps: '二阶段PPS', quota: '配额抽样'
    };
    return map[m] || m;
  }

  /* ---------- 画布通用 ---------- */
  function setupCanvas(cv) {
    var dpr = window.devicePixelRatio || 1;
    var w = cv.clientWidth || cv.parentNode.clientWidth - 28;
    var h = cv.clientHeight || 216;
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
      cv.width = Math.round(w * dpr);
      cv.height = Math.round(h * dpr);
    }
    var ctx = cv.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.font = '11px system-ui, -apple-system, "PingFang SC", sans-serif';
    return { ctx: ctx, w: w, h: h };
  }

  /* ---------- 总体分布 ---------- */
  function drawPop() {
    var s = setupCanvas($('cvPop')), ctx = s.ctx, w = s.w, h = s.h;
    var padL = 42, padR = 14, padT = 12, padB = 26, pw = w - padL - padR, ph = h - padT - padB;
    var prop = isExt() && state.target === 'prop';

    ctx.strokeStyle = '#d9dfe8';
    ctx.fillStyle = '#6b7585';
    ctx.lineWidth = 1;

    if (prop) {
      var z = spopCache.z, N = pop.N, c0 = 0, c1 = 0;
      for (var zi = 0; zi < N; zi++) { if (z[zi] > 0.5) c1++; else c0++; }
      var counts = [c0, c1], labels = ['0（未发生）', '1（发生）'], mx = Math.max(c0, c1);
      var bw = pw * 0.24, gap = pw * 0.18, xStart = padL + pw * 0.12;
      for (var bi = 0; bi < 2; bi++) {
        var bh = mx ? ph * counts[bi] / mx : 0;
        var bx = xStart + bi * (bw + gap), by = padT + ph - bh;
        ctx.fillStyle = bi ? '#d1653a' : '#356b8c';
        ctx.fillRect(bx, by, bw, bh);
        ctx.fillStyle = '#333';
        ctx.textAlign = 'center';
        ctx.fillText(counts[bi].toLocaleString() + ' 人 (' + (100 * counts[bi] / N).toFixed(1) + '%)', bx + bw / 2, by - 5 < 10 ? by + 13 : by - 5);
        ctx.fillStyle = '#6b7585';
        ctx.fillText(labels[bi], bx + bw / 2, padT + ph + 16);
      }
      ctx.beginPath(); ctx.moveTo(padL, padT + ph); ctx.lineTo(padL + pw, padT + ph); ctx.stroke();
      ctx.textAlign = 'left';
      ctx.fillStyle = '#6b7585';
      ctx.fillText('柱高按人数绘制，真值 p = ' + (c1 / N).toFixed(4), padL + 2, padT + 9);
      return;
    }

    var y = pop.y, minV = pop.strata[0].min, maxV = pop.strata[pop.H - 1].max;
    var lo = Infinity, hi = -Infinity;
    for (var i = 0; i < pop.H; i++) {
      if (pop.strata[i].min < lo) lo = pop.strata[i].min;
      if (pop.strata[i].max > hi) hi = pop.strata[i].max;
    }
    var span = hi - lo || 1;
    lo -= span * 0.06; hi += span * 0.06; span = hi - lo;

    var bins = 64, H = pop.H;
    var hists = [];
    for (i = 0; i < H; i++) hists.push(new Float64Array(bins));
    for (var j = 0; j < pop.N; j++) {
      var idx = Math.min(bins - 1, Math.floor((y[j] - lo) / span * bins));
      if (idx >= 0) hists[pop.layer[j]][idx] += 1;
    }
    var maxD = 0;
    for (i = 0; i < H; i++) {
      for (j = 0; j < bins; j++) if (hists[i][j] > maxD) maxD = hists[i][j];
    }
    var bwid = pw / bins;
    for (i = 0; i < H; i++) {
      ctx.fillStyle = layerColor(i, H);
      ctx.globalAlpha = 0.78;
      for (j = 0; j < bins; j++) {
        var bh = hists[i][j] / maxD * ph * 0.92;
        ctx.fillRect(padL + j * bwid, padT + ph - bh, Math.max(1, bwid - 0.3), bh);
      }
    }
    ctx.globalAlpha = 1;
    var tx = padL + (pop.muTrue - lo) / span * pw;
    ctx.strokeStyle = '#d1653a'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(tx, padT - 2); ctx.lineTo(tx, padT + ph); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(padL, padT + ph); ctx.lineTo(padL + pw, padT + ph); ctx.stroke();
    ctx.fillStyle = '#6b7585'; ctx.textAlign = 'center';
    for (j = 0; j <= 4; j++) {
      var val = lo + span * j / 4, px = padL + pw * j / 4;
      ctx.fillText(val.toFixed(0), px, padT + ph + 16);
    }
    ctx.textAlign = 'left';
    ctx.fillStyle = '#d1653a';
    ctx.fillText('μ=' + pop.muTrue.toFixed(2), Math.min(padL + pw - 52, tx + 4), padT + 10);
  }

  /* ---------- 抽样分布 ---------- */
  function drawDist() {
    var s = setupCanvas($('cvDist')), ctx = s.ctx, w = s.w, h = s.h;
    var padL = 42, padR = 14, padT = 12, padB = 26, pw = w - padL - padR, ph = h - padT - padB;
    var arr = sim.means, R = sim.R, tr = sim.truth || curTruth();
    var lo = Math.min(tr, arr[0]), hi = Math.max(tr, arr[0]);
    for (var i = 1; i < R; i++) { if (arr[i] < lo) lo = arr[i]; if (arr[i] > hi) hi = arr[i]; }
    var sp = hi - lo || 1; lo -= sp * 0.08; hi += sp * 0.08; sp = hi - lo;

    var bins = 48, hist = new Float64Array(bins);
    for (i = 0; i < R; i++) {
      var k = Math.min(bins - 1, Math.floor((arr[i] - lo) / sp * bins));
      if (k >= 0) hist[k]++;
    }
    var mx = 0;
    for (i = 0; i < bins; i++) if (hist[i] > mx) mx = hist[i];

    ctx.strokeStyle = '#d9dfe8'; ctx.beginPath(); ctx.moveTo(padL, padT + ph); ctx.lineTo(padL + pw, padT + ph); ctx.stroke();

    /* 正态近似曲线 */
    var emp = sim.empSE || 1e-6, m0 = sim.meanOfMeans, peak = R / (Math.sqrt(2 * Math.PI) * emp);
    ctx.beginPath();
    for (var x = 0; x <= 120; x++) {
      var vx = lo + sp * x / 120, z = (vx - m0) / emp;
      var vy = R * (1 / (Math.sqrt(2 * Math.PI) * emp)) * Math.exp(-0.5 * z * z) * (sp / bins);
      var px = padL + pw * x / 120, py = padT + ph - vy / mx * ph * 0.92;
      if (x === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.strokeStyle = '#9aa5b4'; ctx.lineWidth = 1.4; ctx.stroke();

    var bwid = pw / bins;
    ctx.fillStyle = '#356b8c';
    for (i = 0; i < bins; i++) {
      var bh = hist[i] / mx * ph * 0.92;
      ctx.globalAlpha = 0.82;
      ctx.fillRect(padL + i * bwid, padT + ph - bh, Math.max(1, bwid - 0.8), bh);
    }
    ctx.globalAlpha = 1;
    var tx = padL + (tr - lo) / sp * pw;
    ctx.strokeStyle = '#d1653a'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(tx, padT - 2); ctx.lineTo(tx, padT + ph); ctx.stroke();

    ctx.fillStyle = '#6b7585'; ctx.textAlign = 'center';
    for (i = 0; i <= 4; i++) ctx.fillText((lo + sp * i / 4).toFixed(2), padL + pw * i / 4, padT + ph + 16);
    ctx.textAlign = 'left'; ctx.fillStyle = '#d1653a';
    ctx.fillText('真值', Math.min(padL + pw - 24, tx + 4), padT + 10);
  }

  /* ---------- 置信区间 ---------- */
  function drawCI() {
    var s = setupCanvas($('cvCI')), ctx = s.ctx, w = s.w, h = s.h;
    var padL = 42, padR = 14, padT = 10, padB = 54, pw = w - padL - padR, ph = h - padT - padB;
    var R = sim.R, tr = curTruth(), ciH = sim.hi, ciL = sim.lo;
    var lo = tr, hi = tr, i;
    for (i = 0; i < R; i++) { if (ciL[i] < lo) lo = ciL[i]; if (ciH[i] > hi) hi = ciH[i]; }
    var sp = hi - lo || 1; lo -= sp * 0.04; hi += sp * 0.04; sp = hi - lo;

    var ty = padT + ph - (tr - lo) / sp * ph;
    ctx.strokeStyle = '#d1653a'; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(padL, ty); ctx.lineTo(padL + pw, ty); ctx.stroke();

    var maxShow = Math.min(R, 1000), step = R / maxShow;
    for (i = 0; i < maxShow; i++) {
      var k = Math.floor(i * step);
      var okC = sim.cov[k] === 1;
      var y1 = padT + ph - (ciH[k] - lo) / sp * ph;
      var y2 = padT + ph - (ciL[k] - lo) / sp * ph;
      var x = padL + (i + 0.5) / maxShow * pw;
      ctx.strokeStyle = okC ? 'rgba(47,125,79,0.5)' : '#c0392b';
      ctx.lineWidth = okC ? 1 : 1.4;
      ctx.beginPath(); ctx.moveTo(x, y1); ctx.lineTo(x, y2); ctx.stroke();
    }

    /* 累积覆盖率 */
    var by = h - 34, bh = 20, cx = 0, cN = 0;
    ctx.fillStyle = '#e8edf4'; ctx.fillRect(padL, by, pw, bh);
    ctx.beginPath();
    for (i = 0; i < R; i++) {
      cN += sim.cov[i]; cx = i / (R - 1) * pw + padL;
      var cv = cN / (i + 1), py = by + bh - cv * bh;
      if (i === 0) ctx.moveTo(cx, py); else ctx.lineTo(cx, py);
    }
    ctx.strokeStyle = '#25507e'; ctx.lineWidth = 1.4; ctx.stroke();
    var y95 = by + bh - 0.95 * bh;
    ctx.setLineDash([3, 3]); ctx.strokeStyle = '#d1653a';
    ctx.beginPath(); ctx.moveTo(padL, y95); ctx.lineTo(padL + pw, y95); ctx.stroke();
    ctx.setLineDash([]);

    ctx.fillStyle = '#6b7585'; ctx.textAlign = 'left';
    ctx.fillText('累积覆盖率（0–100%，橙虚线=95%）', padL, by - 4);
    ctx.fillText('0', padL, padT + ph + 14);
    ctx.fillText('显示前 ' + maxShow + ' 次区间（共 ' + R + ' 次）', padL + pw * 0.42, padT + ph + 14);
  }

  /* ---------- 标准误曲线 ---------- */
  function getSeCurve() {
    if (isExt()) {
      var spop = ensureSpop(), cfg = cfgRW(), pts = [];
      var nMin = 10, nMax = Math.min(500, Math.floor(pop.N * 0.5));
      var nBase = Math.max(nMin, Math.min(nMax, plan.nEff || state.n));
      var ns = [];
      for (var i = 0; i <= 30; i++) {
        var v = Math.round(nMin * Math.pow(nMax / nMin, i / 30));
        if (ns[ns.length - 1] !== v) ns.push(v);
      }
      if (ns.indexOf(nBase) < 0) ns.push(nBase);
      ns.sort(function (a, b) { return a - b; });
      var curSE = sim ? Math.sqrt(Math.max(1e-18, sim.meanV)) : 0;
      for (i = 0; i < ns.length; i++) {
        cfg.n = ns[i];
        var th = RW.theory(spop, RW.makePlan(spop, cfg), cfg);
        pts.push({ n: ns[i], cur: th.se, srs: th.vSrs > 0 ? Math.sqrt(th.vSrs) : 0 });
      }
      cfg.n = state.n;
      return { pts: pts, nStar: RW.solveN(spop, cfg, state.tol).n, half: state.tol };
    }
    var nStar = SL.solveN(pop, state.method, state.tol, state.clusterSize, state.costRatio).n;
    return { pts: SL.seCurve(pop, state.method, state.clusterSize, state.costRatio), nStar: nStar, half: state.tol };
  }

  function drawSE() {
    var s = setupCanvas($('cvSE')), ctx = s.ctx, w = s.w, h = s.h;
    var padL = 50, padR = 20, padT = 16, padB = 32, pw = w - padL - padR, ph = h - padT - padB;
    var d = getSeCurve(), pts = d.pts;
    var maxY = 0, minX = pts[0].n, maxX = pts[pts.length - 1].n;
    for (var i = 0; i < pts.length; i++) { maxY = Math.max(maxY, pts[i].cur, pts[i].srs); }
    maxY *= 1.15;
    var lx0 = Math.log(minX), lx1 = Math.log(maxX);
    function X(n) { return padL + (Math.log(n) - lx0) / (lx1 - lx0) * pw; }
    function Y(v) { return padT + ph - v / maxY * ph; }

    ctx.strokeStyle = '#e6eaf0';
    for (var g = 0; g <= 4; g++) {
      var yy = padT + ph * g / 4;
      ctx.beginPath(); ctx.moveTo(padL, yy); ctx.lineTo(padL + pw, yy); ctx.stroke();
    }
    ctx.fillStyle = '#6b7585'; ctx.textAlign = 'right';
    for (g = 0; g <= 4; g++) {
      var vg = maxY * (4 - g) / 4;
      ctx.fillText(vg.toFixed(3), padL - 6, padT + ph * g / 4 + 4);
    }
    ctx.textAlign = 'center';
    var xt = [10, 20, 50, 100, 200, 500];
    for (i = 0; i < xt.length; i++) if (xt[i] >= minX && xt[i] <= maxX) ctx.fillText(String(xt[i]), X(xt[i]), padT + ph + 16);
    ctx.fillText('样本量 n（对数刻度）', padL + pw / 2, padT + ph + 30);

    function plot(key, color, dash) {
      ctx.beginPath(); ctx.setLineDash(dash);
      for (var k = 0; k < pts.length; k++) {
        var px = X(pts[k].n), py = Y(pts[k][key]);
        if (k === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      }
      ctx.strokeStyle = color; ctx.lineWidth = 2; ctx.stroke(); ctx.setLineDash([]);
    }
    plot('srs', '#9aa5b4', [5, 4]);
    plot('cur', '#25507e', []);

    var curN = isExt() ? (plan.nEff || state.n) : plan.nEff;
    var cx = X(curN);
    ctx.strokeStyle = '#d1653a'; ctx.setLineDash([3, 3]); ctx.lineWidth = 1.3;
    ctx.beginPath(); ctx.moveTo(cx, padT); ctx.lineTo(cx, padT + ph); ctx.stroke(); ctx.setLineDash([]);

    ctx.textAlign = 'left';
    ctx.fillStyle = '#25507e'; ctx.fillText('— 当前设计理论 SE', padL + 8, padT + 12);
    ctx.fillStyle = '#7b8696'; ctx.fillText('-- 同量简单随机理论 SE', padL + 8, padT + 27);
    ctx.fillStyle = '#d1653a'; ctx.fillText('当前 n=' + curN, Math.min(padL + pw - 70, cx + 4), padT + 12);
  }

  /* ---------- 指标卡与提示 ---------- */
  function card(k, v, s, cls) {
    return '<div class="stat ' + (cls || '') + '"><div class="k">' + k + '</div><div class="v">' + v + '</div><div class="s">' + s + '</div></div>';
  }

  function renderStats() {
    var prop = isExt() && state.target === 'prop';
    var th = isExt() ? RW.theory(ensureSpop(), plan, cfgRW()) : SL.theory(pop, plan);
    var vSrs = th.vSrs;
    var deff = isFinite(th.deff) ? th.deff : (sim ? (sim.empVar / Math.max(1e-30, vSrs)) : NaN);
    var covPct = (sim.coverage * 100).toFixed(1) + '%';
    var covCls = sim.coverage < 0.925 ? 'bad' : (sim.coverage < 0.94 ? 'warn' : 'good');

    var s1k, s1v, s1s, s2k, s2v, s2s;
    if (isExt()) {
      s1k = '实际样本量';
      s1v = String(Math.round(sim.nEff));
      s1s = state.labRr < 0.999999 ? ('设定抽 ' + Math.round(sim.nDrawn) + '，平均回应 ' + Math.round(sim.nEff) + ' 个') : ('设定样本量 ' + plan.n + ' 个单元');
      s2k = '权重有效样本量';
      s2v = fmt(sim.nEffWMean, 1);
      s2s = '(Σw)²/Σw²，为平均回应人数的 ' + (100 * sim.nEffWMean / Math.max(1e-9, sim.nEff)).toFixed(0) + '%';
    } else {
      s1k = '实际样本量';
      s1v = String(plan.nEff);
      s1s = state.method === 'cluster' ? ('抽 ' + plan.m + ' 群，平均每群 ' + (plan.bbar || pop.clusterSize).toFixed(1) + ' 人') : ('设定样本量 ' + state.n + ' 个单元');
      s2k = '有效样本量';
      s2v = isFinite(deff) && deff > 0 ? (plan.nEff / deff).toFixed(1) : '—';
      s2s = 'n / DEFF，折算成简单随机量';
    }

    var seSub = '自波动 ±' + (1 / Math.sqrt(2 * sim.R) * 100).toFixed(1) + '%';
    var deffSub = '实测（理论近似值为 ' + (isFinite(th.deff) ? th.deff.toFixed(2) : '—') + '）';
    if (!isExt() && state.method === 'cluster' && isFinite(deff) && plan.bbar > 1) {
      var rho = (deff - 1) / (plan.bbar - 1);
      deffSub += '；ρ̂=' + rho.toFixed(2);
    }
    var unitHalf = prop ? sim.meanWidth : sim.meanWidth;
    var html =
      card(s1k, s1v, s1s) +
      card(s2k, s2v, s2s) +
      card('经验标准误', fmt(sim.empSE, state.target === 'total' ? 2 : 4), seSub) +
      card('理论标准误', fmt(th.se, state.target === 'total' ? 2 : 4), '按公式计算') +
      card('设计效应 DEFF', fmt(deff, 3), deffSub, deff > 1.5 ? 'warn' : '') +
      card('95% 覆盖率', covPct, '理想值 95%', covCls) +
      card('平均区间宽度', fmt(unitHalf, state.target === 'total' ? 1 : 3), 'CI 上下限之差') +
      card('偏差', (sim.bias >= 0 ? '+' : '') + sim.bias.toFixed(state.target === 'total' ? 1 : 4), '估计均值 − 真值');
    $('stats').innerHTML = html;

    $('popMeta').textContent = 'N=' + pop.N.toLocaleString() + '，H=' + pop.H + (state.target === 'prop' ? '，p=' + pop.pTrue.toFixed(4) : '，μ=' + pop.muTrue.toFixed(2));
    $('distMeta').textContent = 'R=' + sim.R + '，经验 SE=' + sim.empSE.toFixed(4);
    $('ciMeta').textContent = '覆盖率 ' + covPct + '，平均半宽 ' + fmt(sim.meanWidth / 2, 4);
    $('seMeta').textContent = '反推目标半宽 ' + fmtHalf(state.tol) + '（' + tgtLabel() + '尺度）';
  }

  function renderTol() {
    var sol;
    if (isExt()) {
      var c = cfgRW();
      sol = RW.solveN(ensureSpop(), c, state.tol);
      var capTxt = '样本量上限 ' + Math.min(500, Math.floor(pop.N / 2)) + ' 个';
      if (sol.reachable) {
        $('hintTol').textContent = '按当前设计达到目标半宽 ±' + fmtHalf(state.tol) + '（' + tgtLabel() + '）需样本量 n ≥ ' + sol.n +
          '（预测半宽 ' + fmtHalf(sol.half) + '，' + capTxt + '）';
      } else {
        $('hintTol').textContent = '目标半宽 ' + fmtHalf(state.tol) + ' 在' + capTxt + '内达不到：当前最多做到 ±' + fmtHalf(sol.half);
      }
      return;
    }
    sol = SL.solveN(pop, state.method, state.tol, state.clusterSize, state.costRatio);
    var capTxt = '样本量上限 ' + Math.min(500, Math.floor(pop.N / 2)) + ' 个';
    if (sol.reachable) {
      var m = state.method === 'cluster' ? '（抽 ' + sol.m + ' 群）' : '';
      $('hintTol').textContent = '按当前设计达到半宽 ≤ ' + state.tol.toFixed(2) + ' 需样本量 n ≥ ' + sol.n + m +
        '（预测半宽 ' + sol.half.toFixed(3) + '，' + capTxt + '）';
    } else {
      $('hintTol').textContent = '目标半宽 ' + state.tol.toFixed(2) + ' 在' + capTxt + '内达不到：当前最多做到 ±' + sol.half.toFixed(3);
    }
  }

  function renderNotes() {
    var list = [];
    if (plan.warn) list.push('<div><b>提示：</b>' + plan.warn + '。</div>');
    if (state.method === 'sys') {
      list.push('<div><b>系统抽样的方差：</b>方差用的是简单随机近似的公式，未含等距排列的结构效应。' +
        (state.order === 'sorted' ? '当前总体按值升序排列，真实方差远小于该近似值，所以区间偏宽、覆盖率偏高；改成「随机打乱」再看。' :
          '若总体本身有周期规律或隐含顺序，按值升序排列时表现会更极端。') + '</div>');
    }
    if (state.method === 'cluster') {
      list.push('<div><b>整群抽样：</b>群越大、群内越像，同样的单元样本量买到的信息越少。' +
        '若总体按值排序后抽群，相邻单元聚在一起，DEFF 接近群大小 b，这是设计本身的代价，不是计算错误。</div>');
    }
    if (sim.coverage < 0.93) {
      list.push('<div><b>覆盖率偏低（' + (sim.coverage * 100).toFixed(1) + '%）：</b>' +
        (isExt() && state.target === 'prop' && state.interval === 'wald' ? '比例真值较小或回应有效样本量有限时，Wald 正态区间会明显偏窄，切到 Wilson 区间对比覆盖率。' :
          (isExt() && state.adj !== 'none' && state.mnar > 0.05 ? '已启用权重校准但仍存在组内不可校准偏差（MNAR 残余 ' + state.mnar.toFixed(2) + '），校准消除了辅助组间差异，消不掉组内选择偏差。' :
            '这通常意味着方差被低估、自由度折损，或非概率选择偏差超出了校准能处理的范围；结合横向对比表与实测标准误一起判断。')) + '</div>');
    }
    if (isExt()) {
      var notesE = [];
      if (state.target === 'prop') notesE.push('当前估计的是总体比例（真值 p = ' + pop.pTrue.toFixed(4) + '），区间采用 ' + (state.interval === 'wilson' ? 'Wilson（KG 有效样本量折算）' : 'Wald-t') + '。');
      if (state.target === 'total') notesE.push('当前估计的是总体总量 Y = N·μ，均值估计已乘以 N，方差与区间同为总量尺度。');
      if (state.method === 'pps') notesE.push('二阶段 PPS：层内按群规模占比有放回抽 m_h 次群，群内无放回抽 b 个单元，基础权重 N_h/(m_h·b)。');
      if (state.method === 'quota') notesE.push('配额抽样是非概率抽样：基础权重按配额比例构造，样本内选择倾向（qBias=' + state.qBias + '）带来的偏差不能靠设计本身消除。');
      if (state.labRr < 0.999999) {
        notesE.push('模拟回应率 ' + (state.labRr * 100).toFixed(0) + '%（不等于预期响应率滑块的 ' + (state.rr * 100).toFixed(0) + '%）：' +
          (state.adj === 'none' ? '当前不做权重调整，回应偏差直接体现在点估计与区间里。' : '当前权重调整方式：' + adjLabel(state.adj) + '。'));
      }
      if (notesE.length) list.push('<div><b>扩展口径：</b>' + notesE.join('') + '</div>');
    }
    $('notes').innerHTML = list.join('');
  }

  function adjLabel(a) {
    return { none: '不调整（原设计权重）', resp: '权重类别调整', ps: '事后分层（层×组交叉格）', rake: 'Raking（层与组边际 IPF）' }[a] || a;
  }

  /* ---------- 权重调整横向对比面板 ---------- */
  var adjTimer = null, adjSeq = 0;
  function renderAdjBox() {
    var box = $('adjBox');
    if (!box) return;
    if (state.labRr >= 0.999999 && state.method !== 'quota') {
      box.innerHTML = '';
      box.style.display = 'none';
      return;
    }
    box.style.display = '';
    scheduleAdjCompare(600);
  }
  function scheduleAdjCompare(ms) {
    if (adjTimer) clearTimeout(adjTimer);
    var seq = ++adjSeq;
    var box = $('adjBox');
    if (box) box.setAttribute('data-pending', '1');
    adjTimer = setTimeout(function () { runAdjCompare(seq, 1000); }, ms);
  }
  function runAdjCompare(seq, R) {
    if (!boxVisible()) return;
    var spop = ensureSpop(), cfg = cfgRW(), p = plan || RW.makePlan(spop, cfg);
    var rows = RW.compareAdjustments(spop, p, cfg, R, state.seed + 991);
    var html = '<h3>四种权重调整横向对比<span>R=' + R + ' 次模拟 · 共用随机数种子 ' + (state.seed + 991) + ' · 指标为 ' + tgtLabel() + '</span></h3>';
    html += '<table class="tbl"><thead><tr><th>权重调整方式</th><th>模拟偏差</th><th>区间覆盖率</th><th>平均半宽</th><th>权重有效样本量</th><th>平均回应人数</th></tr></thead><tbody>';
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i], hiRow = (r.adj === state.adj);
      html += '<tr' + (hiRow ? ' style="font-weight:650;background:#f2f6fc"' : '') + '><td>' + adjLabel(r.adj) + (hiRow ? '（当前）' : '') +
        '</td><td>' + (r.bias >= 0 ? '+' : '') + fmt(r.bias, 4) + '</td><td>' + (r.coverage * 100).toFixed(1) + '%</td><td>' +
        fmt(r.meanWidth / 2, 4) + '</td><td>' + fmt(r.nEffWMean, 1) + '</td><td>' + fmt(r.nEffMean, 1) + '</td></tr>';
    }
    html += '</tbody></table>';
    var noneR = rows[0], rakeR = rows[3], psR = rows[2];
    var interp = '对比解读：';
    if (state.method === 'quota') {
      interp += '当前是非概率配额抽样（倾向强度 ' + state.qBias + '），不调整偏差为 ' + fmt(noneR.bias, 4) +
        '，事后分层降至 ' + fmt(psR.bias, 4) + '、raking 降至 ' + fmt(rakeR.bias, 4) +
        '；校准借助外部人口边际减轻了组间偏差，但样本组内由访问员偏好造成的选择偏差无法根除。权重类别调整只对齐样本自身的组构成，对配额偏差基本无效。';
    } else if (state.mnar > 0.4) {
      interp += '当前组内 MNAR 残余较强（' + state.mnar.toFixed(2) + '），回应与否不仅取决于辅助规模组、还取决于个体结果本身，校准后的残余偏差（事后分层 ' +
        fmt(psR.bias, 4) + '、raking ' + fmt(rakeR.bias, 4) + '）属于任何基于外部边际分布的调整都难以消除的部分。';
    } else {
      interp += '不调整的偏差为 ' + fmt(noneR.bias, 4) + '；权重类别调整（resp）能把点估计偏差纠到 ' + fmt(rows[1].bias, 4) +
        '，但其名义区间覆盖率只有 ' + (rows[1].coverage * 100).toFixed(1) + '%——因为校准目标权重和取自本次抽中样本自身（本身是随机量），而区间所用的线性化方差没计入这部分目标波动。' +
        '事后分层（ps）与 raking 用外部固定人口边际做目标、且工作模型计入调整残差，覆盖率分别为 ' + (psR.coverage * 100).toFixed(1) + '% 和 ' + (rakeR.coverage * 100).toFixed(1) + '%。';
    }
    html += '<div class="sub2">' + interp + '</div>';
    html += '<div style="margin-top:8px"><button class="btn" id="btnAdjNow" style="width:auto;padding:5px 12px">立即重算对比（R=1500）</button></div>';
    $('adjBox').innerHTML = html;
    var b = $('btnAdjNow');
    if (b) b.addEventListener('click', function () { if (adjTimer) clearTimeout(adjTimer); runAdjCompare(++adjSeq, 1500); });
  }
  function boxVisible() {
    var box = $('adjBox');
    return box && box.style.display !== 'none' && !(state.labRr >= 0.999999 && state.method !== 'quota');
  }

  /* ---------- 预调查 → 正式调查 ---------- */
  function runPilot() {
    var spop = ensureSpop();
    if (isExt()) { runPilotExt(spop); return; }
    pilot = SL.pilotDraw(pop, state.method, state.pilotN, state.seed + 101, state.clusterSize, state.costRatio);
    pilot.seed = state.seed + 101;
    formal = null; formalCombine = null;
    refresh();
  }

  function runFormal() {
    var spop = ensureSpop();
    if (isExt()) { runFormalExt(spop); return; }
    if (!pilot) runPilotBaseOnly();
    var rec = pilot.rec;
    var fs = SL.makePlan(pop, state.method, rec.nEff, state.clusterSize, state.costRatio);
    var frng = SL.mulberry32((state.seed + 202) >>> 0);
    var fBuf = SL.makePlan ? null : null;
    var ft = SL.oneTrial(pop, fs, frng, null, true);
    formal = { tr: ft, plan: fs, rec: rec, batchSize: state.batchSize, seed: state.seed + 202 };
    if (state.merge) {
      var ct = SL.combineTrial(pop, pilot.tr, pilot.plan, ft, fs, state.method, state.clusterSize, state.costRatio);
      formalCombine = ct;
    } else formalCombine = null;
    lastUnits = { tr: ft, tag: 'formal', plan: fs };
    ledgerPush({
      time: new Date().toLocaleString(), src: '正式调查', method: methodLabel(state.method),
      N: pop.N, H: pop.H, nSet: state.n, nEff: ft.nEff, thSE: SL.theory(pop, fs).se, empSE: '',
      deff: SL.theory(pop, fs).deff, cov: '', half: Math.sqrt(ft.v) * 1.96,
      note: '发放 ' + rec.nIssue + ' 份，回收 ' + ft.nEff + (formalCombine ? '，并入预调查后 n=' + formalCombine.nEff : '')
    });
    refresh();
  }

  function runPilotBaseOnly() {
    pilot = SL.pilotDraw(pop, state.method, state.pilotN, state.seed + 101, state.clusterSize, state.costRatio);
    pilot.seed = state.seed + 101;
  }

  function runPilotExt(spop) {
    var cfg = cfgRW();
    var pr = RW.pilotDraw(spop, cfg, state.pilotN, state.seed + 101);
    var tr = pr.tr, pPlan = pr.plan;
    var posD = tr.drawnPos, nDrawn = posD.length, nRespAll = tr.nEff;

    /* 用回应记录按层汇总均值与标准差 */
    var layerR = {}, shSum = 0, shSq = 0, cntY = 0;
    var sumByL = new Float64Array(pop.H), ssByL = new Float64Array(pop.H), cntByL = new Float64Array(pop.H), respByL = new Float64Array(pop.H);
    for (var i = 0; i < posD.length; i++) {
      if (!tr.drawnResp[i]) continue;
      var p = posD[i], h = pop.layer[p], v = cfg.target === 'prop' ? spop.z[p] : spop.y[p];
      respByL[h] += 1;
      /* 用权重做加权均值 */
      sumByL[h] += v * tr.drawnW[i];
      cntByL[h] += tr.drawnW[i];
    }
    var meanByL = [];
    for (var h = 0; h < pop.H; h++) meanByL[h] = cntByL[h] > 0 ? sumByL[h] / cntByL[h] : (cfg.target === 'prop' ? spop.zStrata[h].mean : pop.strata[h].mean);
    var varByL = [];
    for (h = 0; h < pop.H; h++) {
      var cntR2 = respByL[h], ss = 0;
      for (i = 0; i < posD.length; i++) {
        if (!tr.drawnResp[i] || pop.layer[posD[i]] !== h) continue;
        var v2 = cfg.target === 'prop' ? spop.z[posD[i]] : spop.y[posD[i]];
        var dd = v2 - meanByL[h]; ss += dd * dd;
      }
      var sd = cntR2 >= 2 ? Math.sqrt(ss / (cntR2 - 1)) : (cfg.target === 'prop' ? spop.zStrata[h].sd : pop.strata[h].sd);
      varByL.push(sd);
    }

    var est = { sdArr: varByL, pArr: cfg.target === 'prop' ? varByL.slice() : null };
    if (cfg.target === 'prop') {
      est.pHat = tr.ybar;
      /* pArr 应是比例均值而非标准差 */
      for (h = 0; h < pop.H; h++) {
        var sm = 0, sw = 0;
        for (i = 0; i < posD.length; i++) {
          if (tr.drawnResp[i] && pop.layer[posD[i]] === h) { sw += tr.drawnW[i]; sm += tr.drawnW[i] * spop.z[posD[i]]; }
        }
        est.pArr[h] = sw > 0 ? sm / sw : spop.zStrata[h].mean;
      }
    } else {
      var svAll = 0, nP = 0;
      for (h = 0; h < pop.H; h++) { svAll += varByL[h] * respByL[h]; nP += respByL[h]; }
      est.s = nP > 0 ? svAll / nP : Math.sqrt(pop.varPop1);
    }

    /* 发放放大回应率：模拟回应开启时以总体平均回应概率为现实期望，否则用预期响应率滑块 */
    var useSimRr = state.labRr < 0.999999;
    var rrEff = useSimRr ? Math.max(0.05, spop.meanPhi) : state.rr;
    var tolUse = state.tol;
    var rec = RW.recommendN(spop, cfg, est, tolUse, rrEff);

    /* 预调查样本自身重复 2000 次估计的 DEFF（名义口径） */
    var srsSeRef = Math.sqrt((cfg.target === 'prop' ? spop.zVar1 : pop.varPop1) / Math.max(2, nRespAll) * (cfg.target === 'total' ? pop.N * pop.N : 1));
    var deffHat = srsSeRef > 0 ? Math.sqrt(tr.v) / srsSeRef : NaN;

    pilot = {
      ext: true, tr: tr, plan: pPlan, posD: posD, sdArr: varByL, est: est, rec: rec, rrEff: rrEff,
      deffHat: deffHat, nRespAll: nRespAll, nDrawnAll: nDrawn, seed: state.seed + 101
    };
    formal = null; formalCombine = null;
    lastUnits = { tr: tr, tag: 'pilot', plan: pPlan, ext: true };
    ledgerPush({
      time: new Date().toLocaleString(), src: '预调查(扩展)', method: methodLabel(state.method),
      N: pop.N, H: pop.H, nSet: state.pilotN, nEff: nRespAll,
      thSE: Math.sqrt(tr.v), empSE: '', deff: isFinite(deffHat) ? deffHat : '', cov: '', half: fmtHalf(Math.sqrt(tr.v)),
      note: '目标 ' + tgtLabel() + '；建议有效 n=' + rec.nEff + '、发放=' + rec.nIssue
    });
    refresh();
  }

  function runFormalExt(spop) {
    var cfg = cfgRW();
    if (!pilot || !pilot.ext) runPilotExt(spop);
    var rec = pilot.rec;
    var fCfg = {}; for (var k in cfg) fCfg[k] = cfg[k];
    fCfg.n = rec.nEff;
    var fPlan = RW.makePlan(spop, fCfg);
    var fBuf = RW.makeBuf(spop);
    var ft = RW.oneTrial(spop, fPlan, fCfg, SL.mulberry32((state.seed + 202) >>> 0), fBuf, true);

    /* 扩展下两批独立样本按方差倒数（逆方差）合并；非调整时与按有效回应样本量合并等价 */
    var w0 = 1 / Math.max(1e-18, pilot.tr.v), w1 = 1 / Math.max(1e-18, ft.v);
    var yComb = (w0 * pilot.tr.ybar + w1 * ft.ybar) / (w0 + w1), vComb = 1 / (w0 + w1);
    var nComb = pilot.tr.nEff + ft.nEff;
    var dfComb = Math.max(2, Math.round((nComb - pop.H > 2 ? nComb - pop.H : 2)));
    var halfComb = SL.tCrit975(dfComb) * Math.sqrt(vComb);

    var seF = Math.sqrt(ft.v);
    var simR = 2000;
    var sSim = RW.simulate(spop, fPlan, fCfg, simR, state.seed + 303);

    formal = { ext: true, tr: ft, plan: fPlan, rec: rec, batchSize: state.batchSize, sim: sSim, halfComb: halfComb, yComb: yComb, vComb: vComb, nComb: nComb, covFormal: sSim.coverage };
    formalCombine = state.merge ? { ybar: yComb, v: vComb, half: halfComb, nEff: nComb } : null;
    lastUnits = { tr: ft, tag: 'formal', plan: fPlan, ext: true };

    ledgerPush({
      time: new Date().toLocaleString(), src: '正式调查(扩展)', method: methodLabel(state.method),
      N: pop.N, H: pop.H, nSet: rec.nEff, nEff: ft.nEff,
      thSE: seF, empSE: sSim.empSE, deff: sSim.deffEmp, cov: sSim.coverage, half: halfComb,
      note: '发放 ' + rec.nIssue + ' 份，单次抽中 ' + ft.nDrawn + '、回应 ' + ft.nEff + '；覆盖率 ' + (sSim.coverage * 100).toFixed(1) + '%' + (state.merge ? '；合并预调查后 n=' + nComb : '')
    });
    refresh();
  }

  function renderFlow() {
    var el = $('flow');
    if (state.stage === 'design' || (!pilot && state.stage !== 'formal')) {
      if (state.stage === 'pilot' || state.stage === 'formal') {
        el.innerHTML = '<h3>预调查 → 正式调查</h3><div>点左侧「抽一次预调查」生成预调查样本，或先直接点「按推荐样本量做正式调查」，系统会自动先跑一次预调查。</div>';
      } else {
        el.innerHTML = '';
      }
      return;
    }
    if (pilot && pilot.ext) { renderFlowExt(el); return; }

    var p = pilot.plan;
    var thP = SL.theory(pop, p);
    var sArr = pilot.est.sdArr || pilot.sh || [];
    var html = '<h3>预调查结果<span>种子 ' + pilot.seed + ' · 样本量 ' + pilot.tr.nEff + '</span></h3>';
    html += '<div class="kv">';
    html += '<span>预调查估计均值 <b>' + fmt(pilot.est.ybar != null ? pilot.est.ybar : pilot.tr.ybar, 4) + '</b></span>';
    html += '<span>样本标准差 s <b>' + fmt(pilot.est.s, 4) + '</b>（真值 S=' + fmt(Math.sqrt(pop.varPop1), 4) + '）</span>';
    html += '<span>设计效应估计 <b>' + fmt(pilot.est.deff, 3) + '</b></span>';
    html += '<span>推荐有效样本 <b>' + pilot.rec.nEff + '</b></span>';
    html += '<span>按响应率 ' + (pilot.rec.respRate * 100).toFixed(0) + '% 应发放 <b>' + pilot.rec.nIssue + '</b></span>';
    html += '</div>';
    if (sArr.length && pop.H > 1) {
      html += '<div class="sub2">各层标准差估计 ŝ_h（真值 S_h 仅供对照，规划中实际用的是 ŝ_h）：';
      for (var h = 0; h < Math.min(pop.H, 12); h++) {
        var tSh = pop.strata[h].sd, shH = sArr[h] || tSh;
        html += '<span style="margin-right:14px;white-space:nowrap">第' + (h + 1) + '层 ŝ=' + shH.toFixed(3) + ' <span class="flag">(' + ((shH / tSh - 1) * 100).toFixed(0) + '%)</span></span>';
      }
      html += '</div>';
    }
    if (formal) {
      html += '<div class="sub2" style="border-top:1px solid #e6eaf0;padding-top:8px"><b>正式调查结果</b>（发放 ' + pilot.rec.nIssue + '，有效样本 ' + formal.tr.nEff + '）：';
      html += '均值估计 <b>' + fmt(formal.tr.ybar, 4) + '</b>，半宽 ±' + fmt(Math.sqrt(formal.tr.v) * 1.96, 4) + '；';
      if (formalCombine) html += '并入预调查后 <b>' + fmt(formalCombine.ybar, 4) + '</b>（n=' + formalCombine.nEff + '）。';
      html += '</div>';
    }
    el.innerHTML = html;
  }

  function renderFlowExt(el) {
    var tr = pilot.tr, rec = pilot.rec;
    var html = '<h3>预调查结果（扩展口径）<span>种子 ' + pilot.seed + ' · 目标：' + tgtLabel() + '</span></h3>';
    html += '<div class="kv">';
    html += '<span>预调查抽中 <b>' + pilot.nDrawnAll + '</b>，回应 <b>' + pilot.nRespAll + '</b></span>';
    html += '<span>估计' + tgtLabel() + ' <b>' + (cfg.target === 'prop' ? fmt(tr.ybar, 4) : fmtHalf(tr.ybar)) + '</b></span>';
    if (cfg.target === 'prop') html += '<span>真实比例 p <b>' + pop.pTrue.toFixed(4) + '</b></span>';
    html += '<span>预调查名义 DEFF 估计 <b>' + (isFinite(pilot.deffHat) ? pilot.deffHat.toFixed(3) : '—') + '</b></span>';
    html += '<span>发放放大回应率 <b>' + (pilot.rrEff * 100).toFixed(1) + '%</b>' + (state.labRr < 0.999999 ? '（取总体平均回应率）' : '（取预期响应率滑块）') + '</span>';
    html += '</div>';
    html += '<div class="kv">';
    html += '<span>按目标半宽 ±' + fmtHalf(state.tol) + '（' + tgtLabel() + '尺度）需有效样本 <b>' + rec.nEff + '</b></span>';
    html += '<span>需发放 <b>' + rec.nIssue + '</b></span>';
    html += '<span>预计半宽 <b>±' + fmtHalf(rec.halfAtN) + '</b></span>';
    html += '</div>';

    /* 批次表 */
    var bs = Math.max(10, state.batchSize), nIssue = rec.nIssue, batchRows = [];
    var cum = 0, bi = 0;
    var meanPhi = pilot.rrEff;
    /* 用预调查估计的层内离散度构造规划总体，批次表半宽与推荐样本量同口径 */
    var spopP = {};
    for (var k in ensureSpop()) spopP[k] = ensureSpop()[k];
    spopP.strata = pop.strata.map(function (s, h) { return { count: s.count, mean: s.mean, sd: pilot.sdArr[h] || s.sd, idx: s.idx }; });
    if (cfg.target === 'prop' && pilot.est.pArr) {
      spopP.zStrata = spopP.zStrata.map(function (z, h) {
        var ph = pilot.est.pArr[h];
        return { mean: ph, sd: Math.sqrt(ph * (1 - ph)), var1: ph * (1 - ph) };
      });
      spopP.zVar1 = Math.max(0.005, Math.min(0.995, pilot.est.pHat)) * (1 - Math.max(0.005, Math.min(0.995, pilot.est.pHat)));
    }
    while (cum < nIssue && bi < 100) {
      bi++;
      cum = Math.min(nIssue, cum + bs);
      var nExp = Math.round(cum * meanPhi), bHalf = NaN;
      if (nExp >= 4) {
        var bc = cfgRW(); bc.n = nExp; bc.adj = 'none';
        var bth = RW.theory(spopP, RW.makePlan(spopP, bc), bc);
        bHalf = bth.se * SL.tCrit975(Math.max(1, bth.df));
      }
      batchRows.push({ i: bi, cum: cum, nExp: nExp, half: bHalf, done: cum >= nIssue });
    }
    html += '<table class="tbl"><thead><tr><th>批次</th><th>累计发放</th><th>预计有效</th><th>预计半宽</th><th>状态</th></tr></thead><tbody>';
    for (var r = 0; r < Math.min(batchRows.length, 30); r++) {
      var br = batchRows[r];
      html += '<tr><td>' + br.i + '</td><td>' + br.cum + '</td><td>' + br.nExp + '</td><td>' + (isFinite(br.half) ? fmtHalf(br.half) : '—') + '</td><td>' + (br.done ? '达到目标发放量' : '继续追加') + '</td></tr>';
    }
    html += '</tbody></table>';

    if (formal && formal.ext) {
      var ft = formal.tr;
      html += '<div class="sub2" style="border-top:1px solid #e6eaf0;padding-top:8px"><b>正式调查结果</b>：计划发放 ' + rec.nIssue + '，单次抽中 ' + ft.nDrawn + '，有效回应 ' + ft.nEff + '；';
      html += '正式估计' + tgtLabel() + ' <b>' + (cfg.target === 'prop' ? fmt(ft.ybar, 4) : fmtHalf(ft.ybar)) + '</b>，区间半宽 ±' + fmtHalf(Math.sqrt(ft.v) * (state.target === 'prop' && state.interval === 'wilson' ? (ft.hi - ft.lo) / (2 * Math.max(1e-12, Math.sqrt(ft.v))) / SL.tCrit975(Math.max(1, ft.df)) : SL.tCrit975(Math.max(1, ft.df)))) + '，是否盖住真值 <b>' + (ft.lo <= curTruth() && curTruth() <= ft.hi ? '是' : '否') + '</b>；';
      html += '重复 ' + formal.sim.R + ' 次覆盖率 <b>' + (formal.sim.coverage * 100).toFixed(1) + '%</b>。';
      if (formalCombine) html += '<br>并入预调查后估计 <b>' + (cfg.target === 'prop' ? fmt(formalCombine.ybar, 4) : fmtHalf(formalCombine.ybar)) + '</b>，合并区间半宽 ±' + fmtHalf(formalCombine.half) + '（逆方差加权，合计有效回应 n=' + formalCombine.nEff + '）。';
      html += '</div>';
    }
    html += '<div class="sub2">批次表按预调查估计的层内离散度（名义方差）推算，与上方推荐样本量同一口径，不含非概率或 MNAR 残余偏差；扩展情境下合并预调查采用逆方差加权（1/v）。可点上方「导出样本清单 CSV」查看本次正式调查每个抽中单元的回应与权重。</div>';
    el.innerHTML = html;
  }

  /* ---------- 台账与导出 ---------- */
  function ledgerPush(rec) {
    ledger.unshift(rec);
    if (ledger.length > 50) ledger = ledger.slice(0, 50);
    try { localStorage.setItem('sld_ledger', JSON.stringify(ledger)); } catch (e) {}
    $('vLedger').textContent = ledger.length + ' 条';
  }

  function download(name, text) {
    var blob = new Blob([text], { type: 'text/csv;charset=utf-8' });
    var url = 'data:text/csv;charset=utf-8,' + encodeURIComponent(text);
    var a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { document.body.removeChild(a); }, 100);
  }

  /* ---------- 主刷新 ---------- */
  var pendingRefresh = null;
  function scheduleRefresh() {
    if (pendingRefresh) return;
    pendingRefresh = setTimeout(function () { pendingRefresh = null; refresh(); }, 60);
  }

  function refresh() {
    pop = SL.buildPopulation({
      N: state.N, H: state.H, d: state.d, sv: state.sv, skew: state.skew,
      order: state.order, seed: state.seed, clusterSize: state.clusterSize
    });
    ensureSpop();

    if (isExt()) {
      var spop = ensureSpop(), cfg = cfgRW();
      plan = RW.makePlan(spop, cfg);
      sim = RW.simulate(spop, plan, cfg, state.R, state.seed);
    } else {
      plan = SL.makePlan(pop, state.method, state.n, state.clusterSize, state.costRatio);
      sim = SL.simulate(pop, plan, state.R, state.seed);
    }

    syncLabels();
    renderStats();
    renderTol();
    renderNotes();
    renderFlow();
    drawPop();
    drawDist();
    drawCI();
    drawSE();
    renderAdjBox();
  }

  function clampState() {
    var maxH = SL.maxLayers(state.N);
    if (state.H > maxH) state.H = maxH;
    if (state.H < 1) state.H = 1;
    var nMin = state.method === 'strat_prop' || state.method === 'strat_neyman' || state.method === 'strat_cost' || state.method === 'quota' ? Math.min(500, 2 * state.H) : 10;
    if (state.n < nMin) state.n = nMin;
    var nMax = Math.min(500, Math.floor(state.N * 0.5));
    if (state.n > nMax) state.n = nMax;
    var bMax = Math.max(2, Math.floor(state.N / 4));
    if (state.clusterSize > bMax) state.clusterSize = bMax;
  }

  function syncLabels() {
    $('vH').textContent = state.H;
    $('fH').value = state.H;
    $('fH').max = SL.maxLayers(state.N);
    $('vSkew').textContent = state.skew === 0 ? '等容量' : state.skew.toFixed(2);
    $('fSkew').value = state.skew;
    $('vD').textContent = state.d.toFixed(1) + ' σ';
    $('fd').value = state.d;
    $('vS').textContent = state.sv.toFixed(2);
    $('fsv').value = state.sv;
    $('vN').textContent = state.N;
    $('fN').value = state.N;
    $('vn').textContent = state.n;
    $('fn').value = state.n;
    $('hintN').textContent = '抽样比 n/N = ' + (100 * state.n / state.N).toFixed(1) + '%' + (plan && plan.nEff !== state.n ? '；实际入样 ' + plan.nEff : '');
    $('vc').textContent = state.costRatio.toFixed(1);
    $('fc').value = state.costRatio;
    $('vb').textContent = state.clusterSize;
    $('fb').value = state.clusterSize;
    $('vTol').textContent = state.target === 'prop' ? state.tol.toFixed(3) : (state.target === 'total' ? state.tol.toFixed(0) : state.tol.toFixed(2));
    $('fTol').value = state.tol;

    /* 扩展字段 */
    $('vP0').textContent = state.p0.toFixed(3);
    $('fP0').value = state.p0;
    $('vBCv').textContent = state.bCv.toFixed(2);
    $('fBCv').value = state.bCv;
    $('vQBias').textContent = state.qBias.toFixed(2);
    $('fQBias').value = state.qBias;
    $('vLabRr').textContent = (state.labRr * 100).toFixed(0) + '%';
    $('fLabRr').value = Math.round(state.labRr * 100);
    $('vBiasNr').textContent = state.biasNr.toFixed(2);
    $('fBiasNr').value = state.biasNr;
    $('vMnar').textContent = state.mnar.toFixed(2);
    $('fMnar').value = state.mnar;

    var prop = state.target === 'prop', total = state.target === 'total';
    $('fld_p0').style.display = prop ? '' : 'none';
    $('fld_interval').style.display = prop ? '' : 'none';
    $('fld_bcv').style.display = state.method === 'pps' || state.method === 'cluster' ? '' : 'none';
    $('fld_qbias').style.display = state.method === 'quota' ? '' : 'none';
    $('fld_biasnr').style.display = state.labRr < 0.999999 ? '' : 'none';
    $('fld_mnar').style.display = state.labRr < 0.999999 ? '' : 'none';
    $('fld_adj').style.display = state.labRr < 0.999999 || state.method === 'quota' ? '' : 'none';

    if (state.method === 'pps') {
      $('hintB').textContent = '每次抽中群后在群内抽 ' + state.clusterSize + ' 个单元；样本量 n 折算为抽群抽次';
    } else {
      $('hintB').textContent = '每群 ' + state.clusterSize + ' 个单元，群内全部调查';
    }

    /* tol 滑块量程随目标指标切换 */
    var tMin, tMax, tStep;
    if (prop) { tMin = 0.005; tMax = 0.15; tStep = 0.005; if (state.tol > 0.2 || state.tol < 0.01) state.tol = 0.04; }
    else if (total) { tMin = 100; tMax = 8000; tStep = 100; if (state.tol < 50) state.tol = 1200; }
    else { tMin = 0.01; tMax = 1; tStep = 0.01; if (state.tol > 2) state.tol = 0.2; }
    $('fTol').min = tMin; $('fTol').max = tMax; $('fTol').step = tStep;
    $('fTol2').min = tMin; $('fTol2').max = tMax; $('fTol2').step = tStep;
    $('vTol2').textContent = prop ? state.tol.toFixed(3) : (total ? state.tol.toFixed(0) : state.tol.toFixed(2));
    $('fTol2').value = state.tol;
    $('hintTol').style.fontWeight = '400';

    var btns = $('methods').querySelectorAll('button');
    for (var i = 0; i < btns.length; i++) btns[i].classList.toggle('on', btns[i].getAttribute('data-v') === state.method);

    segOn('segOrder', state.order);
    segOn('segR', String(state.R));
    segOn('segStage', state.stage);
    segOn('segTarget', state.target);
    segOn('segInterval', state.interval);
    segOn('segAdj', state.adj);

    $('fld_cost').classList.toggle('disabled', state.method !== 'strat_cost');
    $('fld_b').style.display = state.method === 'cluster' || state.method === 'pps' ? '' : 'none';

    $('pilotBox').style.display = state.stage === 'design' ? 'none' : '';
    $('formalBox').style.display = state.stage === 'formal' ? '' : 'none';
    $('vPilotN').textContent = state.pilotN;
    $('fPilotN').value = state.pilotN;
    $('vRr').textContent = (state.rr * 100).toFixed(0) + '%';
    $('fRr').value = Math.round(state.rr * 100);
    $('vBatch').textContent = state.batchSize;
    $('fBatch').value = state.batchSize;
    $('fMerge').checked = state.merge;
    $('labPilotN').textContent = state.method === 'cluster' ? '预调查抽群数' : '预调查样本量';
    $('hintPilotN').textContent = state.method === 'cluster' ?
      '整群按群数抽，每层至少 2 个群才有自由度' : '至少覆盖每层 2 个，否则层内方差估不出来';
    $('vLedger').textContent = ledger.length + ' 条';
  }

  function segOn(id, v) {
    var el = $(id);
    if (!el) return;
    var bs = el.querySelectorAll('button');
    for (var i = 0; i < bs.length; i++) bs[i].classList.toggle('on', bs[i].getAttribute('data-v') === v);
  }

  function bindRange(id, key, parse) {
    $(id).addEventListener('input', function () {
      state[key] = parse ? parse($(this).value) : Number($(this).value);
      clampState();
      scheduleRefresh();
    });
  }
  function bindSeg(id, key, parse) {
    var el = $(id);
    el.addEventListener('click', function (e) {
      var b = e.target.closest('button');
      if (!b) return;
      state[key] = parse ? parse(b.getAttribute('data-v')) : b.getAttribute('data-v');
      clampState();
      refresh();
    });
  }

  bindRange('fH', 'H');
  bindRange('fSkew', 'skew');
  bindRange('fd', 'd');
  bindRange('fsv', 'sv');
  bindRange('fN', 'N');
  bindRange('fn', 'n');
  bindRange('fc', 'costRatio');
  bindRange('fb', 'clusterSize');
  bindRange('fTol', 'tol');
  bindRange('fTol2', 'tol');
  bindRange('fPilotN', 'pilotN');
  bindRange('fRr', 'rr', function (v) { return Number(v) / 100; });
  bindRange('fBatch', 'batchSize');
  bindRange('fP0', 'p0');
  bindRange('fBCv', 'bCv');
  bindRange('fQBias', 'qBias');
  bindRange('fLabRr', 'labRr', function (v) { return Number(v) / 100; });
  bindRange('fBiasNr', 'biasNr');
  bindRange('fMnar', 'mnar');

  bindSeg('segOrder', 'order');
  bindSeg('segR', 'R');
  bindSeg('segStage', 'stage');
  bindSeg('segTarget', 'target', function (v) {
    /* 切指标时把 tol 调到该指标下合理的默认量程 */
    if (v === 'prop' && state.tol > 0.2) state.tol = 0.04;
    if (v === 'total' && state.tol < 50) state.tol = 1200;
    if (v === 'mean' && (state.tol > 2 || state.tol < 0.01)) state.tol = 0.2;
    return v;
  });
  bindSeg('segInterval', 'interval');
  bindSeg('segAdj', 'adj');

  $('methods').addEventListener('click', function (e) {
    var b = e.target.closest('button');
    if (!b) return;
    state.method = b.getAttribute('data-v');
    clampState();
    refresh();
  });

  $('fSeed').addEventListener('change', function () {
    state.seed = Math.max(1, Math.floor(Number($(this).value) || 1));
    refresh();
  });
  $('btnSeed').addEventListener('click', function () {
    state.seed = Math.floor(Math.random() * 900000) + 1000;
    $('fSeed').value = state.seed;
    refresh();
  });

  $('btnRun').addEventListener('click', function () {
    state.seed = state.seed + 1;
    $('fSeed').value = state.seed;
    refresh();
    var r = sim;
    var th = isExt() ? RW.theory(ensureSpop(), plan, cfgRW()) : SL.theory(pop, plan);
    ledgerPush({
      time: new Date().toLocaleString(), src: isExt() ? '重新抽样(扩展)' : '重新抽样', method: methodLabel(state.method),
      N: pop.N, H: pop.H, nSet: state.n, nEff: isExt() ? Math.round(r.nEff) : plan.nEff,
      thSE: th.se, empSE: r.empSE, deff: th.deff, cov: r.coverage, half: r.meanWidth / 2,
      note: 'R=' + state.R + '，种子 ' + state.seed + (isExt() ? '，指标 ' + tgtLabel() + '，权重 ' + adjLabel(state.adj) : '')
    });
  });

  $('btnPilot').addEventListener('click', runPilot);
  $('btnFormal').addEventListener('click', runFormal);
  $('fMerge').addEventListener('change', function () {
    state.merge = $('fMerge').checked;
    if (formal && !isExt()) {
      formalCombine = state.merge ? SL.combineTrial(pop, pilot.tr, pilot.plan, formal.tr, formal.plan, state.method, state.clusterSize, state.costRatio) : null;
      renderFlow();
    } else if (formal && formal.ext && pilot) {
      var w0 = 1 / Math.max(1e-18, pilot.tr.v), w1 = 1 / Math.max(1e-18, formal.tr.v);
      var yc = (w0 * pilot.tr.ybar + w1 * formal.tr.ybar) / (w0 + w1), vc = 1 / (w0 + w1);
      formalCombine = state.merge ? { ybar: yc, v: vc, half: SL.tCrit975(Math.max(2, pilot.tr.nEff + formal.tr.nEff - pop.H)) * Math.sqrt(vc), nEff: pilot.tr.nEff + formal.tr.nEff } : null;
      renderFlow();
    }
  });

  /* 导出按钮 */
  $('btnCsv').addEventListener('click', function () {
    var tr = curTruth();
    var head = '序号,样本估计' + tgtLabel() + ',方差估计,区间下限,区间上限,是否盖住真值,实际入样数\n';
    var lines = [];
    for (var i = 0; i < sim.R; i++) {
      lines.push((i + 1) + ',' + sim.means[i] + ',' + sim.vars[i] + ',' + sim.lo[i] + ',' + sim.hi[i] + ',' + (sim.cov[i] ? 1 : 0) + ',' + (isExt() ? Math.round(sim.nEff) : plan.nEff));
    }
    var meta = '# 抽样设计实验室 · R 次重复抽样结果\n# 目标指标：' + tgtLabel() + '；目标指标真值=' + tr + '\n# 方法=' + methodLabel(state.method) + '，N=' + pop.N + '，H=' + pop.H + '，n=' + state.n + '，R=' + sim.R + '，种子=' + state.seed +
      (isExt() ? '\n# 扩展参数：p0=' + state.p0 + '，模拟回应率=' + state.labRr + '，权重调整=' + state.adj : '') + '\n';
    download('抽样结果_' + state.method + '_R' + sim.R + '.csv', meta + head + lines.join('\r\n'));
  });

  function unitRows(tr, tag) {
    var lines = [];
    if (tr.drawnPos) {
      /* 扩展抽样：10 列清单，含二项指标、辅助组、回应标记与调整后权重 */
      var spop = ensureSpop(), arr = tr.drawnPos, n = arr.length;
      for (var i = 0; i < n; i++) {
        var p = arr[i], h = pop.layer[p] + 1;
        var gName = spop.grpNames[spop.grp[p]] || ('组' + (tr.drawnGrp ? tr.drawnGrp[i] : 0));
        lines.push((i + 1) + ',' + (p + 1) + ',' + h + ',' + (spop.uGroup[p] + 1) + ',' + gName + ',' +
          Number(spop.y[p]).toFixed(6) + ',' + spop.z[p] + ',' +
          Number(tr.drawnW0[i]).toFixed(6) + ',' + (tr.drawnResp[i] ? 1 : 0) + ',' + Number(tr.drawnW[i]).toFixed(6));
      }
      var hExt = '序号,单元位置,所属层,所在群,辅助规模组,观测值y,二项指标z,原设计权重,是否回应,调整后权重';
      var metaE = '# 抽样设计实验室 · 样本清单（扩展口径，共 10 列）\n' +
        '# 阶段,' + (tag === 'pilot' ? '预调查' : (tag === 'now' ? '即时抽样' : '正式调查')) + '\n' +
        '# 目标指标,' + tgtLabel() + '；真值=' + curTruth() + '\n' +
        '# 方法=' + methodLabel(state.method) + '，模拟回应率=' + state.labRr + '，权重调整=' + adjLabel(state.adj) + '\n' +
        '# 说明：未回应单元保留在清单中（是否回应=0），其调整后权重记为 0；二项指标 z 是扩展生成的 0/1 变量\n';
      return metaE + hExt + '\r\n' + lines.join('\r\n');
    }
    var idx = tr.idx || [], n0 = idx.length, m = state.method;
    for (var j = 0; j < n0; j++) {
      var p2 = idx[j], h2 = pop.layer[p2] + 1;
      var inP, w0, grp2 = '';
      if (m === 'strat_prop' || m === 'strat_neyman' || m === 'strat_cost') {
        var nhH = plan.nh ? plan.nh[h2 - 1] : (n0 / pop.H);
        inP = nhH / pop.strata[h2 - 1].count;
        w0 = 1 / inP;
      } else if (m === 'cluster') {
        var M = Math.ceil(pop.N / state.clusterSize);
        inP = plan.m / M;
        w0 = 1 / inP;
        grp2 = Math.floor((p2 - (pop.strataOffset ? pop.strataOffset[0] : 0)) / 1);
      } else {
        inP = n0 / pop.N;
        w0 = 1 / inP;
      }
      lines.push((j + 1) + ',' + (p2 + 1) + ',' + h2 + ',' + grp2 + ',' + Number(pop.y[p2]).toFixed(6) + ',' + inP.toFixed(8) + ',' + w0.toFixed(4));
    }
    var h7 = '序号,单元位置,所属层,所在群,观测值,入样概率,设计权重';
    var meta7 = '# 抽样设计实验室 · 样本清单\n' +
      '# 生成时间,' + new Date().toLocaleString() + '\n' +
      '# 阶段,' + (tag === 'pilot' ? '预调查' : (tag === 'now' ? '即时抽样' : '正式调查')) + '\n' +
      '# 总体,N=' + pop.N + '; H=' + pop.H + '; d=' + state.d + '; s=' + state.sv + '; 层容量偏斜=' + state.skew + '; 排列=' + (state.order === 'sorted' ? '按值升序' : '随机打乱') + '; 种子=' + state.seed + '\n' +
      '# 设计,' + methodLabel(m) + '; 设定样本量=' + state.n + '; 实际入样=' + n0 + '; 群大小=' + state.clusterSize + '\n' +
      '# 说明,入样概率按等概率设计取 n/N；分层按 N_h/n_h；整群按 m/M；设计权重为入样概率的倒数\n';
    return meta7 + h7 + '\r\n' + lines.join('\r\n');
  }

  $('btnSample').addEventListener('click', function () {
    if (lastUnits && !!lastUnits.ext !== isExt()) lastUnits = null;
    if (!lastUnits) {
      var trNow;
      if (isExt()) {
        var sp = ensureSpop(), c = cfgRW(), b = RW.makeBuf(sp);
        trNow = RW.oneTrial(sp, plan, c, SL.mulberry32(state.seed >>> 0), b, true);
        lastUnits = { tr: trNow, tag: 'now', plan: plan, ext: true };
      } else {
        trNow = SL.oneTrial(pop, plan, SL.mulberry32(state.seed >>> 0), null, true);
        lastUnits = { tr: trNow, tag: 'now', plan: plan };
      }
    }
    if (lastUnits.tr.drawnPos) {
      download('样本清单_' + (lastUnits.tag === 'pilot' ? '预调查' : (lastUnits.tag === 'now' ? '即时抽样' : '正式调查')) + '_' + state.method + '_' + lastUnits.tr.drawnPos.length + '单元.csv', unitRows(lastUnits.tr, lastUnits.tag));
      return;
    }
    var tagCn = lastUnits.tag === 'pilot' ? '预调查' : (lastUnits.tag === 'now' ? '即时抽样' : '正式调查');
    download('样本清单_' + tagCn + '_' + state.method + '_n' + plan.nEff + '.csv', unitRows(lastUnits.tr, lastUnits.tag));
  });

  $('btnPlan').addEventListener('click', function () {
    var obj = {
      name: '抽样设计实验室方案',
      savedAt: new Date().toISOString(),
      state: {
        N: state.N, H: state.H, d: state.d, sv: state.sv, skew: state.skew, order: state.order, seed: state.seed,
        method: state.method, n: state.n, clusterSize: state.clusterSize, costRatio: state.costRatio, R: state.R, tol: state.tol,
        stage: state.stage, pilotN: state.pilotN, rr: state.rr, merge: state.merge, batchSize: state.batchSize,
        target: state.target, interval: state.interval, p0: state.p0, labRr: state.labRr, biasNr: state.biasNr, mnar: state.mnar,
        adj: state.adj, bCv: state.bCv, qBias: state.qBias
      },
      population: {
        N: pop.N, H: pop.H, muTrue: pop.muTrue, sdTrue: Math.sqrt(pop.varPop1),
        targetTruth: curTruth(), targetLabel: tgtLabel(),
        layerSizes: pop.strata.map(function (s) { return s.count; }),
        layerMeans: pop.strata.map(function (s) { return Number(s.mean.toFixed(6)); }),
        layerSds: pop.strata.map(function (s) { return Number(s.sd.toFixed(6)); })
      },
      plan: {
        n: plan.n, nEff: plan.nEff, nh: plan.nh ? Array.from(plan.nh) : null, mh: plan.mh ? Array.from(plan.mh) : null,
        m: plan.m || null, warn: plan.warn || ''
      },
      lastResult: {
        empSE: sim.empSE, meanV: sim.meanV, coverage: sim.coverage, meanWidth: sim.meanWidth, bias: sim.bias, deffEmp: sim.deffEmp
      },
      pilot: pilot ? { nEff: pilot.tr.nEff, rec: pilot.rec, sdEst: pilot.sdArr || null } : null,
      formal: formal ? { nEff: formal.tr.nEff, rec: formal.rec, ybar: formal.tr.ybar } : null
    };
    var blob = new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = '抽样方案_' + state.method + '.json';
    document.body.appendChild(a); a.click();
    setTimeout(function () { document.body.removeChild(a); }, 100);
  });

  function ledgerCsv() {
    var head = '时间,来源,方法,N,层数H,设定样本n,实际样本量,理论SE,经验SE,DEFF,覆盖率,平均半宽,备注';
    var lines = [];
    for (var i = 0; i < ledger.length; i++) {
      var r = ledger[i];
      var cells = [r.time, r.src, r.method, r.N, r.H, r.nSet, r.nEff, r.thSE, r.empSE, r.deff, r.cov, r.half, r.note];
      lines.push(cells.map(function (x) { var s = x == null ? '' : String(x); return '"' + s.replace(/"/g, '""') + '"'; }).join(','));
    }
    return '\uFEFF' + head + '\r\n' + lines.join('\r\n');
  }

  $('btnLedger').addEventListener('click', function () {
    download('抽样运行记录_' + ledger.length + '条.csv', ledgerCsv());
  });
  $('btnLedgerClear').addEventListener('click', function () {
    ledger = [];
    try { localStorage.removeItem('sld_ledger'); } catch (e) {}
    $('vLedger').textContent = '0 条';
  });

  /* ---------- 预设 ---------- */
  var PRESETS = [
    { N: 5000, H: 4, d: 5, sv: 0.2, skew: 0, order: 'random', method: 'strat_prop', n: 120, tol: 0.2 },
    { N: 5000, H: 3, d: 1, sv: 0.5, skew: 0, order: 'sorted', method: 'cluster', n: 120, clusterSize: 20, tol: 0.3 },
    { N: 5000, H: 3, d: 2, sv: 0.8, skew: 0, order: 'random', method: 'strat_neyman', n: 120, tol: 0.2 },
    { N: 5000, H: 3, d: 0, sv: 0.5, skew: 0, order: 'sorted', method: 'sys', n: 100, tol: 0.2 },
    { N: 5000, H: 3, d: 3, sv: 0.7, skew: 0, order: 'random', method: 'strat_cost', n: 120, costRatio: 9, tol: 0.2 },
    { N: 5000, H: 3, d: 3, sv: 0.5, skew: 0, order: 'random', method: 'srs_wor', n: 120, tol: 0.15 },
    { N: 6000, H: 12, d: 5, sv: 0.4, skew: 0.4, order: 'random', method: 'strat_prop', n: 120, tol: 0.3 },
    { N: 5000, H: 6, d: 4, sv: 0.6, skew: 1, order: 'random', method: 'strat_neyman', n: 120, tol: 0.2 },
    /* 实地情境扩展预设 */
    { target: 'prop', interval: 'wald', p0: 0.008, method: 'srs_wor', n: 200, tol: 0.015 },
    { method: 'pps', bCv: 0.5, clusterSize: 10, n: 240, tol: 0.25 },
    { method: 'strat_prop', labRr: 0.65, biasNr: 0.6, mnar: 0.15, adj: 'rake', n: 180, tol: 0.3 },
    { method: 'strat_prop', labRr: 0.65, biasNr: 0.6, mnar: 0.85, adj: 'rake', n: 180, tol: 0.25 },
    { method: 'quota', qBias: 0.45, adj: 'none', n: 150, tol: 0.25 },
    { method: 'strat_prop', labRr: 0.6, biasNr: 0.5, mnar: 0.15, adj: 'rake', n: 160, stage: 'formal', pilotN: 50, rr: 0.6, _autoPilot: true }
  ];

  document.getElementById('tryGrid').addEventListener('click', function (e) {
    var b = e.target.closest('button');
    if (!b) return;
    var idx = Number(b.getAttribute('data-preset'));
    var p = PRESETS[idx];
    if (!p) return;
    /* 先恢复全部默认，再叠加预设指定值，避免点回课堂预设后残留扩展参数 */
    for (var k0 in EXT_DEFAULTS) state[k0] = EXT_DEFAULTS[k0];
    var baseDef = { N: 5000, H: 3, d: 3, sv: 0.5, skew: 0, order: 'random', costRatio: 1, clusterSize: 20, stage: 'design' };
    for (var k1 in baseDef) state[k1] = baseDef[k1];
    for (var k2 in p) if (k2 !== '_autoPilot') state[k2] = p[k2];
    pilot = null; formal = null; formalCombine = null; lastUnits = null;
    clampState();
    refresh();
    if (p._autoPilot) runPilotExt(ensureSpop());
  });

  window.addEventListener('resize', function () { drawPop(); drawDist(); drawCI(); drawSE(); });

  refresh();
})();
