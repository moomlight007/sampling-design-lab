/* ============================================================
 * 抽样设计实验室 · 核心计算引擎
 * 与 UI 解耦，可在 node 中单独验证；验证通过后内联进 HTML。
 * ============================================================ */
var SL = (function () {
  'use strict';

  /* ---------------- 随机数：mulberry32，可设种子可复现 ---------------- */
  function mulberry32(seed) {
    var a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      var t = a;
      t = Math.imul(t ^ (t >>> 15), 1 | t);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /* 标准正态，Box-Muller */
  function gauss(rng) {
    var u1 = rng();
    if (u1 < 1e-12) u1 = 1e-12;
    var u2 = rng();
    return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
  }

  /* ---------------- t 分布分位数（小样本 CI 必须用它，正态 1.96 会低估） ---------------- */
  function lgamma(z) {
    var g = [76.18009172947146, -86.50532032941677, 24.01409824083091,
      -1.231739572450155, 0.1208650973866179e-2, -0.5395239384953e-5];
    var x = z, y = z, tmp = x + 5.5;
    tmp -= (x + 0.5) * Math.log(tmp);
    var ser = 1.000000000190015;
    for (var j = 0; j < 6; j++) { y += 1; ser += g[j] / y; }
    return -tmp + Math.log(2.5066282746310005 * ser / x);
  }
  function betacf(a, b, x) {
    var MAXIT = 300, EPS = 3e-13, FPMIN = 1e-300;
    var qab = a + b, qap = a + 1, qam = a - 1;
    var c = 1, d = 1 - qab * x / qap;
    if (Math.abs(d) < FPMIN) d = FPMIN;
    d = 1 / d;
    var h = d;
    for (var m = 1; m <= MAXIT; m++) {
      var m2 = 2 * m;
      var aa = m * (b - m) * x / ((qam + m2) * (a + m2));
      d = 1 + aa * d; if (Math.abs(d) < FPMIN) d = FPMIN;
      c = 1 + aa / c; if (Math.abs(c) < FPMIN) c = FPMIN;
      d = 1 / d; h *= d * c;
      aa = -(a + m) * (qab + m) * x / ((a + m2) * (qap + m2));
      d = 1 + aa * d; if (Math.abs(d) < FPMIN) d = FPMIN;
      c = 1 + aa / c; if (Math.abs(c) < FPMIN) c = FPMIN;
      d = 1 / d;
      var del = d * c;
      h *= del;
      if (Math.abs(del - 1) < EPS) break;
    }
    return h;
  }
  function betai(a, b, x) {
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    var bt = Math.exp(lgamma(a + b) - lgamma(a) - lgamma(b) + a * Math.log(x) + b * Math.log(1 - x));
    if (x < (a + 1) / (a + b + 2)) return bt * betacf(a, b, x) / a;
    return 1 - bt * betacf(b, a, 1 - x) / b;
  }
  function tCDF(t, df) {
    var x = df / (df + t * t);
    var p = 0.5 * betai(df / 2, 0.5, x);
    return t > 0 ? 1 - p : p;
  }
  function tInv(p, df) {
    if (!(df > 0)) return 1.959964;
    if (df > 1e6) return 1.959964;
    var lo = -200, hi = 200, i, mid;
    for (i = 0; i < 90; i++) {
      mid = (lo + hi) / 2;
      if (tCDF(mid, df) < p) lo = mid; else hi = mid;
    }
    return (lo + hi) / 2;
  }

  /* ---------------- 总体构造 ----------------
   * 总体由 H 个层叠成：层均值在 mu 两侧对称展开，总跳度 = d*sigma；
   * 层内标准差在 sigma 上下浮动，最大变异幅度 = sv*sigma。
   * 这样一套参数能同时造出单峰（d=0）、双峰（H=2, d 大）、多峰（H 大）。
   */
  function buildPopulation(opt) {
    var N = Math.max(20, Math.floor(opt.N || 5000));
    var H = Math.max(1, Math.min(8, Math.floor(opt.H || 1)));
    var d = opt.d == null ? 0 : opt.d;
    var sv = opt.sv == null ? 0 : opt.sv;
    var sigma = opt.sigma == null ? 1 : opt.sigma;
    var mu0 = opt.mu == null ? 100 : opt.mu;
    var rng = mulberry32(opt.seed >>> 0);

    var y0 = new Float64Array(N);
    var layer0 = new Int32Array(N);
    var base = Math.floor(N / H), rem = N % H, p = 0;
    var i, h;

    for (h = 0; h < H; h++) {
      var Nh = base + (h < rem ? 1 : 0);
      var rel = H === 1 ? 0 : (h - (H - 1) / 2) / ((H - 1) / 2); /* -1 .. 1 */
      var mh = mu0 + (d * sigma / 2) * rel;
      var sh = H === 1 ? sigma : sigma * (1 + sv * (2 * h / (H - 1) - 1));
      for (i = 0; i < Nh; i++) {
        layer0[p] = h;
        y0[p] = mh + sh * gauss(rng);
        p++;
      }
    }

    /* 排列方式：random 完全打乱 / sorted 按值升序（用于观察系统抽样与整群的差异） */
    var idx = new Int32Array(N);
    for (i = 0; i < N; i++) idx[i] = i;
    if (opt.order === 'sorted') {
      var tmp = Array.prototype.slice.call(idx);
      tmp.sort(function (a, b) { return y0[a] - y0[b]; });
      idx = Int32Array.from(tmp);
    } else {
      for (i = N - 1; i > 0; i--) {
        var j = Math.floor(rng() * (i + 1));
        var t = idx[i]; idx[i] = idx[j]; idx[j] = t;
      }
    }

    var y = new Float64Array(N);
    var layer = new Int32Array(N);
    for (i = 0; i < N; i++) { y[i] = y0[idx[i]]; layer[i] = layer0[idx[i]]; }

    /* 总体矩 */
    var s1 = 0;
    for (i = 0; i < N; i++) s1 += y[i];
    var muTrue = s1 / N;
    var ss = 0;
    for (i = 0; i < N; i++) { var dv = y[i] - muTrue; ss += dv * dv; }
    var varPop0 = ss / N;
    var varPop1 = ss / (N - 1);

    /* 层结构：记录每层的计数、均值、标准差、以及排队后各元素的位置索引 */
    var strata = [];
    for (h = 0; h < H; h++) strata.push({ h: h, count: 0, sum: 0, idx: [] });
    for (i = 0; i < N; i++) {
      var st = strata[layer[i]];
      st.count++;
      st.sum += y[i];
      st.idx.push(i);
    }
    for (h = 0; h < H; h++) {
      st = strata[h];
      st.mean = st.sum / st.count;
      var s2 = 0;
      for (i = 0; i < st.count; i++) { var dd = y[st.idx[i]] - st.mean; s2 += dd * dd; }
      st.sd = Math.sqrt(s2 / Math.max(1, st.count - 1));   /* ddof=1，用于方差公式 */
      st.idx = Int32Array.from(st.idx);
    }

    /* 群结构：按位置连续切群，向上取整分群，末群可能不足 b 个。
       抽样框因此覆盖全部 N 个元素，三处（cOff/cSize/cTot）供比率估计使用。 */
    var b = Math.max(2, Math.floor(opt.clusterSize || 20));
    var M = Math.ceil(N / b);
    var cOff = new Int32Array(M), cSize = new Int32Array(M), cTot = new Float64Array(M);
    var off = 0;
    for (var m = 0; m < M; m++) {
      var bs = Math.min(b, N - off);
      cOff[m] = off; cSize[m] = bs;
      var cs = 0;
      for (i = 0; i < bs; i++) cs += y[off + i];
      cTot[m] = cs;
      off += bs;
    }
    /* 比率估计的理论方差用 e_i = t_i − μ·M_i 的总体方差（Kish/Cochran 线性化式） */
    var bbar = N / M;
    var ebar = 0;
    for (m = 0; m < M; m++) ebar += cTot[m] - muTrue * cSize[m];
    ebar /= M;
    var cSe2 = 0;
    for (m = 0; m < M; m++) {
      var de = cTot[m] - muTrue * cSize[m] - ebar;
      cSe2 += de * de;
    }
    cSe2 /= Math.max(1, M - 1);

    return {
      N: N, H: H, y: y, layer: layer, strata: strata,
      muTrue: muTrue, varPop0: varPop0, varPop1: varPop1, sdPop: Math.sqrt(varPop1),
      clusterSize: b, M: M, cOff: cOff, cSize: cSize, cTot: cTot,
      clusterBbar: bbar, clusterSe2: cSe2,
      order: opt.order || 'random', param: { d: d, sv: sv, sigma: sigma, mu0: mu0, seed: opt.seed }
    };
  }

  /* ---------------- 分层样本量分配（按权重的最大余数法，带每层下限 2） ---------------- */
  function allocateStrata(n, weights, caps) {
    var H = weights.length;
    var nh = new Int32Array(H);
    var fixed = new Uint8Array(H);
    var remain = n;
    var iter, h, i;

    for (iter = 0; iter < H + 3; iter++) {
      var tot = 0;
      for (h = 0; h < H; h++) if (!fixed[h]) tot += weights[h];
      if (tot <= 0) break;

      var raw = new Float64Array(H);
      var flSum = 0;
      for (h = 0; h < H; h++) {
        if (fixed[h]) continue;
        raw[h] = remain * weights[h] / tot;
        nh[h] = Math.floor(raw[h]);
        flSum += nh[h];
      }
      var left = remain - flSum;
      var order = [];
      for (h = 0; h < H; h++) if (!fixed[h]) order.push(h);
      order.sort(function (a, b) {
        return (raw[b] - Math.floor(raw[b])) - (raw[a] - Math.floor(raw[a]));
      });
      for (i = 0; i < left && order.length; i++) nh[order[i % order.length]] += 1;

      var bad = false;
      for (h = 0; h < H; h++) {
        if (fixed[h]) continue;
        if (nh[h] < 2) { nh[h] = Math.min(2, caps[h]); fixed[h] = 1; remain -= nh[h]; bad = true; }
        else if (nh[h] > caps[h]) { nh[h] = caps[h]; fixed[h] = 1; remain -= nh[h]; bad = true; }
      }
      if (!bad) break;
      if (remain < 0) remain = 0;
    }
    return nh;
  }

  /* ---------------- 层成本：第 0 层最便宜，末层最贵，按 costRatio 线性铺开 ---------------- */
  function strataCost(H, costRatio) {
    var c = new Float64Array(H);
    var r = Math.max(1, costRatio || 1);
    for (var h = 0; h < H; h++) c[h] = H === 1 ? 1 : 1 + (r - 1) * h / (H - 1);
    return c;
  }

  /* ---------------- 抽样方案 ---------------- */
  function makePlan(pop, method, n, clusterSize, costRatio) {
    var N = pop.N;
    n = Math.max(2, Math.min(Math.floor(n), N));
    var plan = { method: method, n: n, nEff: n, warn: '' };

    if (method === 'strat_prop' || method === 'strat_neyman' || method === 'strat_cost') {
      var H = pop.H;
      if (H < 2) { plan.warn = '总体只有 1 层，分层抽样等同于简单随机'; }
      var cst = strataCost(H, costRatio);
      var w = [], caps = [];
      for (var h = 0; h < H; h++) {
        var st = pop.strata[h];
        /* 成本最优：n_h ∝ N_h·S_h/√c_h，c_h 全相等时退化为内曼分配 */
        w.push(method === 'strat_prop' ? st.count
          : (method === 'strat_cost' ? st.count * st.sd / Math.sqrt(cst[h]) : st.count * st.sd));
        caps.push(st.count);
      }
      plan.cost = cst;
      plan.nh = allocateStrata(n, w, caps);
      var sum = 0;
      for (h = 0; h < H; h++) sum += plan.nh[h];
      plan.nEff = sum;
      if (sum < n) plan.warn = plan.warn || '样本量过小，无法保证每层至少 2 个样本';
    } else if (method === 'cluster') {
      /* 群结构由总体决定，此处不再自行切群，避免与 buildPopulation 的分群不一致 */
      plan.b = pop.clusterSize;
      plan.M = pop.M;
      var m = Math.max(2, Math.min(pop.M, Math.round(n / plan.b)));
      plan.m = m;
      plan.nEff = Math.round(m * pop.clusterBbar);
    } else if (method === 'sys') {
      /* 实数步长：N/n 非整数时仍覆盖全部总体，起点在 [0, step) 上连续取值 */
      plan.step = N / n;
      plan.nEff = n;
    }
    return plan;
  }

  /* ---------------- 复用缓冲区，避免每次抽样分配内存 ---------------- */
  function makeBuf(pop, plan) {
    var N = pop.N, i;
    var buf = {
      perm: new Int32Array(N),
      samp: new Int32Array(Math.max(4, plan.nEff)),
      gmeans: plan.method === 'cluster' ? new Float64Array(Math.max(4, plan.m)) : null
    };
    for (i = 0; i < N; i++) buf.perm[i] = i;
    if (plan.nh) {
      buf.layerPerm = pop.strata.map(function (st) {
        var a = new Int32Array(st.count);
        for (var t = 0; t < st.count; t++) a[t] = t;
        return a;
      });
    }
    if (plan.method === 'cluster') {
      buf.clusterPerm = new Int32Array(pop.M);
      for (i = 0; i < pop.M; i++) buf.clusterPerm[i] = i;
    }
    return buf;
  }

  /* ---------------- 单次抽样：返回均值估计、方差估计、实际样本量 ---------------- */
  function oneTrial(pop, plan, rng, buf) {
    var N = pop.N, y = pop.y, i, r, s;

    /* --- 简单随机（无放回）；系统抽样共用 srs_wor 的方差近似 --- */
    if (plan.method === 'srs_wor' || plan.method === 'sys') {
      var n = plan.n, perm = buf.perm;
      var ss = 0, ybar;

      if (plan.method === 'srs_wor') {
        for (i = 0; i < n; i++) {
          var j = i + Math.floor(rng() * (N - i));
          var t = perm[i]; perm[i] = perm[j]; perm[j] = t;
        }
        s = 0;
        for (i = 0; i < n; i++) s += y[perm[i]];
        ybar = s / n;
        for (i = 0; i < n; i++) { r = y[perm[i]] - ybar; ss += r * r; }
      } else {
        var step = plan.step, r0 = rng() * step, sp = buf.samp;
        for (i = 0; i < n; i++) sp[i] = Math.floor(r0 + i * step);
        if (sp[n - 1] >= N) sp[n - 1] = N - 1;
        s = 0;
        for (i = 0; i < n; i++) s += y[sp[i]];
        ybar = s / n;
        for (i = 0; i < n; i++) { r = y[sp[i]] - ybar; ss += r * r; }
      }
      var v = (1 - n / N) * (ss / (n - 1)) / n;
      return { ybar: ybar, v: v, nEff: n };
    }

    /* --- 简单随机（有放回） --- */
    if (plan.method === 'srs_wr') {
      var nn = plan.n, sp = buf.samp;
      for (i = 0; i < nn; i++) sp[i] = Math.floor(rng() * N);
      s = 0;
      for (i = 0; i < nn; i++) s += y[sp[i]];
      var yb = s / nn;
      var s2 = 0;
      for (i = 0; i < nn; i++) { r = y[sp[i]] - yb; s2 += r * r; }
      return { ybar: yb, v: (s2 / (nn - 1)) / nn, nEff: nn };
    }

    /* --- 分层（比例 / 内曼 / 成本最优） --- */
    if (plan.method === 'strat_prop' || plan.method === 'strat_neyman' || plan.method === 'strat_cost') {
      var H = pop.H, total = 0, vSum = 0;
      for (var h = 0; h < H; h++) {
        var st = pop.strata[h];
        var nh = plan.nh[h];
        if (nh < 2) continue;
        var lp = buf.layerPerm[h], cnt = st.count;
        for (i = 0; i < nh; i++) {
          var jj = i + Math.floor(rng() * (cnt - i));
          var tt = lp[i]; lp[i] = lp[jj]; lp[jj] = tt;
        }
        s = 0;
        for (i = 0; i < nh; i++) s += y[st.idx[lp[i]]];
        var lbar = s / nh;
        var lss = 0;
        for (i = 0; i < nh; i++) { r = y[st.idx[lp[i]]] - lbar; lss += r * r; }
        var sh2 = lss / (nh - 1);
        var Wh = cnt / N;
        vSum += Wh * Wh * (1 - nh / cnt) * sh2 / nh;
        total += cnt * lbar;
      }
      return { ybar: total / N, v: vSum, nEff: plan.nEff };
    }

    /* --- 整群（群内全查，末群可能小于 b，故用比率估计） --- */
    if (plan.method === 'cluster') {
      var m = plan.m, M = plan.M;
      var cp = buf.clusterPerm;
      var cTot = pop.cTot, cSize = pop.cSize, bbar = pop.clusterBbar;
      for (i = 0; i < m; i++) {
        var jc = i + Math.floor(rng() * (M - i));
        var tc = cp[i]; cp[i] = cp[jc]; cp[jc] = tc;
      }
      /* ȳ_r = Σt_i / ΣM_i */
      var sumT = 0, sumB = 0;
      for (i = 0; i < m; i++) {
        var c0 = cp[i];
        sumT += cTot[c0]; sumB += cSize[c0];
      }
      var yc = sumT / sumB;
      /* 线性化残差 e_i = t_i − ȳ_r·M_i，方差 (1−m/M)·s_e²/(m·B̄²) */
      var eSum = 0;
      for (i = 0; i < m; i++) { var c1 = cp[i]; eSum += cTot[c1] - yc * cSize[c1]; }
      var eBar = eSum / m;
      var se2 = 0;
      for (i = 0; i < m; i++) {
        var c2 = cp[i];
        var e = cTot[c2] - yc * cSize[c2] - eBar;
        se2 += e * e;
      }
      se2 = se2 / (m - 1);
      return { ybar: yc, v: (1 - m / M) * se2 / (m * bbar * bbar), nEff: sumB };
    }

    throw new Error('unknown method: ' + plan.method);
  }

  /* ---------------- 置信区间用哪个 t 分位数（自由度随设计不同） ---------------- */
  function critValue(pop, plan) {
    var df;
    if (plan.method === 'cluster') df = plan.m - 1;
    else if (plan.nh) df = plan.nEff - pop.H;
    else df = plan.nEff - 1;
    if (!(df >= 1)) df = 1;
    return { t: tInv(0.975, df), df: df };
  }

  /* ---------------- 重复抽样 R 次 ---------------- */
  function simulate(pop, plan, R, seed) {
    var rng = mulberry32(seed >>> 0);
    var buf = makeBuf(pop, plan);
    var mu = pop.muTrue;
    var crit = critValue(pop, plan);
    var means = new Float64Array(R), vars = new Float64Array(R);
    var lo = new Float64Array(R), hi = new Float64Array(R), cov = new Uint8Array(R);
    var r, o, se, l, u, c = 0;

    for (r = 0; r < R; r++) {
      o = oneTrial(pop, plan, rng, buf);
      means[r] = o.ybar;
      vars[r] = o.v;
      se = Math.sqrt(o.v);
      l = o.ybar - crit.t * se;
      u = o.ybar + crit.t * se;
      lo[r] = l; hi[r] = u;
      cov[r] = (l <= mu && mu <= u) ? 1 : 0;
      c += cov[r];
    }

    var mSum = 0;
    for (r = 0; r < R; r++) mSum += means[r];
    var mBar = mSum / R;
    var vSum = 0;
    for (r = 0; r < R; r++) { var dv = means[r] - mBar; vSum += dv * dv; }
    var empVar = vSum / (R - 1);

    var vEst = 0, wSum = 0;
    for (r = 0; r < R; r++) { vEst += vars[r]; wSum += (hi[r] - lo[r]); }

    return {
      R: R, means: means, vars: vars, lo: lo, hi: hi, cov: cov,
      meanOfMeans: mBar,
      empVar: empVar,
      empSE: Math.sqrt(empVar),
      meanV: vEst / R,
      coverage: c / R,
      meanWidth: wSum / R,
      bias: mBar - mu,
      nEff: plan.nEff,
      crit: crit
    };
  }

  /* ---------------- 各设计的理论方差（对照用） ---------------- */
  function theory(pop, plan) {
    var N = pop.N, nE = plan.nEff;
    var vSrs = (1 - nE / N) * pop.varPop1 / nE;
    var out = { vSrs: vSrs, seSrs: Math.sqrt(vSrs), v: null, note: '' };

    switch (plan.method) {
      case 'srs_wor':
        out.v = vSrs; break;
      case 'srs_wr':
        out.v = pop.varPop0 / nE; break;
      case 'sys':
        out.v = vSrs; out.note = 'SRSWOR 近似（系统抽样无闭合式）'; break;
      case 'strat_prop':
      case 'strat_neyman':
      case 'strat_cost': {
        var v = 0;
        for (var h = 0; h < pop.H; h++) {
          var st = pop.strata[h], nh = plan.nh[h];
          if (nh < 2) continue;
          var Wh = st.count / N;
          v += Wh * Wh * (1 - nh / st.count) * st.sd * st.sd / nh;
        }
        out.v = v; break;
      }
      case 'cluster': {
        /* 比率估计的线性化方差，等群规模时退化为 (1−m/M)s_b²/m */
        var m = plan.m, M = plan.M, bb = pop.clusterBbar;
        out.v = (1 - m / M) * pop.clusterSe2 / (m * bb * bb);
        if (Math.abs(pop.clusterBbar - pop.clusterSize) > 1e-9) {
          out.note = '末群不足 b 个，用比率估计';
        }
        break;
      }
      default:
        out.v = NaN;
    }
    out.se = Math.sqrt(out.v);
    out.deff = out.v / vSrs;
    return out;
  }

  /* ---------------- 给定目标半宽反解样本量 ----------------
     思路：区间半宽 = t_{0.975,df(n)} · SE(n)，随 n 单调下降（分层取整会带来阶梯），
     先在此区间二分，再在邻域内线性细扫，取满足精度要求的最小可行 n。 */
  function halfWidthAt(pop, method, n, clusterSize, costRatio) {
    var pl = makePlan(pop, method, n, clusterSize, costRatio);
    var th = theory(pop, pl);
    return th.se * critValue(pop, pl).t;
  }

  function solveN(pop, method, clusterSize, targetHalf, costRatio) {
    var nMin = Math.max(8, 2 * pop.H);
    var nMax = Math.min(500, Math.floor(pop.N * 0.5));
    if (nMin > nMax) nMin = nMax;
    var hMin = halfWidthAt(pop, method, nMin, clusterSize, costRatio);
    if (hMin <= targetHalf) return { n: nMin, half: hMin, reachable: true, capped: true };

    var hMax = halfWidthAt(pop, method, nMax, clusterSize, costRatio);
    if (hMax > targetHalf) return { n: nMax, half: hMax, reachable: false, capped: true };

    var lo = nMin, hi = nMax;
    for (var it = 0; it < 30 && hi - lo > 1; it++) {
      var mid = Math.floor((lo + hi) / 2);
      if (halfWidthAt(pop, method, mid, clusterSize, costRatio) > targetHalf) lo = mid; else hi = mid;
    }
    /* 邻域细扫，抵消分层取整造成的非单调 */
    var best = hi, bestHalf = halfWidthAt(pop, method, hi, clusterSize, costRatio);
    for (var n = Math.max(nMin, hi - 8); n < hi; n++) {
      var h = halfWidthAt(pop, method, n, clusterSize, costRatio);
      if (h <= targetHalf) { best = n; bestHalf = h; break; }
    }
    return { n: best, half: bestHalf, reachable: true, capped: false };
  }

  /* ---------------- 标准误随样本量的曲线（经验值） ---------------- */
  function seCurve(pop, method, nList, clusterSize, reps, seed, costRatio) {
    var out = [];
    for (var i = 0; i < nList.length; i++) {
      var plan = makePlan(pop, method, nList[i], clusterSize, costRatio);
      var sim = simulate(pop, plan, reps, (seed + i * 7919) >>> 0);
      out.push({ n: nList[i], nEff: plan.nEff, se: sim.empSE, plan: plan });
    }
    return out;
  }

  return {
    mulberry32: mulberry32,
    gauss: gauss,
    tInv: tInv,
    tCDF: tCDF,
    buildPopulation: buildPopulation,
    strataCost: strataCost,
    makePlan: makePlan,
    oneTrial: oneTrial,
    simulate: simulate,
    theory: theory,
    critValue: critValue,
    solveN: solveN,
    seCurve: seCurve
  };
})();

if (typeof module !== 'undefined') module.exports = SL;
