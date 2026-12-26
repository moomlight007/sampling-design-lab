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
    stage: 'design', pilotN: 40, pilotAuto: true, rr: 0.8, batch: 100, merge: true
  };

  var pop = null, plan = null, sim = null, th = null;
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

  /* ---- 图一：总体分布 ---- */
  function drawPop() {
    var c = setupCanvas(cvPop);
    var ctx = c.ctx, W = c.w, Hh = c.h;
    var padL = 30, padR = 12, padT = 12, padB = 20;
    var iw = W - padL - padR, ih = Hh - padT - padB;
    var y = pop.y, N = pop.N, i, b, h;

    var mn = Infinity, mx = -Infinity;
    for (i = 0; i < N; i++) { if (y[i] < mn) mn = y[i]; if (y[i] > mx) mx = y[i]; }
    var span = (mx - mn) || 1;
    mn -= span * 0.03; mx += span * 0.03;

    var nb = Math.max(16, Math.min(44, Math.round(Math.sqrt(N) / 2.2)));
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
      var x0 = padL + (b / nb) * iw;
      var x1 = padL + ((b + 1) / nb) * iw - 0.8;
      var acc = 0;
      for (h = 0; h < pop.H; h++) {
        var ch = counts[b][h];
        if (!ch) continue;
        var yTop = padT + ih - ((acc + ch) / maxC) * ih;
        var yBot = padT + ih - (acc / maxC) * ih;
        ctx.fillStyle = layerColor(h, pop.H);
        ctx.fillRect(x0, yTop, Math.max(1, x1 - x0), yBot - yTop + 0.4);
        acc += ch;
      }
    }

    /* 真值线 */
    var xmu = padL + ((pop.muTrue - mn) / (mx - mn)) * iw;
    ctx.strokeStyle = ACCENT;
    ctx.lineWidth = 1.4;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.moveTo(xmu, padT);
    ctx.lineTo(xmu, padT + ih);
    ctx.stroke();
    ctx.setLineDash([]);

    /* 坐标 */
    ctx.strokeStyle = '#dfe4ec';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(padL, padT + ih + 0.5);
    ctx.lineTo(padL + iw, padT + ih + 0.5);
    ctx.stroke();

    drawXAxis(ctx, mn, mx, Hh - 13, padL, iw, 4, 1);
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
    ctx.fillText('μ = ' + pop.muTrue.toFixed(2), xmu + (xmu > padL + iw - 30 ? -4 : 4), padT + 2);

    $('popMeta').textContent = 'N = ' + pop.N + ' · σ = ' + pop.sdPop.toFixed(2) + ' · ' + pop.H + ' 层';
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

    var xmu = padL + ((pop.muTrue - mn) / (mx - mn)) * iw;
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
      ctx.fillText(xvv.toFixed(2), padL + iw * k / 4, Hh - 13);
    }

    $('distMeta').textContent = 'R = ' + R + ' · 经验 SE = ' + fmt(sim.empSE, 3);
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
    ymin = Math.min(ymin, pop.muTrue);
    ymax = Math.max(ymax, pop.muTrue);
    var m = (ymax - ymin) * 0.07 || 0.1;
    ymin -= m; ymax += m;

    function yOf(v) { return padT + ih - ((v - ymin) / (ymax - ymin)) * ih; }

    /* 真值水平线 */
    var ymu = yOf(pop.muTrue);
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
    ctx.fillText('μ', padL + 3, ymu - 2);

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
    var clo = 0.90;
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

  /* ---- 图四：标准误随样本量变化 ---- */
  function drawSE() {
    var c = setupCanvas(cvSE);
    var ctx = c.ctx, W = c.w, Hh = c.h;
    var padL = 48, padR = 14, padT = 14, padB = 26;
    var iw = W - padL - padR, ih = Hh - padT - padB;
    var data = getSeCurve();

    var nMax = Math.min(500, Math.floor(pop.N * 0.5));
    var nMin = 8;
    var xmin = Math.log(nMin), xmax = Math.log(nMax);

    function xOf(v) { return padL + ((Math.log(Math.max(nMin, Math.min(nMax, v))) - xmin) / (xmax - xmin)) * iw; }
    function seSrs(n) { return Math.sqrt(Math.max(1e-9, (1 - n / pop.N)) * pop.varPop1 / n); }

    var ymaxV = 0;
    for (var i = 0; i < data.length; i++) if (data[i].se > ymaxV) ymaxV = data[i].se;
    ymaxV = Math.max(ymaxV, seSrs(nMin)) * 1.1;

    function yOf(v) { return padT + ih - (v / ymaxV) * ih; }

    /* 网格 */
    ctx.strokeStyle = '#eef1f6';
    ctx.lineWidth = 1;
    for (var g = 0; g <= 4; g++) {
      var yy = padT + ih * g / 4;
      ctx.beginPath();
      ctx.moveTo(padL, yy);
      ctx.lineTo(padL + iw, yy);
      ctx.stroke();
    }

    /* SRSWOR 理论曲线 */
    ctx.beginPath();
    for (var px = 0; px <= iw; px += 2) {
      var nv = Math.exp(xmin + (px / iw) * (xmax - xmin));
      var pv = yOf(seSrs(nv));
      if (px === 0) ctx.moveTo(padL + px, pv); else ctx.lineTo(padL + px, pv);
    }
    ctx.strokeStyle = '#9aa5b4';
    ctx.lineWidth = 1.3;
    ctx.setLineDash([5, 4]);
    ctx.stroke();
    ctx.setLineDash([]);

    /* 当前设计的实测点 */
    ctx.beginPath();
    for (i = 0; i < data.length; i++) {
      var xx = xOf(data[i].nEff);
      var yy2 = yOf(data[i].se);
      if (i === 0) ctx.moveTo(xx, yy2); else ctx.lineTo(xx, yy2);
    }
    ctx.strokeStyle = '#25507e';
    ctx.lineWidth = 2;
    ctx.stroke();

    for (i = 0; i < data.length; i++) {
      var cx = xOf(data[i].nEff), cy = yOf(data[i].se);
      ctx.beginPath();
      ctx.arc(cx, cy, 3, 0, Math.PI * 2);
      ctx.fillStyle = '#25507e';
      ctx.fill();
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 1.2;
      ctx.stroke();
    }

    /* 当前 n 位置 */
    var curN = plan.nEff;
    if (curN >= nMin && curN <= nMax) {
      ctx.strokeStyle = 'rgba(209,101,58,0.55)';
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(xOf(curN), padT);
      ctx.lineTo(xOf(curN), padT + ih);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = ACCENT;
      ctx.font = FONT;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText('当前 n', xOf(curN) + 4, padT + 2);
    }

    /* 坐标 */
    ctx.strokeStyle = '#dfe4ec';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(padL, padT + ih + 0.5);
    ctx.lineTo(padL + iw, padT + ih + 0.5);
    ctx.stroke();

    ctx.font = FONT;
    ctx.fillStyle = INK3;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    var ticksN = [10, 25, 50, 100, 200, 500].filter(function (v) { return v <= nMax; });
    ticksN.forEach(function (v, idx) {
      ctx.textAlign = idx === 0 ? 'left' : (idx === ticksN.length - 1 ? 'right' : 'center');
      ctx.fillText(String(v), xOf(v), padT + ih + 6);
    });

    var yd2 = ymaxV > 1 ? 2 : (ymaxV > 0.1 ? 3 : 4);
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (var k2 = 0; k2 <= 4; k2++) {
      var vv = ymaxV * k2 / 4;
      ctx.fillText(vv.toFixed(yd2), padL - 6, padT + ih - (vv / ymaxV) * ih);
    }

    /* 图例 */
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.strokeStyle = '#25507e';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(padL + 6, padT + 6);
    ctx.lineTo(padL + 24, padT + 6);
    ctx.stroke();
    ctx.fillStyle = '#5b6675';
    ctx.fillText('当前设计', padL + 29, padT + 1);

    ctx.strokeStyle = '#9aa5b4';
    ctx.lineWidth = 1.3;
    ctx.setLineDash([5, 4]);
    ctx.beginPath();
    ctx.moveTo(padL + 96, padT + 6);
    ctx.lineTo(padL + 114, padT + 6);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = '#5b6675';
    ctx.fillText('简单随机无放回', padL + 119, padT + 1);

    $('seMeta').textContent = '每个实测点跑 300 次';
  }

  /* ---- 标准误曲线数据（带缓存） ---- */
  function getSeCurve() {
    var nMax = Math.min(500, Math.floor(pop.N * 0.5));
    var nMin = 8;
    var key = [pop.N, pop.H, pop.param.d, pop.param.sv, pop.param.skew, pop.order, pop.param.seed,
      state.method, state.clusterSize, state.N, state.costRatio].join('|');
    if (seCache.key === key && seCache.data) return seCache.data;

    var list = [];
    for (var i = 0; i < 8; i++) {
      var v = Math.round(nMin * Math.pow(nMax / nMin, i / 7));
      if (list.indexOf(v) < 0) list.push(v);
    }
    if (list.indexOf(state.n) < 0 && state.n <= nMax) list.push(state.n);
    list.sort(function (a, b) { return a - b; });

    var data = [];
    for (i = 0; i < list.length; i++) {
      var p2 = SL.makePlan(pop, state.method, list[i], state.clusterSize, state.costRatio);
      var s2 = SL.simulate(pop, p2, 300, (pop.param.seed + i * 7919 + 13) >>> 0);
      data.push({ n: list[i], nEff: p2.nEff, se: s2.empSE });
    }
    seCache = { key: key, data: data };
    return data;
  }

  /* ---- 指标卡 ---- */
  function renderStats() {
    var cov = sim.coverage;
    var covCls = Math.abs(cov - 0.95) <= 0.02 ? 'good' : (Math.abs(cov - 0.95) <= 0.05 ? '' : 'warn');

    /* 系统抽样的理论值只是 SRSWOR 近似，实测与之差得远时以实测为准 */
    var deffEmp = sim.empVar / th.vSrs;
    var useEmp = Math.abs(deffEmp - th.deff) / Math.max(0.01, th.deff) > 0.25;
    var d = useEmp ? deffEmp : th.deff;
    var deffCls = d < 0.95 ? 'good' : (d > 1.05 ? 'bad' : '');
    var deffNote = useEmp ? '实测（理论近似值为 ' + th.deff.toFixed(2) + '）' : (d < 1 ? '比简单随机省' : (d > 1 ? '比简单随机费' : '与简单随机持平'));
    if (state.method === 'strat_cost') {
      var thNey = SL.theory(pop, SL.makePlan(pop, 'strat_neyman', state.n, state.clusterSize));
      deffNote += '，内曼为 ' + thNey.deff.toFixed(3);
    }
    var biasCls = Math.abs(sim.bias) < 0.3 * th.se ? '' : 'warn';

    /* 整群设计反解组内相关系数 ρ̂ =(DEFF−1)/(b̄−1)，等群规模时即 Kish 关系 */
    var rhoTxt = '';
    if (state.method === 'cluster' && pop.clusterBbar > 1.001) {
      var rho = (d - 1) / (pop.clusterBbar - 1);
      rhoTxt = ' · ρ̂=' + rho.toFixed(2);
    }

    /* 有效样本量：n/DEFF，等效简单随机样本量 */
    var nEq = d > 0 ? sim.nEff / d : NaN;
    var nEqTxt = isFinite(nEq) ? String(Math.round(nEq)) : '—';
    var nEqNote = d > 1 ? '等效简单随机，打了 ' + (100 / d).toFixed(0) + '% 折' :
      (d < 1 ? '等效简单随机，比 n 还多' : '与 n 相当');

    var cards = [
      ['实际样本量', String(sim.nEff),
        plan.nEff !== plan.n ? '设定 ' + plan.n : '抽样比 ' + (sim.nEff / pop.N * 100).toFixed(1) + '%', ''],
      ['有效样本量', nEqTxt, nEqNote, ''],
      ['经验标准误', fmt(sim.empSE, 4), '自波动 ±' + (100 / Math.sqrt(2 * (sim.R - 1))).toFixed(1) + '%', ''],
      ['理论标准误', fmt(th.se, 4), th.note || '按公式计算', ''],
      ['设计效应 DEFF', fmt(d, 3), deffNote + rhoTxt, deffCls],
      ['95% 覆盖率', (cov * 100).toFixed(1) + '%', '理想值 95%', covCls],
      ['平均区间宽度', fmt(sim.meanWidth, 4), 'CI 上下限之差', ''],
      ['偏差', fmt(sim.bias, 4), '估计均值 − 真值', biasCls]
    ];

    var html = '';
    for (var i = 0; i < cards.length; i++) {
      html += '<div class="stat ' + cards[i][3] + '">' +
        '<div class="k">' + cards[i][0] + '</div>' +
        '<div class="v">' + cards[i][1] + '</div>' +
        '<div class="s">' + cards[i][2] + '</div></div>';
    }
    $('stats').innerHTML = html;
  }

  /* ---- 目标精度反推样本量 ---- */
  function renderTol() {
    var el = $('hintTol');
    var cur = th.se * SL.critValue(pop, plan).t;   /* 当前设计的理论半宽 */
    var r = SL.solveN(pop, state.method, state.clusterSize, state.tol, state.costRatio);
    var txt;
    if (!r.reachable) {
      txt = '样本量上限 ' + r.n + ' 只能做到 ±' + r.half.toFixed(3) + '，达不到 ±' + state.tol.toFixed(2);
    } else if (r.capped) {
      txt = '下限 ' + r.n + ' 就已经满足 ±' + state.tol.toFixed(2) + '，再小无法估计方差';
    } else if (cur <= state.tol) {
      txt = '当前 ±' + cur.toFixed(3) + ' 已达标，最少需 n ≈ ' + r.n;
    } else {
      txt = '需 n ≈ ' + r.n + '（当前 ' + plan.nEff + '，理论半宽 ±' + cur.toFixed(3) + '）';
    }
    el.textContent = txt;
    el.style.color = r.reachable ? '' : '#c0392b';
  }

  /* ---- 提示 ---- */
  function renderNotes() {
    var out = [];
    var isStrat = state.method === 'strat_prop' || state.method === 'strat_neyman' || state.method === 'strat_cost';

    if (plan.warn) out.push(plan.warn + '。');

    if (isStrat && pop.H === 1) {
      out.push('总体只有一层，分层抽样此时与简单随机无放回完全等价。把层数 H 调到 2 以上才能看出分层的作用。');
    }
    if (isStrat && pop.H > 1) {
      var nh = Array.from(plan.nh);
      var minNh = Math.min.apply(null, nh);
      if (minNh === 0) {
        out.push('样本量 ' + plan.nEff + ' 还不到层数 ' + pop.H + '，有的层抽不到样本，这些层的单元对估计没有贡献，估计会偏。把样本量提到层数以上再看。');
      } else if (minNh === 1) {
        out.push('有层只分到 1 个样本，层内方差估不出来，这些层的方差项改用该层总体方差，区间会偏保守。');
      }
      var cnts = pop.strata.map(function (s) { return s.count; });
      if (state.skew > 0.2) {
        out.push('层容量不等：首层 ' + Math.max.apply(null, cnts) + ' 个、末层 ' + Math.min.apply(null, cnts) +
          ' 个。比例分配跟着容量走，内曼再叠上各层标准差的差异，两者差距会随容量偏斜拉大。');
      }
      if (pop.H >= 5) {
        var nhArr = Array.from(plan.nh);
        var mn2 = Math.min.apply(null, nhArr), mx2 = Math.max.apply(null, nhArr);
        out.push('层数到 ' + pop.H + ' 时每层只剩 ' + (mn2 === mx2 ? mx2 : mn2 + '–' + mx2) +
          ' 个样本，区间用 Satterthwaite 有效自由度逐次计算，比一律取 n−H 更贴近抽样分布，多层小样本的覆盖率因此不会系统性偏窄。');
      }
    }
    if (state.method === 'strat_cost') {
      var cArr = Array.from(plan.cost).map(function (v) { return v.toFixed(1); }).join(' / ');
      out.push('成本最优分配让每层样本量正比于“层容量 × 层内标准差 ÷ 该层单位成本的平方根”，各层单位成本依次为 ' + cArr +
        '。成本比调到 1 就退回内曼分配，往右拖相当于承认“贵的层不划算”，DEFF 会跟着上升——这是省钱的价钱。');
    }
    if (state.method === 'cluster' && pop.order === 'sorted') {
      out.push('总体按值排序后，同一群内的单元几乎一模一样，群均值之间的差异接近总体本身的差异，DEFF 会接近群大小 b。这正是整群抽样通常不如简单随机的原因。');
    }
    if (state.method === 'sys') {
      if (pop.order === 'sorted') {
        out.push('按值排序后等距抽取，样本几乎铺满整个值域，真实方差远小于 SRSWOR 近似，于是区间宽得离谱、覆盖率达到 100%。上方的“理论标准误”对系统抽样只是近似值，请以经验标准误为准。');
      } else {
        out.push('系统抽样的随机性只来自起点。N/n 越接近整数，可能抽到的不同样本就越少，经验标准误本身的波动会变大。');
      }
    }
    if (state.method === 'srs_wr') {
      out.push('有放回抽样拿不到有限总体校正带来的精度收益，标准误比无放回略高，DEFF 略大于 1。');
    }
    if (state.n / pop.N > 0.25) {
      out.push('抽样比已超过 25%，有限总体校正 (1−n/N) 开始明显压低方差，这时设计之间的差距会缩小。');
    }
    if (state.method === 'cluster' && plan.m < 10) {
      out.push('只抽到 ' + plan.m + ' 个群，区间用的是 t(' + (plan.m - 1) + ') 分位数，比 1.96 宽不少；群数很少时整群抽样的区间本身就偏不稳定。');
    }
    if (state.method === 'cluster' && pop.order === 'sorted' && sim.coverage < 0.945) {
      out.push('这里的覆盖率低于 95% 不是算错：群内完全同质时，' + plan.m + ' 个群的方差估计 s_e² 本身波动极大，偶尔几个群恰好彼此接近就会把区间压得过窄。抽样调查的惯例是至少抽 30 个初级抽样单元（PSU），样本量够大时这类偏差才会消失。');
    }

    $('notes').innerHTML = out.map(function (t) { return '<div>' + t + '</div>'; }).join('');
  }

  /* ---- 调查阶段：预调查 → 正式调查 ----
     预调查只抽一小批，用样本估出面标准差、设计效应和推荐样本量；
     正式调查按推荐样本量发放，可选把预调查样本并入估计。
     所有中间量都存在 pilot / rec / formal 三个对象里，渲染只读它们。 */
  var pilot = null, rec = null, formal = null, lastUnits = null;
  var pilotCtxKey = '';

  function ctxKey() {
    return [state.N, state.H, state.d, state.sv, state.skew, state.order, state.seed,
      state.method, state.clusterSize, state.costRatio].join('|');
  }

  function runPilot() {
    var planP = SL.pilotPlan(pop, state.method, state.pilotN, state.clusterSize, state.costRatio);
    var tr = SL.pilotDraw(pop, planP, (state.seed + 8001 + state.runSeq * 131) >>> 0);
    var est = SL.pilotEstimate(pop, tr);
    pilot = { tr: tr, plan: planP, est: est, ctx: ctxKey() };
    rec = SL.recommendN(pop, state.method, est, state.tol, state.clusterSize, state.costRatio, state.rr);
    formal = null;
    lastUnits = { tr: tr, plan: planP, tag: 'pilot' };
    pilotCtxKey = pilot.ctx;
    ledgerPush({
      stage: '预调查', method: state.method, n: tr.nEff, nIssue: rec.nIssue,
      ybar: tr.ybar, se: Math.sqrt(tr.v), deff: est.deff, cov: '', note: 'pilot ' + tr.nEff
    });
  }

  function runFormal() {
    if (!pilot || pilot.ctx !== ctxKey()) runPilot();
    var fPlan = SL.makePlan(pop, state.method, rec.nEff, state.clusterSize, state.costRatio);
    var fSim = SL.simulate(pop, fPlan, state.R, (state.seed + 9109 + state.runSeq * 977) >>> 0);
    var fOne = SL.pilotDraw(pop, fPlan, (state.seed + 6067 + state.runSeq * 53) >>> 0);
    var merged = state.merge
      ? SL.combineTrial({ ybar: pilot.tr.ybar, v: pilot.tr.v, n: pilot.tr.nEff },
        { ybar: fOne.ybar, v: fOne.v, n: fOne.nEff })
      : null;
    formal = { plan: fPlan, sim: fSim, one: fOne, merged: merged };
    lastUnits = { tr: fOne, plan: fPlan, tag: 'formal' };
    ledgerPush({
      stage: '正式调查', method: state.method, n: fOne.nEff, nIssue: rec.nIssue,
      ybar: merged ? merged.ybar : fOne.ybar,
      se: Math.sqrt(merged ? merged.v : fOne.v),
      deff: rec.plan ? SL.theory(pop, fPlan).deff : '', cov: fSim.coverage,
      note: merged ? '并入预调查 ' + pilot.tr.nEff + ' 个' : '仅正式样本'
    });
  }

  /* ŝ 偏小 25% 时需要的样本量：预调查样本小，ŝ 系统性偏小的可能不为零，
     这一行是给推荐值留的余地，不是另一个"更准"的估计 */
  function sensitivityN(est) {
    var e2 = { s: est.s * 1.25 };
    if (est.sdArr) e2.sdArr = est.sdArr.map(function (v) { return v * 1.25; });
    if (est.se2 > 0) e2.se2 = est.se2 * 1.5625;   /* 方差按 1.25² 放大 */
    var pp = SL.planningPop(pop, e2);
    var sol = SL.solveN(pp, state.method, state.clusterSize, state.tol, state.costRatio);
    return sol.n;
  }

  function renderFlow() {
    var el = $('flow');
    if (state.stage === 'design') { el.innerHTML = ''; return; }
    if (!pilot) { el.innerHTML = '<h3>还没有预调查数据</h3><div class="kv">点左边的「抽一次预调查」，或直接点正式调查，会先自动抽一批。</div>'; return; }

    var tr = pilot.tr, est = pilot.est, stale = pilot.ctx !== ctxKey();
    var halfP = SL.critValue(pop, pilot.plan).t * Math.sqrt(tr.v);
    var html = '';

    if (stale) {
      html += '<div class="flag">上面显示的是上一次预调查的结果，参数改过之后已经不作数，请重新抽一次。</div>';
    }

    html += '<h3>预调查<span>实际抽到 ' + tr.nEff + ' 个单元，单次抽样</span></h3>';
    html += '<div class="kv">' +
      '<div>样本均值 <b>' + fmt(tr.ybar, 3) + '</b></div>' +
      '<div>样本标准差 <b>' + fmt(est.s, 3) + '</b></div>' +
      '<div>标准误 <b>' + fmt(Math.sqrt(tr.v), 4) + '</b></div>' +
      '<div>自身半宽 <b>±' + fmt(halfP, 3) + '</b></div>' +
      '<div>估计 DEFF <b>' + (isFinite(est.deff) ? fmt(est.deff, 3) : '—') + '</b></div>' +
      '</div>';

    /* 逐层对照：真值列只在这里出现，实际调查中拿不到，用它看预调查估得准不准 */
    if (est.sdArr && tr.sh) {
      var rows = '', h;
      for (h = 0; h < pop.H; h++) {
        var st = pop.strata[h];
        rows += '<tr><td>' + (h + 1) + '</td><td>' + st.count + '</td><td>' + tr.nhTaken[h] + '</td>' +
          '<td>' + fmt(est.sdArr[h], 3) + '</td><td>' + fmt(st.sd, 3) + '</td>' +
          '<td>' + fmt((est.sdArr[h] / st.sd - 1) * 100, 1) + '%</td></tr>';
      }
      html += '<table class="tbl"><tr><th>层</th><th>容量 N_h</th><th>抽中 n_h</th><th>ŝ_h</th><th>真值 S_h</th><th>相对误差</th></tr>' + rows + '</table>';
      html += '<div class="sub2">真值列只为对照：实际调查里只能看到 ŝ_h，样本量就是按它算的。相对误差能直观看出预调查样本量够不够。</div>';
    }

    if (rec) {
      var batches = Math.max(1, Math.ceil(rec.nIssue / state.batch));
      html += '<h3 style="margin-top:14px">按预调查信息规划正式调查<span>目标半宽 ±' + state.tol.toFixed(2) + '，响应率 ' + (state.rr * 100).toFixed(0) + '%</span></h3>';
      html += '<div class="kv">' +
        '<div>有效样本量 <b>' + rec.nEff + '</b></div>' +
        '<div>需要发放 <b>' + rec.nIssue + '</b></div>' +
        '<div>按 ' + state.batch + ' 一批 <b>' + batches + ' 批</b></div>' +
        '<div>预计半宽 <b>±' + fmt(rec.halfAtN, 3) + '</b></div>' +
        '</div>';
      if (!rec.reachable) html += '<div class="flag">有效样本量上限 500 时仍达不到 ±' + state.tol.toFixed(2) + '，实际只能做到 ±' + fmt(rec.halfAtN, 3) + '。放宽目标或换更省的设计。</div>';
      else if (rec.capped) html += '<div class="sub2">样本量下限就已达标（层数少、总体小），推荐值取的是能估出方差的最小样本量。</div>';
      if (est.sdArr) {
        var minNh = Math.min.apply(null, pilot.tr.nhTaken);
        if (minNh < 4) html += '<div class="flag">每层最少的只有 ' + minNh + ' 个样本。用这么少的点估 ŝ_h，中位数只有真值的六成上下（见上表相对误差），DEFF 与推荐样本量都会跟着偏小，这批数只能当起点。</div>';
      }
      var nUp = sensitivityN(est);
      if (isFinite(nUp) && nUp > rec.nEff * 1.001) {
        html += '<div class="kv"><div>ŝ 若偏小 25%，要 <b>' + nUp + '</b> 个有效样本</div><div>（当前推荐 ' + rec.nEff + '）</div></div>';
      }
      html += '<div class="sub2">有效样本量按设计效应折算（复杂设计需要的样本是简单随机的 DEFF 倍），发放量再除以响应率。预调查只抽了几十个单元，DEFF 与 ŝ 本身带误差，正式调查跑完要看实测覆盖率是否还在 95% 附近，不够就加批次。</div>';
    }

    if (formal) {
      var o = formal.one, m = formal.merged;
      var halfO = SL.critValue(pop, formal.plan).t * Math.sqrt(o.v);
      html += '<h3 style="margin-top:14px">正式调查<span>发放 ' + rec.nIssue + '，有效 ' + o.nEff + '，重复 ' + state.R + ' 次</span></h3>';
      html += '<div class="kv">' +
        '<div>正式样本均值 <b>' + fmt(o.ybar, 3) + '</b></div>' +
        '<div>区间 <b>±' + fmt(halfO, 3) + '</b></div>' +
        '<div>是否盖住真值 <b>' + (Math.abs(o.ybar - pop.muTrue) <= halfO ? '是' : '否') + '</b></div>' +
        '<div>重复 ' + state.R + ' 次覆盖率 <b>' + (formal.sim.coverage * 100).toFixed(1) + '%</b></div>' +
        '</div>';
      if (m) {
        var halfM = SL.critValue(pop, formal.plan).t * Math.sqrt(m.v);
        html += '<div class="kv">' +
          '<div>并入预调查后均值 <b>' + fmt(m.ybar, 3) + '</b></div>' +
          '<div>合并区间 <b>±' + fmt(halfM, 3) + '</b></div>' +
          '<div>合并样本 <b>' + m.n + '</b>（' + m.nA + ' + ' + m.nB + '）</div>' +
          '</div>';
      }
      /* 批次追加：按累计有效样本算半宽，看第几批达标 */
      var cumN = 0, cumRow = '', k = 0, done = false;
      var tCrit = SL.critValue(pop, formal.plan).t;
      while (cumN < rec.nIssue && k < 40) {
        k += 1;
        var issue = Math.min(state.batch, rec.nIssue - cumN);
        cumN += issue;
        var effN = Math.round(cumN * state.rr);
        if (effN < 2) continue;
        var seB = Math.sqrt(SL.theory(pop, SL.makePlan(pop, state.method, Math.max(2, effN), state.clusterSize, state.costRatio)).v);
        var hB = tCrit * seB;
        if (hB <= state.tol && !done) done = true;
        cumRow += '<tr><td>' + k + '</td><td>' + cumN + '</td><td>' + effN + '</td><td>' + fmt(hB, 3) + '</td><td>' + (hB <= state.tol ? '达标' : '继续') + '</td></tr>';
      }
      html += '<table class="tbl" style="margin-top:10px"><tr><th>批次</th><th>累计发放</th><th>累计有效</th><th>预计半宽</th><th>状态</th></tr>' + cumRow + '</table>';
      html += '<div class="sub2">批次表按当前设计的理论方差估，实际执行时每批做完用真实响应率替换 ' + (state.rr * 100).toFixed(0) + '% 再算下一批，这就是事后追加样本的做法。</div>';
    }

    el.innerHTML = html;
  }

  /* ---- 运行记录（localStorage） ---- */
  var LEDGER_KEY = 'sldlab.ledger.v1';
  var ledgerMem = null;

  function ledgerRead() {
    if (ledgerMem) return ledgerMem;
    try {
      var s = localStorage.getItem(LEDGER_KEY);
      ledgerMem = s ? JSON.parse(s) : [];
    } catch (e) { ledgerMem = []; }
    return ledgerMem || [];
  }

  function ledgerSave(arr) {
    ledgerMem = arr;
    try { localStorage.setItem(LEDGER_KEY, JSON.stringify(arr)); } catch (e) { /* 无痕模式写不进去，留在内存里 */ }
    renderLedgerLabel();
  }

  function ledgerPush(r) {
    var a = ledgerRead().slice();
    a.push({
      t: new Date().toLocaleString('zh-CN', { hour12: false }),
      stage: r.stage, method: r.method, N: state.N, H: state.H, skew: state.skew,
      d: state.d, sv: state.sv, n: r.n, nIssue: r.nIssue, ybar: r.ybar, se: r.se,
      deff: r.deff, cov: r.cov, seed: state.seed, note: r.note || ''
    });
    if (a.length > 50) a = a.slice(a.length - 50);
    ledgerSave(a);
  }

  function renderLedgerLabel() {
    var n = ledgerRead().length;
    $('vLedger').textContent = n + ' 条';
  }

  /* ---- 下载工具 ---- */
  function download(name, text, mime, withBom) {
    var blob = new Blob([(withBom === false ? '' : '\ufeff') + text], { type: (mime || 'text/csv') + ';charset=utf-8' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000);
  }

  function methodLabel(m) {
    var map = {
      srs_wor: '简单随机无放回', srs_wr: '简单随机有放回', strat_prop: '分层比例',
      strat_neyman: '分层内曼', strat_cost: '分层成本最优', cluster: '整群', sys: '系统'
    };
    return map[m] || m;
  }

  /* 样本清单：单元位置、所属层、群号、观测值、入样概率与权重。
     layer 在总体里是 0 起，导出时换成 1 起，与界面层号对齐；
     整群是抽群全查，单元入样概率等于群被抽中的比例 m/M，权重取 M/m，其余等概率设计用 N/n。 */
  function unitRows(u) {
    var tr = u.tr, planU = u.plan, rows = [], i;
    var nEff = Math.max(1, planU.nEff);
    var wDefault = pop.N / nEff;
    if (planU.method === 'cluster' && planU.m > 0 && planU.M > 0) wDefault = planU.M / planU.m;
    for (i = 0; i < tr.idx.length; i++) {
      var pos = tr.idx[i], h0 = pop.layer[pos];
      var w = wDefault;
      if (planU.nh) {
        w = pop.strata[h0].count / Math.max(1, planU.nh[h0]);
      }
      rows.push([i + 1, pos + 1, h0 + 1, Math.floor(pos / pop.clusterSize) + 1,
        pop.y[pos].toFixed(6), (1 / w).toFixed(8), w.toFixed(4)].join(','));
    }
    return rows;
  }

  /* ---- 状态约束与标签同步 ---- */
  function clampState() {
    state.N = Math.max(200, Math.min(20000, Math.round(state.N / 100) * 100));
    /* 层数上限随 N 走：每层至少 40 个单元，最多 24 层 */
    var hMax = SL.maxLayers(state.N);
    if (state.H > hMax) state.H = hMax;
    if (state.H < 1) state.H = 1;
    var nMax = Math.min(500, Math.floor(state.N * 0.5));
    /* 每层至少 2 个样本，否则层内方差无法估计；下限随层数抬高 */
    var nMin = Math.min(nMax, Math.max(8, 2 * state.H));
    if (state.n > nMax) state.n = nMax;
    if (state.n < nMin) state.n = nMin;
    if (!(state.tol >= 0.01)) state.tol = 0.2;
    state.skew = Math.max(0, Math.min(1, Number(state.skew) || 0));
    state.costRatio = Math.max(1, Math.min(9, Number(state.costRatio) || 1));
    var bMax = Math.min(100, Math.floor(state.N / 8));
    if (state.clusterSize > bMax) state.clusterSize = Math.max(2, bMax);
    if (state.clusterSize < 2) state.clusterSize = 2;
    /* 预调查样本量的可调范围随设计与层数走：整群按群数（3–40），分层至少每层 2 个 */
    var isCl = state.method === 'cluster';
    var pMin = isCl ? 3 : Math.max(10, 2 * state.H);
    var pMax = isCl ? Math.min(40, Math.ceil(state.N / state.clusterSize)) : Math.min(200, Math.floor(state.N * 0.5));
    state.pilotN = Math.round(Number(state.pilotN) || 40);
    if (state.pilotN < pMin) state.pilotN = pMin;
    if (state.pilotN > pMax) state.pilotN = pMax;
    /* 没手动调过预调查规模时，跟着层数走：每层 4 个是 ŝ_h 勉强能用的下限 */
    if (state.pilotAuto && state.stage !== 'design' && state.method !== 'cluster') {
      var need4 = Math.min(4 * state.H, pMax);
      if (state.pilotN < need4) state.pilotN = need4;
    }
    state.rr = Math.max(0.4, Math.min(1, Number(state.rr) || 0.8));
    state.batch = Math.max(20, Math.min(300, Math.round(state.batch / 10) * 10));
    state.merge = !!state.merge;
  }

  function syncLabels() {
    var hMax = SL.maxLayers(state.N);
    $('fH').max = String(hMax);
    $('vH').textContent = state.H + (hMax < 24 ? ' / ' + hMax : '');
    $('vD').textContent = state.d.toFixed(1) + ' σ';
    $('vS').textContent = state.sv.toFixed(2);
    $('vSkew').textContent = state.skew === 0 ? '等容量' : state.skew.toFixed(2);
    $('vN').textContent = String(state.N);
    $('vn').textContent = String(state.n);
    $('vb').textContent = String(state.clusterSize);
    $('vTol').textContent = state.tol.toFixed(2);

    $('hintN').textContent = '抽样比 n/N = ' + (state.n / state.N * 100).toFixed(1) + '%';
    var M = Math.ceil(state.N / state.clusterSize);
    var lastSize = state.N - (M - 1) * state.clusterSize;
    $('hintB').textContent = lastSize === state.clusterSize
      ? '共 ' + M + ' 个群，每群 ' + state.clusterSize + ' 个'
      : '共 ' + M + ' 个群，末群 ' + lastSize + ' 个';

    $('fld_d').className = 'field' + (state.H === 1 ? ' disabled' : '');
    $('fld_sv').className = 'field' + (state.H === 1 ? ' disabled' : '');
    $('fld_skew').className = 'field' + (state.H === 1 ? ' disabled' : '');
    $('hintSkew').textContent = state.H === 1
      ? '只有一层时层容量分布没有意义'
      : '各层容量是否相等，0 等容量；越大越偏斜，首层可占掉一半以上';
    $('fld_b').style.display = state.method === 'cluster' ? '' : 'none';
    $('fld_cost').style.display = state.method === 'strat_cost' ? '' : 'none';
    $('vc').textContent = state.costRatio.toFixed(1);

    var fn = $('fn');
    fn.max = String(Math.min(500, Math.floor(state.N * 0.5)));
    fn.min = String(Math.min(Number(fn.max), Math.max(8, 2 * state.H)));
    if (Number(fn.value) !== state.n) fn.value = String(state.n);
    var fb = $('fb');
    fb.max = String(Math.min(100, Math.floor(state.N / 8)));
    if (Number(fb.value) !== state.clusterSize) fb.value = String(state.clusterSize);
    var fc = $('fc');
    if (Number(fc.value) !== state.costRatio) fc.value = String(state.costRatio);

    $('fH').value = String(state.H);
    $('fd').value = String(state.d);
    $('fsv').value = String(state.sv);
    $('fSkew').value = String(state.skew);
    $('fN').value = String(state.N);

    /* 调查阶段相关的控件 */
    $('vPilotN').textContent = String(state.pilotN);
    $('vRr').textContent = (state.rr * 100).toFixed(0) + '%';
    $('vTol2').textContent = state.tol.toFixed(2);
    $('vBatch').textContent = String(state.batch);
    $('fPilotN').value = String(state.pilotN);
    $('fPilotN').min = String(state.method === 'cluster' ? 3 : Math.max(10, 2 * state.H));
    $('fPilotN').max = String(state.method === 'cluster'
      ? Math.min(40, Math.ceil(state.N / state.clusterSize))
      : Math.min(200, Math.floor(state.N * 0.5)));
    $('fRr').value = String(Math.round(state.rr * 100));
    $('fTol2').value = String(state.tol);
    $('fBatch').value = String(state.batch);
    $('fMerge').checked = state.merge;
    $('pilotBox').style.display = state.stage === 'design' ? 'none' : '';
    $('formalBox').style.display = state.stage === 'formal' ? '' : 'none';
    $('labPilotN').textContent = state.method === 'cluster' ? '预调查群数' : '预调查样本量';
    $('hintPilotN').textContent = state.method === 'cluster'
      ? '按群数计，每群 ' + state.clusterSize + ' 个；少于 5 群时群间方差估不准'
      : '至少覆盖每层 2 个，否则层内方差估不出来';
    $('hintStage').textContent = state.stage === 'design'
      ? '设计阶段只调参数、看重复抽样的分布；预调查抽一小批估离散程度与设计效应；正式调查按推荐样本量发放，并可与预调查样本合并。'
      : (state.stage === 'pilot'
        ? '预调查阶段：抽一小批估 ŝ_h 与设计效应，据此反解正式调查要多少有效样本、要发放多少份。'
        : '正式调查阶段：按推荐样本量发放，可把预调查样本并入估计，并给出分批追加的计划。');
  }

  /* ---- 主刷新 ---- */
  /* 总体只在参数变化时重建；预调查、正式调查按钮在 rAF 之前触发，也要先保证 pop 是新参数对应的那一份 */
  function ensurePop() {
    var key = [state.N, state.H, state.d, state.sv, state.skew, state.order, state.seed, state.clusterSize].join('|');
    if (key !== popKey) {
      pop = SL.buildPopulation({
        N: state.N, H: state.H, d: state.d, sv: state.sv, skew: state.skew, sigma: 1, mu: 100,
        order: state.order, seed: state.seed, clusterSize: state.clusterSize
      });
      popKey = key;
      seCache = { key: '', data: null };
    }
  }

  function refresh() {
    clampState();
    ensurePop();

    plan = SL.makePlan(pop, state.method, state.n, state.clusterSize, state.costRatio);
    th = SL.theory(pop, plan);
    sim = SL.simulate(pop, plan, state.R, (state.seed + 1000 + state.runSeq * 7777) >>> 0);

    syncLabels();
    renderStats();
    renderTol();
    renderNotes();
    renderFlow();
    drawPop();
    drawDist();
    drawCI();
    drawSE();
  }

  var pending = false;
  function schedule() {
    if (pending) return;
    pending = true;
    requestAnimationFrame(function () {
      pending = false;
      refresh();
    });
  }

  /* ---- 事件绑定 ---- */
  function bindRange(id, key) {
    $(id).addEventListener('input', function () {
      state[key] = Number(this.value);
      schedule();
    });
  }
  bindRange('fH', 'H');
  bindRange('fd', 'd');
  bindRange('fsv', 'sv');
  bindRange('fSkew', 'skew');
  bindRange('fN', 'N');
  bindRange('fn', 'n');
  bindRange('fb', 'clusterSize');
  bindRange('fTol', 'tol');
  bindRange('fc', 'costRatio');

  $('fSeed').addEventListener('change', function () {
    var v = Math.floor(Number(this.value));
    if (isFinite(v) && v > 0) { state.seed = v; schedule(); }
  });

  $('btnSeed').addEventListener('click', function () {
    state.seed = Math.floor(Math.random() * 999990) + 1;
    $('fSeed').value = String(state.seed);
    schedule();
  });

  /* 重抽也算一次运行，跟预调查、正式调查一样记进台账，界面写的「每次重抽都记一条」才对得上。
     先同步刷新再记，写进台账的才是这一次的结果，而不是上一次的。 */
  $('btnRun').addEventListener('click', function () {
    state.runSeq += 1;
    refresh();
    var dEmp = sim.empVar / th.vSrs;
    var dUsed = Math.abs(dEmp - th.deff) / Math.max(0.01, th.deff) > 0.25 ? dEmp : th.deff;
    ledgerPush({
      stage: '重复抽样', method: state.method, n: plan.nEff, nIssue: '',
      ybar: sim.meanOfMeans, se: sim.empSE, deff: dUsed, cov: sim.coverage, note: 'R=' + sim.R
    });
  });

  $('segOrder').addEventListener('click', function (e) {
    var b = e.target.closest('button');
    if (!b) return;
    state.order = b.dataset.v;
    Array.prototype.forEach.call(this.children, function (c) { c.classList.toggle('on', c === b); });
    schedule();
  });

  $('segR').addEventListener('click', function (e) {
    var b = e.target.closest('button');
    if (!b) return;
    state.R = Number(b.dataset.v);
    Array.prototype.forEach.call(this.children, function (c) { c.classList.toggle('on', c === b); });
    schedule();
  });

  $('methods').addEventListener('click', function (e) {
    var b = e.target.closest('button');
    if (!b) return;
    state.method = b.dataset.v;
    Array.prototype.forEach.call(this.children, function (c) { c.classList.toggle('on', c === b); });
    /* 换设计时预调查规模跟着变：整群按群数，分层保证每层 4 个 */
    if (state.method === 'cluster') {
      if (state.pilotN > 12) state.pilotN = 8;
      state.pilotAuto = true;
    } else if (state.pilotAuto && state.pilotN < 4 * state.H) {
      state.pilotN = Math.min(200, Math.max(10, 4 * state.H));
    }
    schedule();
  });

  /* ---- 调查阶段：交互 ---- */
  $('segStage').addEventListener('click', function (e) {
    var b = e.target.closest('button');
    if (!b) return;
    state.stage = b.dataset.v;
    setSeg('segStage', state.stage);
    /* 进预调查阶段时，若每层还摊不到 4 个样本，先把它抬到 4H：
       层内样本太少时 ŝ_h 会有 ±50% 上下的波动，推荐样本量失去参考价值 */
    if (state.stage !== 'design' && state.method !== 'cluster' && state.pilotAuto) {
      var need = Math.min(4 * state.H, Math.min(200, Math.floor(state.N * 0.5)));
      if (state.pilotN < need) state.pilotN = Math.max(10, need);
    }
    schedule();
  });

  bindRange('fPilotN', 'pilotN');
  $('fPilotN').addEventListener('input', function () { state.pilotAuto = false; });
  bindRange('fTol2', 'tol');
  bindRange('fBatch', 'batch');
  $('fRr').addEventListener('input', function () {
    state.rr = Number(this.value) / 100;
    schedule();
  });
  $('fMerge').addEventListener('change', function () {
    state.merge = this.checked;
    schedule();
  });

  $('btnPilot').addEventListener('click', function () {
    clampState();
    ensurePop();
    state.runSeq += 1;
    runPilot();
    refresh();
    revealFlow();
  });

  $('btnFormal').addEventListener('click', function () {
    clampState();
    ensurePop();
    state.runSeq += 1;
    runFormal();
    refresh();
    revealFlow();
  });

  /* 结果卡在指标卡下方，窄屏或左栏滚得较深时点完看不到，主动送到视野里 */
  function revealFlow() {
    var el = $('flow');
    if (!el || !el.innerHTML) return;
    var r = el.getBoundingClientRect();
    if (r.top < 0 || r.top > window.innerHeight - 80) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }

  /* ---- 样本清单 / 方案 / 运行记录 ---- */
  $('btnSample').addEventListener('click', function () {
    if (!lastUnits) {
      $('flow').innerHTML = '<h3>还没有抽过样本</h3><div class="kv">先在「预调查」或「正式调查」阶段抽一次，再导出清单。</div>';
      return;
    }
    var tr = lastUnits.tr, pl = lastUnits.plan;
    var head = [
      '# 抽样设计实验室 · 样本清单',
      '# 生成时间,' + new Date().toLocaleString('zh-CN', { hour12: false }),
      '# 阶段,' + (lastUnits.tag === 'pilot' ? '预调查' : '正式调查'),
      '# 总体,N=' + pop.N + '; H=' + pop.H + '; d=' + state.d + '; s=' + state.sv + '; 层容量偏斜=' + state.skew + '; 排列=' + (state.order === 'sorted' ? '按值升序' : '随机打乱') + '; 种子=' + state.seed,
      '# 设计,' + methodLabel(state.method) + '; 设定样本量=' + pl.n + '; 实际入样=' + pl.nEff + '; 群大小=' + pop.clusterSize,
      '# 说明,入样概率按等概率设计取 n/N；分层按 N_h/n_h；整群按抽中群数比 m/M，权重均为其倒数',
      '序号,单元位置,所属层,所在群,观测值,入样概率,设计权重'
    ];
    download('样本清单_' + (lastUnits.tag === 'pilot' ? '预' : '正') + '调查_' + state.method + '_n' + pl.nEff + '.csv',
      head.concat(unitRows(lastUnits)).join('\r\n'));
  });

  $('btnPlan').addEventListener('click', function () {
    var obj = {
      app: '抽样设计实验室',
      generatedAt: new Date().toISOString(),
      state: {
        N: state.N, H: state.H, d: state.d, sv: state.sv, skew: state.skew, order: state.order,
        seed: state.seed, method: state.method, n: state.n, clusterSize: state.clusterSize,
        costRatio: state.costRatio, tol: state.tol, R: state.R,
        stage: state.stage, pilotN: state.pilotN, respRate: state.rr, batchSize: state.batch, mergePilot: state.merge
      },
      population: {
        N: pop.N, H: pop.H, muTrue: pop.muTrue, varPop1: pop.varPop1, clusterSize: pop.clusterSize, M: pop.M,
        strata: pop.strata.map(function (s) { return { count: s.count, mean: s.mean, sd: s.sd }; })
      },
      plan: {
        method: state.method, n: plan.n, nEff: plan.nEff,
        nh: plan.nh ? Array.from(plan.nh) : null,
        m: plan.m || null, b: plan.b || null, M: plan.M || null, warn: plan.warn || ''
      },
      theory: { se: th.se, v: th.v, vSrs: th.vSrs, deff: th.deff, note: th.note },
      simulation: { R: sim.R, coverage: sim.coverage, empSE: sim.empSE, bias: sim.bias, meanWidth: sim.meanWidth },
      pilot: pilot ? {
        n: pilot.tr.nEff, ybar: pilot.tr.ybar, s: pilot.est.s, deff: pilot.est.deff,
        sdArr: pilot.est.sdArr || null, nhTaken: pilot.tr.nhTaken || null, m: pilot.plan.m || null
      } : null,
      recommend: rec ? {
        nEff: rec.nEff, nIssue: rec.nIssue, respRate: rec.respRate,
        halfAtN: rec.halfAtN, reachable: rec.reachable, capped: rec.capped
      } : null
    };
    download('抽样方案_' + state.method + '_n' + plan.nEff + '_seed' + state.seed + '.json',
      JSON.stringify(obj, null, 2), 'application/json', false);
  });

  $('btnLedger').addEventListener('click', function () {
    var a = ledgerRead();
    if (!a.length) {
      $('flow').innerHTML = '<h3>运行记录还是空的</h3><div class="kv">每次重抽、预调查、正式调查都会自动记一条。</div>';
      return;
    }
    var head = ['时间,阶段,设计,总体N,层数H,容量偏斜,层间跨度d,层内差异s,样本量,发放量,估计均值,标准误,DEFF,覆盖率,种子,备注'];
    var rows = a.map(function (r) {
      return [r.t, r.stage, methodLabel(r.method), r.N, r.H, r.skew, r.d, r.sv, r.n, r.nIssue,
        isFinite(r.ybar) ? Number(r.ybar).toFixed(4) : '',
        isFinite(r.se) ? Number(r.se).toFixed(4) : '',
        isFinite(r.deff) && r.deff !== '' ? Number(r.deff).toFixed(3) : '',
        isFinite(r.cov) && r.cov !== '' ? Number(r.cov).toFixed(3) : '',
        r.seed, r.note].join(',');
    });
    download('运行记录_' + new Date().toISOString().slice(0, 10) + '.csv', head.concat(rows).join('\r\n'));
  });

  $('btnLedgerClear').addEventListener('click', function () {
    if (!ledgerRead().length) return;
    if (!window.confirm('清空本机保存的 ' + ledgerRead().length + ' 条运行记录？导出过的 CSV 不受影响。')) return;
    ledgerSave([]);
  });

  /* ---- 导出 CSV ---- */
  $('btnCsv').addEventListener('click', function () {
    var meta = [
      '# 抽样设计实验室 · 单次运行导出',
      '# 生成时间,' + new Date().toLocaleString('zh-CN'),
      '# 总体, N=' + pop.N + '; H=' + pop.H + '; d=' + state.d + '; s=' + state.sv + '; 层容量偏斜=' + state.skew + '; 排列=' + (state.order === 'sorted' ? '按值升序' : '随机打乱') + '; 种子=' + state.seed,
      '# 层容量, ' + pop.strata.map(function (s) { return s.count; }).join('/'),
      '# 设计, ' + state.method + '; 设定样本量=' + state.n + '; 实际样本量=' + plan.nEff + '; 群大小=' + state.clusterSize + '; 层成本比=' + state.costRatio,
      '# 重复次数, ' + sim.R + '; 运行批次=' + state.runSeq,
      '# 总体真值 mu=' + pop.muTrue.toFixed(6),
      '重复序号,样本均值,标准误,区间下限,区间上限,是否覆盖真值'
    ];
    for (var i = 0; i < sim.R; i++) {
      meta.push([
        i + 1,
        sim.means[i].toFixed(6),
        Math.sqrt(sim.vars[i]).toFixed(6),
        sim.lo[i].toFixed(6),
        sim.hi[i].toFixed(6),
        sim.cov[i] ? '是' : '否'
      ].join(','));
    }
    var blob = new Blob(['\ufeff' + meta.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = '抽样结果_' + state.method + '_n' + plan.nEff + '_seed' + state.seed + '.csv';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000);
  });

  /* ---- 预设对比 ---- */
  var PRESETS = [
    { H: 3, d: 3, sv: 0.5, skew: 0, order: 'random', method: 'strat_prop', n: 120, clusterSize: 20, tol: 0.2 },
    { H: 3, d: 3, sv: 0.5, skew: 0, order: 'sorted', method: 'cluster', n: 120, clusterSize: 20, tol: 0.2 },
    { H: 3, d: 3, sv: 0.8, skew: 0, order: 'random', method: 'strat_neyman', n: 120, clusterSize: 20, tol: 0.2 },
    { H: 3, d: 3, sv: 0.5, skew: 0, order: 'sorted', method: 'sys', n: 120, clusterSize: 20, tol: 0.2 },
    { H: 3, d: 3, sv: 0.5, skew: 0, order: 'random', method: 'strat_cost', n: 120, clusterSize: 20, costRatio: 9, tol: 0.2 },
    { H: 3, d: 3, sv: 0.5, skew: 0, order: 'random', method: 'srs_wor', n: 120, clusterSize: 20, tol: 0.15 },
    { H: 12, d: 5, sv: 0.5, skew: 0, order: 'random', method: 'strat_neyman', n: 120, clusterSize: 20, N: 5000, tol: 0.2 },
    { H: 6, d: 3, sv: 0.5, skew: 1, order: 'random', method: 'strat_prop', n: 120, clusterSize: 20, N: 5000, tol: 0.2 }
  ];

  function setSeg(id, val) {
    Array.prototype.forEach.call($(id).children, function (c) {
      c.classList.toggle('on', c.dataset.v === String(val));
    });
  }

  function applyState(patch) {
    for (var k in patch) {
      if (Object.prototype.hasOwnProperty.call(patch, k)) state[k] = patch[k];
    }
    $('fH').value = String(state.H);
    $('fd').value = String(state.d);
    $('fsv').value = String(state.sv);
    $('fSkew').value = String(state.skew);
    $('fN').value = String(state.N);
    $('fn').value = String(state.n);
    $('fb').value = String(state.clusterSize);
    $('fc').value = String(state.costRatio);
    $('fTol').value = String(state.tol);
    setSeg('segOrder', state.order);
    setSeg('segR', state.R);
    setSeg('methods', state.method);
    refresh();
  }

  $('tryGrid').addEventListener('click', function (e) {
    var b = e.target.closest('button[data-preset]');
    if (!b) return;
    applyState(PRESETS[Number(b.dataset.preset)]);
  });

  /* ---- 尺寸变化 ---- */
  var rzTimer = null;
  window.addEventListener('resize', function () {
    clearTimeout(rzTimer);
    rzTimer = setTimeout(function () {
      drawPop(); drawDist(); drawCI(); drawSE();
    }, 160);
  });

  refresh();
})();
