/*
 * 抽样设计实验室 · 界面与绘图
 */
(function () {
  'use strict';

  var LAYER_COLORS = ['#1b3a5c', '#2a5b8c', '#3d7cb0', '#659cc8', '#93bcdd', '#c3dbee'];
  /* 层数不设上限后，固定的 6 个色号不够用；按层序在明度上连续插值，
     24 层也能分辨相邻两层。 */
  function layerColor(h, H) {
    if (H <= 1) return LAYER_COLORS[2];
    var t = h / (H - 1);
    var l = 0.24 + 0.56 * t;
    var s = 0.44 - 0.10 * t;
    return 'hsl(210, ' + Math.round(s * 100) + '%, ' + Math.round(l * 100) + '%)';
  }
  var FONT = '10.5px system-ui, -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif';
  var INK3 = '#8b95a5';
  var ACCENT = '#d1653a';

  var state = {
    N: 5000, H: 3, d: 3, sv: 0.5, skew: 0, order: 'random', seed: 2024,
    method: 'srs_wor', n: 120, clusterSize: 20, R: 2000, runSeq: 0, tol: 0.2, costRatio: 3,
    stage: 'design', pilotN: 40, pilotAuto: true, rr: 0.8, batch: 100, merge: true,
    /* 实地情境扩展字段：默认值全部处于关闭态，保证默认路径与原版逐位一致 */
    target: 'mean', interval: 'wald', p0: 0.32, labRr: 1, biasNr: 0.5, mnar: 0.15,
    adj: 'none', bCv: 0, qBias: 0.45
  };

  var pop = null, plan = null, sim = null, th = null;
  var spop = null, spopKey = '';
  var adjCache = { key: '', html: '' }, adjTimer = null, adjRunning = false;
  var popKey = '';
  var seCache = { key: '', data: null };

  function $(id) { return document.getElementById(id); }
  var cvPop = $('cvPop'), cvDist = $('cvDist'), cvCI = $('cvCI'), cvSE = $('cvSE');

  /* ---- 画布基础 ---- */
  function setupCanvas(cv) {
    var dpr = window.devicePixelRatio || 1;
    var w = cv.clientWidth || 400;
    var h = cv.clientHeight || 216;
    cv.width = Math.max(1, Math.round(w * dpr));
    cv.height = Math.max(1, Math.round(h * dpr));
    var ctx = cv.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.font = FONT;
    return { ctx: ctx, w: w, h: h };
  }

  function fmt(x, d) {
    if (!isFinite(x)) return '—';
    return Number(x).toFixed(d == null ? 4 : d);
  }

  function drawXAxis(ctx, xmin, xmax, yPos, padL, iw, ticks, digits) {
    ctx.font = FONT;
    ctx.fillStyle = INK3;
    ctx.textBaseline = 'top';
    var d = digits == null ? 1 : digits;
    for (var k = 0; k <= ticks; k++) {
      var xv = xmin + (xmax - xmin) * k / ticks;
      var px = padL + iw * k / ticks;
      var txt = xv.toFixed(d);
      ctx.textAlign = k === 0 ? 'left' : (k === ticks ? 'right' : 'center');
      ctx.fillText(txt, px, yPos);
    }
  }

  /* ---- 扩展引擎适配 ---- */
  function isExt() {
    return state.method === 'pps' || state.method === 'quota' ||
      state.target !== 'mean' || state.labRr < 0.999999 || state.adj !== 'none';
  }
  function cfgRW() {
    return RW.normCfg({
      method: state.method, n: state.n, clusterSize: state.clusterSize, costRatio: state.costRatio,
      target: state.target, interval: state.interval, rr: state.labRr,
      biasNr: state.biasNr, adj: state.adj, qBias: state.qBias, bCv: state.bCv
    });
  }
  function ensureSpop() {
    if (!isExt()) { spop = null; return null; }
    var k = [state.N, state.H, state.d, state.sv, state.skew, state.order, state.seed, state.clusterSize,
      state.p0, state.labRr, state.biasNr, state.mnar, state.qBias, state.bCv].join('|');
    if (k !== spopKey || !spop) {
      spop = RW.enrich(pop, {
        seed: state.seed, p0: state.p0, rr: state.labRr, biasNr: state.biasNr,
        mnar: state.mnar, qBias: state.qBias, bCv: state.bCv
      });
      spopKey = k;
    }
    return spop;
  }
  function curTruth() {
    return (sim && typeof sim.truth === 'number') ? sim.truth : pop.muTrue;
  }
  function tgtLabel() {
    return state.target === 'prop' ? '比例' : (state.target === 'total' ? '总量' : '均值');
  }
  function fmtHalf(x) { return fmt(x, state.target === 'prop' ? 4 : (Math.abs(x) > 100 ? 1 : 3)); }

  /* ---- 图一：总体分布 ---- */
  function drawPop() {
    var c = setupCanvas(cvPop);
    var ctx = c.ctx, W = c.w, Hh = c.h;
    var padL = 30, padR = 12, padT = 12, padB = 20;
    var iw = W - padL - padR, ih = Hh - padT - padB;
    var isPr = !!(spop && state.target === 'prop');
    var y = isPr ? spop.z : pop.y, N = pop.N, i, b, h;

    var mn = Infinity, mx = -Infinity;
    for (i = 0; i < N; i++) { if (y[i] < mn) mn = y[i]; if (y[i] > mx) mx = y[i]; }
    var span = (mx - mn) || 1;
    mn -= span * 0.03; mx += span * 0.03;

    var nb = isPr ? 2 : Math.max(16, Math.min(44, Math.round(Math.sqrt(N) / 2.2)));
    if (isPr) { mn = -0.5; mx = 1.5; }
    var bw = (mx - mn) / nb;
    var counts = [];
    for (b = 0; b < nb; b++) { counts.push(new Array(pop.H).fill(0)); }
    for (i = 0; i < N; i++) {
      var bin = Math.floor((y[i] - mn) / bw);
      if (bin < 0) bin = 0;
      if (bin >= nb) bin = nb - 1;
      counts[bin][pop.layer[i]]++;
    }
    var maxC = 1;
    for (b = 0; b < nb; b++) {
      var t = 0;
      for (h = 0; h < pop.H; h++) t += counts[b][h];
      if (t > maxC) maxC = t;
    }
    maxC *= 1.06;

    for (b = 0; b < nb; b++) {
      var bwCol = isPr ? Math.min(96, iw * 0.2) : 0;
      var cxCol = isPr ? (padL + (b === 0 ? 0.25 : 0.75) * iw) : 0;
      var x0 = isPr ? (cxCol - bwCol / 2) : (padL + (b / nb) * iw);
      var x1 = isPr ? (cxCol + bwCol / 2) : (padL + ((b + 1) / nb) * iw - 0.8);
      var acc = 0, totB = 0;
      for (h = 0; h < pop.H; h++) totB += counts[b][h];
      for (h = 0; h < pop.H; h++) {
        var ch = counts[b][h];
        if (!ch) continue;
        var yTop = padT + ih - ((acc + ch) / maxC) * ih;
        var yBot = padT + ih - (acc / maxC) * ih;
        ctx.fillStyle = layerColor(h, pop.H);
        ctx.fillRect(x0, yTop, Math.max(1, x1 - x0), yBot - yTop + 0.4);
        acc += ch;
      }
      if (isPr) {
        var yTopAll = padT + ih - (totB / maxC) * ih;
        ctx.font = FONT; ctx.fillStyle = '#444'; ctx.textBaseline = 'bottom'; ctx.textAlign = 'center';
        ctx.fillText(totB + ' 人 (' + (totB / N * 100).toFixed(1) + '%)', (x0 + x1) / 2, Math.max(padT + 12, yTopAll - 4));
      }
    }

    /* 真值线（二项类别柱不画竖向位置线，避免把类别间距误读成比例） */
    if (!isPr) {
      var popRefX = pop.muTrue;
      var xmu = padL + ((popRefX - mn) / (mx - mn)) * iw;
      ctx.strokeStyle = ACCENT;
      ctx.lineWidth = 1.4;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(xmu, padT);
      ctx.lineTo(xmu, padT + ih);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    /* 坐标 */
    ctx.strokeStyle = '#dfe4ec';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(padL, padT + ih + 0.5);
    ctx.lineTo(padL + iw, padT + ih + 0.5);
    ctx.stroke();

    if (isPr) {
      ctx.font = FONT; ctx.fillStyle = INK3; ctx.textBaseline = 'top';
      ctx.textAlign = 'center';
      ctx.fillText('0（未发生）', padL + iw * 0.25, Hh - 13);
      ctx.fillText('1（发生）', padL + iw * 0.75, Hh - 13);
    } else drawXAxis(ctx, mn, mx, Hh - 13, padL, iw, 4, 1);
    ctx.fillStyle = INK3;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'top';
    ctx.fillText(String(Math.round(maxC)), padL - 5, padT);
    ctx.textBaseline = 'middle';
    ctx.fillText(String(Math.round(maxC / 2)), padL - 5, padT + ih / 2);
    ctx.textBaseline = 'bottom';
    ctx.fillText('0', padL - 5, padT + ih + 2);

    /* μ 标注 */
    ctx.textAlign = xmu > padL + iw - 30 ? 'right' : 'left';
    ctx.fillStyle = ACCENT;
    if (!isPr) ctx.fillText('μ = ' + pop.muTrue.toFixed(2), xmu + (xmu > padL + iw - 30 ? -4 : 4), padT + 2);

    $('popMeta').textContent = isPr ? ('N = ' + pop.N + ' · 发生人数 = ' + Math.round(spop.pTrue * N) + ' · ' + pop.H + ' 层') : ('N = ' + pop.N + ' · σ = ' + pop.sdPop.toFixed(2) + ' · ' + pop.H + ' 层');
  }

  /* ---- 图二：估计值的抽样分布 ---- */
  function drawDist() {
    var c = setupCanvas(cvDist);
    var ctx = c.ctx, W = c.w, Hh = c.h;
    var padL = 30, padR = 12, padT = 14, padB = 20;
    var iw = W - padL - padR, ih = Hh - padT - padB;
    var means = sim.means, R = sim.R, i, b;

    var mn = Infinity, mx = -Infinity;
    for (i = 0; i < R; i++) { if (means[i] < mn) mn = means[i]; if (means[i] > mx) mx = means[i]; }
    var span = (mx - mn) || 1;
    mn -= span * 0.05; mx += span * 0.05;

    var nb = Math.max(18, Math.min(46, Math.round(Math.sqrt(R) / 1.8)));
    var bw = (mx - mn) / nb;
    var counts = new Array(nb).fill(0);
    for (i = 0; i < R; i++) {
      var bin = Math.floor((means[i] - mn) / bw);
      if (bin < 0) bin = 0;
      if (bin >= nb) bin = nb - 1;
      counts[bin]++;
    }
    var maxC = 1;
    for (b = 0; b < nb; b++) if (counts[b] > maxC) maxC = counts[b];

    var sd = sim.empSE;
    var peak = sd > 0 ? R * bw / (sd * Math.sqrt(2 * Math.PI)) : 0;
    maxC = Math.max(maxC, peak) * 1.08;

    for (b = 0; b < nb; b++) {
      var hgt = (counts[b] / maxC) * ih;
      var x0 = padL + (b / nb) * iw;
      var wdt = (iw / nb) - 0.8;
      ctx.fillStyle = 'rgba(63,127,181,0.78)';
      ctx.fillRect(x0, padT + ih - hgt, Math.max(1, wdt), hgt);
    }

    if (sd > 0) {
      ctx.beginPath();
      for (var px = 0; px <= iw; px += 1) {
        var xv = mn + (px / iw) * (mx - mn);
        var dens = Math.exp(-0.5 * Math.pow((xv - sim.meanOfMeans) / sd, 2)) / (sd * Math.sqrt(2 * Math.PI));
        var py = padT + ih - (dens * bw * R / maxC) * ih;
        if (px === 0) ctx.moveTo(padL + px, py); else ctx.lineTo(padL + px, py);
      }
      ctx.strokeStyle = '#5b6675';
      ctx.lineWidth = 1.4;
      ctx.stroke();
    }

    var muRefD = curTruth();
    var xmu = padL + ((muRefD - mn) / (mx - mn)) * iw;
    ctx.strokeStyle = ACCENT;
    ctx.lineWidth = 1.2;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.moveTo(xmu, padT);
    ctx.lineTo(xmu, padT + ih);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.strokeStyle = '#dfe4ec';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(padL, padT + ih + 0.5);
    ctx.lineTo(padL + iw, padT + ih + 0.5);
    ctx.stroke();

    /* x 轴刻度：首尾两端贴边对齐，避免被裁 */
    ctx.font = FONT;
    ctx.fillStyle = INK3;
    ctx.textBaseline = 'top';
    for (var k = 0; k <= 4; k++) {
      var xvv = mn + (mx - mn) * k / 4;
      ctx.textAlign = k === 0 ? 'left' : (k === 4 ? 'right' : 'center');
      ctx.fillText(xvv.toFixed((mx - mn) < 1.5 ? 3 : (Math.abs(xvv) > 1000 ? 0 : 2)), padL + iw * k / 4, Hh - 13);
    }

    $('distMeta').textContent = 'R = ' + R + ' · 估计' + tgtLabel() + '的经验 SE = ' + fmt(sim.empSE, state.target === 'prop' ? 4 : 3);
  }

  /* ---- 图三：置信区间覆盖 ---- */
  function drawCI() {
    var c = setupCanvas(cvCI);
    var ctx = c.ctx, W = c.w, Hh = c.h;
    var padL = 46, padR = 12, padT = 14, padB = 20;
    var bandH = 26, gap = 12;
    var iw = W - padL - padR, ih = Hh - padT - padB - bandH - gap;

    var show = Math.min(100, sim.R);
    var i;
    var ymin = Infinity, ymax = -Infinity;
    for (i = 0; i < show; i++) {
      if (sim.lo[i] < ymin) ymin = sim.lo[i];
      if (sim.hi[i] > ymax) ymax = sim.hi[i];
    }
    var muRefC = curTruth();
    ymin = Math.min(ymin, muRefC);
    ymax = Math.max(ymax, muRefC);
    var m = (ymax - ymin) * 0.07 || 0.1;
    ymin -= m; ymax += m;

    function yOf(v) { return padT + ih - ((v - ymin) / (ymax - ymin)) * ih; }

    /* 真值水平线 */
    var ymu = yOf(muRefC);
    ctx.strokeStyle = ACCENT;
    ctx.lineWidth = 1.2;
    ctx.setLineDash([5, 4]);
    ctx.beginPath();
    ctx.moveTo(padL, ymu);
    ctx.lineTo(padL + iw, ymu);
    ctx.stroke();
    ctx.setLineDash([]);

    var step = iw / show;
    var lw = Math.max(1.4, Math.min(2.4, step * 0.42));
    for (i = 0; i < show; i++) {
      var x = padL + (i + 0.5) * step;
      ctx.strokeStyle = sim.cov[i] ? 'rgba(47,125,79,0.72)' : 'rgba(192,57,43,0.92)';
      ctx.lineWidth = lw;
      ctx.beginPath();
      ctx.moveTo(x, yOf(sim.hi[i]));
      ctx.lineTo(x, yOf(sim.lo[i]));
      ctx.stroke();
    }

    /* y 轴刻度：按数值量级决定小数位 */
    var span2 = ymax - ymin;
    var yd = span2 > 20 ? 1 : (span2 > 2 ? 2 : 3);
    ctx.font = FONT;
    ctx.fillStyle = INK3;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (var k = 0; k <= 4; k++) {
      var yv = ymin + (ymax - ymin) * k / 4;
      ctx.fillText(yv.toFixed(yd), padL - 6, yOf(yv));
    }

    ctx.fillStyle = ACCENT;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'bottom';
    ctx.fillText(state.target === 'prop' ? 'p' : 'μ', padL + 3, ymu - 2);

    ctx.fillStyle = INK3;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText('第 1 次', padL, Hh - 13);
    ctx.textAlign = 'right';
    ctx.fillText('第 ' + show + ' 次', padL + iw, Hh - 13);

    /* ---- 底部条带：全程累积覆盖率（1…R 次），与上方展示的前 100 次不同轴 ---- */
    var bandTop = padT + ih + gap, bandBot = bandTop + bandH;
    var R0 = sim.R, cum = new Float64Array(R0), run = 0;
    for (i = 0; i < R0; i++) { run += sim.cov[i]; cum[i] = run / (i + 1); }
    var clo = (isExt() && sim.coverage < 0.88) ? Math.max(0, Math.floor(sim.coverage * 10) / 10 - 0.1) : 0.90;
    function yCum(p) { return bandBot - ((Math.min(1, Math.max(clo, p)) - clo) / (1 - clo)) * bandH; }

    ctx.fillStyle = 'rgba(27,58,92,0.06)';
    ctx.fillRect(padL, bandTop, iw, bandH);
    ctx.strokeStyle = 'rgba(27,58,92,0.12)';
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(padL, bandTop + 0.5); ctx.lineTo(padL + iw, bandTop + 0.5); ctx.stroke();

    ctx.strokeStyle = 'rgba(209,101,58,0.65)';
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(padL, yCum(0.95));
    ctx.lineTo(padL + iw, yCum(0.95));
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.strokeStyle = '#1b3a5c';
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    for (i = 0; i < R0; i++) {
      var xx = padL + (i + 1) * (iw / R0);
      var yy = yCum(cum[i]);
      if (i === 0) ctx.moveTo(xx, yy); else ctx.lineTo(xx, yy);
    }
    ctx.stroke();

    ctx.font = '9.5px system-ui, -apple-system, "PingFang SC", sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'bottom';
    ctx.fillStyle = INK3;
    var labTxt = '累积覆盖率 1–' + R0 + ' 次';
    ctx.fillText(labTxt, padL, bandTop - 2);
    var labW = ctx.measureText(labTxt).width;
    ctx.fillStyle = '#1b3a5c';
    ctx.fillText((cum[R0 - 1] * 100).toFixed(1) + '%', padL + labW + 6, bandTop - 2);

    $('ciMeta').textContent = '覆盖 ' + (sim.coverage * 100).toFixed(1) + '% · 展示前 ' + show + ' 次';
  }

