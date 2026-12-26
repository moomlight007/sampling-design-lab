/*
 * 抽样设计实验室 · 实地调查扩展引擎（RW）
 * 依赖核心引擎 SL（复用随机数、t 分位数与基础总体），不修改 SL 的任何一个字节。
 *
 * 覆盖课堂标准模型之外的常见实地机制：
 *  1. 目标指标：连续均值（mean）、总体比例（prop）、总量 Y = N·μ（total）。
 *  2. 两阶段 PPS：按群规模比例有放回抽群，群内无放回抽固定 b 个单元（Hansen–Hurwitz 口径）；
 *     群大小允许不相等（bCv 控制规模变异系数），H>1 时在层内独立做 PPS。
 *  3. 配额抽样（非概率对照）：层内按与指标相关的倾向权重做无放回加权抽样（Efraimidis–Spirakis 键值法），
 *     qBias = 0 时退化为普通无放回抽样。
 *  4. 非随机无回答与权重调整：单元回应概率 φ_i 由可观测辅助组与不可观测个体残差共同驱动；
 *     调整方式：none（不调整）、resp（按辅助组做无回答权重类别调整）、ps（事后分层到层×辅助组交叉格）、
 *     rake（迭代比例拟合，同时校准层边际与辅助组边际）。
 *  5. 比例区间：Wald（t 正态区间）与 Wilson 得分区间（用 Korn–Graubard 有效样本量折算）。
 *
 * 默认条件下（target='mean'、rr=1、adj='none'、method 为原七种之一），直接调用 SL，
 * 结果与核心引擎逐位一致。
 */
var RW = (function () {
  'use strict';

  var DEFAULTS = {
    method: 'srs_wor', n: 120, clusterSize: 20, costRatio: 1,
    target: 'mean', interval: 'wald', adj: 'none',
    rr: 1, biasNr: 0, qBias: 0.45, bCv: 0
  };

  function normCfg(cfg) {
    var c = {};
    for (var k in DEFAULTS) c[k] = DEFAULTS[k];
    if (cfg) for (var k2 in cfg) if (Object.prototype.hasOwnProperty.call(cfg, k2)) c[k2] = cfg[k2];
    c._norm = true;
    c.rr = Math.max(0.2, Math.min(1, Number(c.rr)));
    c.biasNr = Math.max(0, Math.min(1, Number(c.biasNr) || 0));
    c.qBias = Math.max(-1.5, Math.min(1.5, Number(c.qBias) || 0));
    c.bCv = Math.max(0, Math.min(1.2, Number(c.bCv) || 0));
    return c;
  }

  function isBaseMode(cfg) {
    var c = normCfg(cfg);
    var m = c.method;
    var baseM = m === 'srs_wor' || m === 'srs_wr' || m === 'strat_prop' || m === 'strat_neyman' ||
      m === 'strat_cost' || m === 'cluster' || m === 'sys';
    return baseM && c.target === 'mean' && c.adj === 'none' && c.rr >= 0.999999;
  }

  /* 与 SL.makePlan 的分层分配保持同规则的容量分配 */
  function allocate(n, weights, caps, minPer) {
    var H = weights.length, minP = Math.max(1, minPer || 2);
    var nh = new Int32Array(H), fixed = new Uint8Array(H), remain = n;
    for (var it = 0; it < H + 3; it++) {
      var tot = 0, h;
      for (h = 0; h < H; h++) if (!fixed[h]) tot += weights[h];
      if (tot <= 0) break;
      var raw = new Float64Array(H), flSum = 0;
      for (h = 0; h < H; h++) {
        if (fixed[h]) continue;
        raw[h] = remain * weights[h] / tot;
        nh[h] = Math.floor(raw[h]);
        flSum += nh[h];
      }
      var left = remain - flSum, ord = [];
      for (h = 0; h < H; h++) if (!fixed[h]) ord.push(h);
      ord.sort(function (a, b) { return (raw[b] - Math.floor(raw[b])) - (raw[a] - Math.floor(raw[a])); });
      for (var i = 0; i < left && ord.length; i++) nh[ord[i % ord.length]] += 1;
      var bad = false;
      for (h = 0; h < H; h++) {
        if (fixed[h]) continue;
        if (nh[h] < minP) { nh[h] = Math.min(minP, caps[h]); fixed[h] = 1; remain -= nh[h]; bad = true; }
        else if (nh[h] > caps[h]) { nh[h] = caps[h]; fixed[h] = 1; remain -= nh[h]; bad = true; }
      }
      if (!bad) break;
      if (remain < 0) remain = 0;
    }
    return nh;
  }

  /* ---- 总体扩展：用独立随机流，绝不动 basePop.y 与层结构 ----
   * 缓存键由调用方控制；本函数每次返回一个附加了字段的新对象。 */
  function enrich(basePop, opt) {
    opt = opt || {};
    var seed = (opt.seed == null ? basePop.param.seed : opt.seed) >>> 0;
    var N = basePop.N, H = basePop.H;
    var p0 = opt.p0 == null ? 0.32 : Math.max(0.005, Math.min(0.995, opt.p0));
    var rr = opt.rr == null ? 1 : Math.max(0.2, Math.min(1, opt.rr));
    var biasNr = opt.biasNr == null ? 0 : Math.max(0, Math.min(1, opt.biasNr));
    var bCv = opt.bCv == null ? 0 : Math.max(0, Math.min(1.2, opt.bCv));

    var sp = {};
    for (var k in basePop) if (Object.prototype.hasOwnProperty.call(basePop, k)) sp[k] = basePop[k];

    /* 1) 二项指标 z：与连续指标 y 正相关（相关系数约 0.6），且总体人数精确为 round(N*p0)。
       排序赋 0/1 保证 pTrue 是精确小数，模拟里真值没有任何抽样抖动。 */
    var rngZ = SL.mulberry32((seed ^ 0x9e3779b1) >>> 0);
    var zTmp = new Float64Array(N), orderZ = [];
    var muY = sp.muTrue, sdY = sp.sdPop || 1, i;
    for (i = 0; i < N; i++) {
      var zy = (sp.y[i] - muY) / sdY;
      zTmp[i] = 0.6 * zy + 0.8 * SL.gauss(rngZ);
      orderZ.push(i);
    }
    orderZ.sort(function (a, b) { return zTmp[a] - zTmp[b]; });
    var kPos = Math.max(1, Math.min(N - 1, Math.round(N * p0)));
    var z = new Float64Array(N);
    for (i = N - kPos; i < N; i++) z[orderZ[i]] = 1;
    sp.z = z;
    sp.pTrue = kPos / N;
    var szSum = 0;
    for (i = 0; i < N; i++) szSum += (z[i] - sp.pTrue) * (z[i] - sp.pTrue);
    sp.zVar1 = szSum / (N - 1);

    var zStrata = [];
    for (var h = 0; h < H; h++) {
      var st = sp.strata[h], s1 = 0, j;
      for (j = 0; j < st.idx.length; j++) s1 += z[st.idx[j]];
      var ph = s1 / st.count, s2 = 0;
      for (j = 0; j < st.idx.length; j++) { var d = z[st.idx[j]] - ph; s2 += d * d; }
      zStrata.push({ mean: ph, sd: Math.sqrt(s2 / Math.max(1, st.count - 1)), var1: s2 / Math.max(1, st.count - 1) });
    }
    sp.zStrata = zStrata;

    /* 2) 外部可观测的辅助变量：分 3 个规模组（如低/中/高收入组），其总体构成视作抽样框已知资料。
       与 y 相关但不是 y 本身（真实中如收入档、企业规模档）。 */
    var rngG = SL.mulberry32((seed ^ 0x3c6ef372) >>> 0);
    var gVal = new Float64Array(N), orderG = [];
    for (i = 0; i < N; i++) {
      gVal[i] = 0.62 * ((sp.y[i] - muY) / sdY) + 0.784 * SL.gauss(rngG);
      orderG.push(i);
    }
    orderG.sort(function (a, b) { return gVal[a] - gVal[b]; });
    var grp = new Int32Array(N), grpPop = [0, 0, 0];
    for (i = 0; i < N; i++) {
      var g3 = i < N / 3 ? 0 : (i < (2 * N) / 3 ? 1 : 2);
      grp[orderG[i]] = g3;
      grpPop[g3]++;
    }
    sp.grp = grp;
    sp.grpPop = grpPop;
    sp.grpNames = ['低规模组', '中规模组', '高规模组'];
    /* 层内各组人数（层×组交叉表的行边际之外，rake 只用层边际与组边际） */
    var hgPop = [];
    for (h = 0; h < H; h++) hgPop.push([0, 0, 0]);
    for (i = 0; i < N; i++) hgPop[sp.layer[i]][grp[i]]++;
    sp.hgPop = hgPop;

    /* 3) 回应概率 φ_i：组间部分（可由辅助组识别，校准能治）+ 组内残差部分（校准难治）。
       通过二分平移常数使全总体平均回应概率精确等于 rr；截断区间限制在合理范围。 */
    var rngN = SL.mulberry32((seed ^ 0xdaa66d2b) >>> 0);
    var rawPhi = new Float64Array(N), muR = 0, muG = [0, 0, 0], varG = [0, 0, 0], cntG = [0, 0, 0];
    for (i = 0; i < N; i++) {
      muR += sp.y[i];
      var g = grp[i];
      muG[g] += sp.y[i];
      cntG[g]++;
    }
    muR /= N;
    for (g = 0; g < 3; g++) muG[g] /= cntG[g];
    var sdWithin = 0;
    for (i = 0; i < N; i++) {
      var gm = muG[grp[i]], dv = sp.y[i] - gm;
      sdWithin += dv * dv;
    }
    sdWithin = Math.sqrt(sdWithin / (N - 1)) || 1;
    var gmVals = new Float64Array(N);
    for (i = 0; i < N; i++) gmVals[i] = muG[grp[i]];
    var mG = 0;
    for (i = 0; i < N; i++) mG += gmVals[i];
    mG /= N;
    var vG = 0;
    for (i = 0; i < N; i++) { var dg = gmVals[i] - mG; vG += dg * dg; }
    var sdG = Math.sqrt(vG / (N - 1)) || 1;

    /* 回应倾向分解为：组间可观测成分（由辅助规模组决定，校准可纠）+
       组内成分（与 y 独立的随机扰动 + 由 mnar 参数控制的 y 相关不可校准残余）。
       mnar=0 时组内满足 MAR 假设（给定辅助组，回应与 y 条件独立），校准理论上无偏；
       mnar→1 时组内回应强烈依赖 y（MNAR），任何边际校准都会留下残余偏差。 */
    var rngU = SL.mulberry32((seed ^ 0x27d4eb2f) >>> 0), uInd = new Float64Array(N);
    for (i = 0; i < N; i++) uInd[i] = SL.gauss(rngU);
    var mnar = Math.max(0, Math.min(1, opt.mnar == null ? 0.15 : opt.mnar));
    var mnarW = Math.sqrt(mnar * mnar), indW = Math.sqrt(1 - mnar * mnar);
    var wBetween = 0.85, wWithin = Math.sqrt(1 - wBetween * wBetween);
    for (i = 0; i < N; i++) {
      var withinMix = indW * uInd[i] + mnarW * ((sp.y[i] - muG[grp[i]]) / sdWithin);
      rawPhi[i] = wBetween * ((gmVals[i] - mG) / sdG) + wWithin * withinMix;
    }
    var loPhi = Math.max(0.03, rr * 0.22), hiPhi = Math.min(0.995, rr + (1 - rr) * 0.85);
    var amp = 0.55 * biasNr * (rr * (1 - rr) / 0.2);   /* 偏差强度缩放：rr 越低，同样倾向差拉开的响应率差越明显 */
    function meanPhi(shift) {
      var s = 0;
      for (var q = 0; q < N; q++) {
        var v = rr + shift + amp * rawPhi[q];
        if (v < loPhi) v = loPhi; else if (v > hiPhi) v = hiPhi;
        s += v;
      }
      return s / N;
    }
    var loS = -1.5, hiS = 1.5;
    for (var itB = 0; itB < 28; itB++) {
      var midS = (loS + hiS) / 2;
      if (meanPhi(midS) < rr) loS = midS; else hiS = midS;
    }
    var finalShift = (loS + hiS) / 2;
    var phi = new Float64Array(N), mPhiSum = 0;
    for (i = 0; i < N; i++) {
      var pv = rr + finalShift + amp * rawPhi[i];
      if (pv < loPhi) pv = loPhi; else if (pv > hiPhi) pv = hiPhi;
      phi[i] = pv;
      mPhiSum += pv;
    }
    sp.phi = phi;
    sp.meanPhi = mPhiSum / N;
    /* 理论非响应偏差近似（AAPOR/Groves 比率公式）：B ≈ [E_U(y·φ) − μ·E_U(φ)] / E_U(φ)
       对简单随机无放回的未调整回应均值成立，是检验模拟偏差的理论标尺。 */
    var covYP = 0;
    for (i = 0; i < N; i++) covYP += (sp.y[i] - muY) * (phi[i] - sp.meanPhi);
    sp.nrBiasTheoryMean = (covYP / N) / sp.meanPhi;
    /* 分层固定层权合成的未调整估计量理论偏差：Σ_h W_h [E_h(yφ)/E_h(φ) − μ_h]（层间回应率差异已被层权消除） */
    var stratBiasSum = 0;
    for (var hhB = 0; hhB < H; hhB++) {
      var idxB = sp.strata[hhB].idx, NhB = idxB.length, sPhi = 0, sYPhi = 0, muHB = 0;
      for (var jB = 0; jB < NhB; jB++) { var pB = idxB[jB]; sPhi += phi[pB]; sYPhi += sp.y[pB] * phi[pB]; muHB += sp.y[pB]; }
      muHB /= NhB;
      var bH = sPhi > 0 ? ((sYPhi / NhB) - muHB * (sPhi / NhB)) / (sPhi / NhB) : 0;
      stratBiasSum += (NhB / N) * bH;
    }
    sp.nrBiasTheoryStratMean = stratBiasSum;
    var covZP = 0;
    for (i = 0; i < N; i++) covZP += (z[i] - sp.pTrue) * (phi[i] - sp.meanPhi);
    sp.nrBiasTheoryProp = (covZP / N) / sp.meanPhi;

    /* 4) 非概率配额的抽取倾向权重：w_quota = exp(qBias · z_y)。
       每次抽样用键值法独立抽，不是固定抽同一批人。 */
    var qWeight = new Float64Array(N), qbVal = opt.qBias == null ? 0.45 : opt.qBias;
    for (i = 0; i < N; i++) {
      var qDrv = 0.65 * ((gmVals[i] - mG) / sdG) + 0.7599 * ((sp.y[i] - gmVals[i]) / sdWithin);
      qWeight[i] = Math.exp(qbVal * qDrv);
    }
    sp.qWeight = qWeight;

    /* 5) 群结构（PPS 与整群扩展共用）：层内切群。
       bCv = 0 时每群 b 个（层末余数 <2 时并入前一组，保证每组 ≥2）；
       bCv > 0 时组数取 max(2, round(N_h/b))，保底每组 2 个后按对数正态权重分配余数，群大小自然拉开。 */
    var rngB = SL.mulberry32((seed ^ 0x517cc1b7) >>> 0);
    var groups = [], uGroup = new Int32Array(N), hGroups = [];
    var gid = 0;
    for (h = 0; h < H; h++) {
      var stG = sp.strata[h], cntG2 = stG.count;
      var hList = [];
      var ranges = [];
      if (bCv <= 0) {
        var start = 0;
        while (start < cntG2) {
          var sz = Math.min(basePop.clusterSize, cntG2 - start);
          if (cntG2 - (start + sz) === 1 && sz >= 2) sz += 1;   /* 余下 1 个并进本组 */
          ranges.push([start, start + sz]);
          start += sz;
        }
      } else {
        var b0 = Math.max(2, basePop.clusterSize);
        var nG = Math.max(2, Math.round(cntG2 / b0));
        if (2 * nG > cntG2) nG = Math.max(1, Math.floor(cntG2 / 2));
        var wtB = new Float64Array(nG), sumWB = 0, remB = cntG2 - 2 * nG;
        for (var k2 = 0; k2 < nG; k2++) {
          var gk = SL.gauss(rngB);
          wtB[k2] = Math.exp(1.25 * bCv * gk);
          sumWB += wtB[k2];
        }
        var sizesG = new Int32Array(nG), flB = 0;
        for (k2 = 0; k2 < nG; k2++) { sizesG[k2] = 2 + Math.floor(remB * wtB[k2] / sumWB); flB += sizesG[k2]; }
        var leftB = cntG2 - flB;
        var ordB = [];
        for (k2 = 0; k2 < nG; k2++) ordB.push(k2);
        /* 最大余数：按小数部分排 */
        ordB.sort(function (a, b) {
          var ra = (remB * wtB[a] / sumWB) % 1, rb = (remB * wtB[b] / sumWB) % 1;
          return rb - ra;
        });
        var pIdxB = 0;
        while (leftB > 0) { sizesG[ordB[pIdxB % nG]] += 1; leftB--; pIdxB++; }
        var st2 = 0;
        for (k2 = 0; k2 < nG; k2++) { ranges.push([st2, st2 + sizesG[k2]]); st2 += sizesG[k2]; }
      }
      for (var r2 = 0; r2 < ranges.length; r2++) {
        var a0 = ranges[r2][0], a1 = ranges[r2][1], len = a1 - a0;
        var members = new Int32Array(len), posArr = new Int32Array(len);
        var sY = 0, sZ = 0;
        for (var m2 = 0; m2 < len; m2++) {
          var posM = stG.idx[a0 + m2];
          posArr[m2] = posM;
          members[m2] = posM;
          sY += sp.y[posM];
          sZ += z[posM];
          uGroup[posM] = gid;
        }
        /* 群内总体方差（分母 size−1），供 PPS 理论方差精确计算 */
        var meanG = sY / len, ssG = 0, meanZG = sZ / len, ssZG = 0;
        for (m2 = 0; m2 < len; m2++) {
          var ddY = sp.y[posArr[m2]] - meanG; ssG += ddY * ddY;
          var ddZ = z[posArr[m2]] - meanZG; ssZG += ddZ * ddZ;
        }
        var gObj = { id: gid, h: h, size: len, sum: sY, mean: meanG, s2: ssG / Math.max(1, len - 1),
          sumZ: sZ, meanZ: meanZG, s2Z: ssZG / Math.max(1, len - 1), pos: posArr };
        groups.push(gObj);
        hList.push(gObj);
        gid++;
      }
      hGroups.push(hList);
    }
    sp.groups = groups;
    sp.uGroup = uGroup;
    sp.hGroups = hGroups;
    /* 每组规模累积分布（层内 PPS 抽群用） */
    sp.hGroupCdf = hGroups.map(function (list) {
      var cdf = new Float64Array(list.length), sN = 0, acc = 0;
      for (var q2 = 0; q2 < list.length; q2++) sN += list[q2].size;
      for (q2 = 0; q2 < list.length; q2++) { acc += list[q2].size; cdf[q2] = acc / sN; }
      return { cdf: cdf, total: sN };
    });

    /* PPS 单次抽群子样均值的理论方差（放回 PPS 抽群 + 群内无放回抽 b 个），逐层预计算。
       Var(Ȳ*) = Σ_g (size_g/N_h)[(1 − b_g/size_g)S_g²/b_g] + Σ_g (size_g/N_h)(ȳ_g − μ_h)² */
    var ppsDrawVarY = [], ppsDrawVarZ = [];
    for (h = 0; h < H; h++) {
      var list2 = hGroups[h], Nh = sp.strata[h].count, muH = sp.strata[h].mean, muZH = zStrata[h].mean;
      var vyW = 0, vzW = 0;
      for (var q3 = 0; q3 < list2.length; q3++) {
        var gg = list2[q3], sh2 = gg.size / Nh, bEff = Math.min(basePop.clusterSize, gg.size);
        var fpcG = 1 - bEff / gg.size;
        vyW += sh2 * (fpcG * gg.s2 / bEff + (gg.mean - muH) * (gg.mean - muH));
        vzW += sh2 * (fpcG * gg.s2Z / bEff + (gg.meanZ - muZH) * (gg.meanZ - muZH));
      }
      ppsDrawVarY.push(vyW);
      ppsDrawVarZ.push(vzW);
    }
    sp.ppsDrawVarY = ppsDrawVarY;
    sp.ppsDrawVarZ = ppsDrawVarZ;

    return sp;
  }

  /* ---- 方案构造与理论方差 ---- */
  function makePlan(spop, cfg) {
    cfg = normCfg(cfg);
    if (isBaseMode(cfg)) return SL.makePlan(spop, cfg.method, cfg.n, cfg.clusterSize, cfg.costRatio);
    var N = spop.N, H = spop.H;
    var n = Math.max(2, Math.min(Math.floor(cfg.n), N));
    var plan = { method: cfg.method, n: n, nEff: n, warn: '' };

    if (cfg.method === 'strat_prop' || cfg.method === 'strat_neyman' || cfg.method === 'strat_cost' || cfg.method === 'quota') {
      var w = [], caps = [], cst = SL.strataCost(H, cfg.costRatio);
      for (var h = 0; h < H; h++) {
        var st = spop.strata[h];
        var sUse = cfg.target === 'prop' ? spop.zStrata[h].sd : st.sd;
        w.push(cfg.method === 'strat_prop' || cfg.method === 'quota' ? st.count
          : (cfg.method === 'strat_cost' ? st.count * sUse / Math.sqrt(cst[h]) : st.count * sUse));
        caps.push(st.count);
      }
      plan.cost = cst;
      var minPer = n >= 2 * H ? 2 : 1;
      plan.nh = allocate(n, w, caps, minPer);
      var sum = 0, zero = 0;
      for (h = 0; h < H; h++) { sum += plan.nh[h]; if (plan.nh[h] === 0) zero++; }
      plan.nEff = sum;
      if (cfg.method === 'quota') plan.warn = '配额抽样不是概率抽样：基础权重只是按配额比例构造，逆概率加权无偏的前提不成立';
      else if (zero > 0) plan.warn = '样本量 ' + n + ' 少于层数 ' + H + '，有层抽不到样本，估计会漏掉这些层';
      else if (minPer === 1) plan.warn = '每层不足 2 个样本，层内方差退回总体层方差';
    } else if (cfg.method === 'cluster') {
      /* 扩展群结构：层内切群后，整群在「全体群」上等概率无放回抽 m 个 */
      plan.G = spop.groups.length;
      plan.M = spop.groups.length;
      plan.b = spop.clusterSize;
      plan.m = Math.max(2, Math.min(plan.M, Math.round(n / spop.clusterSize)));
      plan.bbar = N / plan.M;
      plan.nEff = Math.round(plan.m * plan.bbar);
    } else if (cfg.method === 'pps') {
      /* 层内 PPS：总目标 n 个单元，每层抽 b 个/群 → 层内抽 m_h 次群。
         总抽次保底 6*H（保证层内抽次间方差可估），再按层人口比例分配，各层至少 minP 次。 */
      var W = [], capM = [];
      for (h = 0; h < H; h++) {
        W.push(spop.strata[h].count);
        capM.push(Math.max(2, Math.min(200, spop.hGroups[h].length * 3)));
      }
      /* 单次群内抽取数不超过平均层容量的一半（保证抽次总量上限可达 2*H）；
         总抽次上限取 floor(0.8*N / plan.b)，保证计划抽中记录总数不超过 0.8N，有限总体参照方差始终为正 */
      plan.b = Math.min(Math.max(2, cfg.clusterSize || spop.clusterSize), Math.max(2, Math.floor(0.4 * N / H)));
      var maxTotalM = Math.floor(0.8 * N / plan.b);
      var totalM = Math.min(Math.max(6 * H, Math.round(n / plan.b)), Math.max(2 * H, maxTotalM));
      var mh = allocate(totalM, W, capM, Math.min(2, totalM >= 2 * H ? 2 : 1));
      plan.mh = mh;
      var nDraw = 0;
      for (h = 0; h < H; h++) nDraw += mh[h] * plan.b;
      plan.nEff = nDraw;
      plan.m = 0; for (var hm = 0; hm < H; hm++) plan.m += mh[hm];
      if (nDraw > n) plan.warn = '二阶段 PPS 为保证层内抽次方差可估设有抽次下限：目标样本量 ' + n + ' 低于下限，实际计划抽中约 ' + nDraw + ' 个单元';
      else if (nDraw < n) plan.warn = '二阶段 PPS 受总体容量与层内抽次上限约束：目标样本量 ' + n + ' 超出当前方案上限，实际计划抽中约 ' + nDraw + ' 个单元';
    } else if (cfg.method === 'sys') {
      plan.step = N / n;
    }
    return plan;
  }

  function truth(spop, cfg) {
    cfg = normCfg(cfg);
    if (cfg.target === 'prop') return spop.pTrue;
    if (cfg.target === 'total') return spop.N * spop.muTrue;
    return spop.muTrue;
  }

  /* 当前目标指标的向量与理论一阶方差 */
  function targetStats(spop, cfg) {
    if (cfg.target === 'prop') return { var1: spop.zVar1, var0: spop.zVar1 * (spop.N - 1) / spop.N, strataVar1: spop.zStrata.map(function (s) { return s.var1; }) };
    return { var1: spop.varPop1, var0: spop.varPop0, strataVar1: spop.strata.map(function (s) { return s.sd * s.sd; }) };
  }

  function critFor(spop, plan, cfg) {
    var df;
    if (cfg.method === 'cluster') df = (plan.m || 2) - 1;
    else if (cfg.method === 'pps') df = Math.min.apply(null, Array.from(plan.mh)) - 1;
    else if (plan.nh) df = plan.nEff - spop.H;
    else df = plan.nEff - 1;
    if (!(df >= 1)) df = 1;
    return { t: SL.tCrit975(df), df: df };
  }

  function theory(spop, plan, cfg) {
    cfg = normCfg(cfg);
    if (isBaseMode(cfg)) {
      var pBase = SL.makePlan(spop, cfg.method, cfg.n, cfg.clusterSize, cfg.costRatio);
      var thB = SL.theory(spop, pBase);
      return { v: thB.v, se: thB.se, vSrs: thB.vSrs, deff: thB.deff, note: thB.note, df: SL.critValue(spop, pBase).df, nEff: plan.nEff };
    }
    var ts = targetStats(spop, cfg), N = spop.N, H = spop.H, scale = cfg.target === 'total' ? N : 1;
    var nE = plan.nEff || plan.n;
    var vSrs = (1 - nE / N) * ts.var1 / nE;
    var v = NaN, note = '', df = critFor(spop, plan, cfg).df;

    if (cfg.method === 'srs_wor' || cfg.method === 'sys') {
      v = vSrs;
      if (cfg.method === 'sys') note = 'SRSWOR 近似（未含选择偏差）';
      else if (cfg.method === 'quota') note = '仅名义方差（非概率样本不含偏差方差）';
    } else if (cfg.method === 'srs_wr') {
      v = ts.var0 / nE;
    } else if (cfg.method === 'strat_prop' || cfg.method === 'strat_neyman' || cfg.method === 'strat_cost' || cfg.method === 'quota') {
      v = 0;
      for (var h = 0; h < H; h++) {
        var nh = plan.nh[h];
        if (nh < 1) continue;
        var W = spop.strata[h].count / N;
        v += W * W * (1 - nh / spop.strata[h].count) * ts.strataVar1[h] / nh;
      }
      if (cfg.method === 'quota') note = '按配额比例的名义分层方差（不含非概率选择偏差）';
    } else if (cfg.method === 'cluster') {
      /* 群总残差线性化方差（按扩展群结构重算） */
      var M = spop.groups.length, bbar = N / M, muT = cfg.target === 'prop' ? spop.pTrue : spop.muTrue;
      var ebar = 0, m2, mm;
      for (m2 = 0; m2 < M; m2++) {
        var gg = spop.groups[m2];
        ebar += (cfg.target === 'prop' ? gg.sumZ : gg.sum) - muT * gg.size;
      }
      ebar /= M;
      var se2 = 0;
      for (m2 = 0; m2 < M; m2++) {
        var g2 = spop.groups[m2];
        var de = (cfg.target === 'prop' ? g2.sumZ : g2.sum) - muT * g2.size - ebar;
        se2 += de * de;
      }
      se2 /= Math.max(1, M - 1);
      v = (1 - plan.m / M) * se2 / (plan.m * bbar * bbar);
      mm = plan.m;
      df = mm - 1;
    } else if (cfg.method === 'pps') {
      /* 分层放回 PPS：层方差 = 单次抽群方差 / m_h，总方差 = Σ W_h² v_h（理论 H-H 方差） */
      var isP = cfg.target === 'prop', bDraw = Math.max(1, plan.b || cfg.clusterSize || spop.clusterSize);
      v = 0;
      var dfN = 0, dfD = 0, minM = 1e9;
      for (h = 0; h < H; h++) {
        var mH = plan.mh[h], NhP = spop.strata[h].count, Wh2 = NhP / N;
        if (mH < 1) continue;
        var muHP = isP ? spop.zStrata[h].mean : spop.strata[h].mean, vh1 = 0;
        var hlP = spop.hGroups[h];
        for (var gp = 0; gp < hlP.length; gp++) {
          var gP = hlP[gp], shP = gP.size / NhP, bP = Math.min(bDraw, gP.size), s2P = isP ? gP.s2Z : gP.s2;
          var mGP = isP ? gP.meanZ : gP.mean;
          vh1 += shP * ((1 - bP / gP.size) * s2P / bP + (mGP - muHP) * (mGP - muHP));
        }
        minM = Math.min(minM, mH);
        var vh = vh1 / mH, ah = Wh2 * Wh2 * vh;
        v += ah;
        dfN += ah;
        if (mH >= 2) dfD += ah * ah / (mH - 1);
      }
      df = dfD > 0 ? dfN * dfN / dfD : Math.max(1, minM - 1);
      note = 'Hansen–Hurwitz 方差（放回 PPS 抽群）';
      nE = 0;
      for (h = 0; h < H; h++) nE += plan.mh[h] * (plan.b || spop.clusterSize);
      /* PPS 的实际入样数约为 nE，SRS 参照系按同样单元数算 */
      vSrs = (1 - nE / N) * ts.var1 / nE;
    }
    v = v * scale * scale;
    vSrs = vSrs * scale * scale;
    return { v: v, se: Math.sqrt(v), vSrs: vSrs, deff: v / vSrs, note: note, df: df, nEff: nE };
  }

  /* ---- 权重调整：在一组回应记录上按四种规则生成最终权重 ----
     posA: 抽中位置数组（全部抽中的，含未回应，供 resp 计算「原抽中样本」目标）
     w0A: 对应的基础设计权重；keep: 布尔数组（true=回应并进入估计）
     layerA: 位置所属层；grpA: 位置所属辅助组（0..2）
     targets: { total: 抽中总权重目标（或层目标）, layerTarget: 各层目标权重和数组或 null,
                grpTarget: 各辅助组目标权重和数组或 null }
     返回 { w: 回应记录的新权重数组（长度=样本记录数，未回应处为 0） } */
  function adjustWeights(idxList, w0All, grpAll, layerAll, adj, cfgX, nDrawnAll) {
    if (nDrawnAll == null) nDrawnAll = w0All.length;
    /* idxList: 本次参与估计的记录索引列表（已筛出回应者）；w0All/grpAll/layerAll 为全部抽中记录数组 */
    var n = idxList.length, w = new Float64Array(n), i, k;
    for (k = 0; k < n; k++) w[k] = w0All[idxList[k]];
    if (adj === 'none') return w;

    if (adj === 'resp') {
      /* 权重类别调整：按辅助组 g 分组，回应组权重和放大到全部抽中样本在该组的权重和。
         目标来自本次抽到的样本本身，不依赖外部人口资料。 */
      var fullG = [0, 0, 0], respG = [0, 0, 0];
      for (i = 0; i < nDrawnAll; i++) fullG[grpAll[i]] += w0All[i];
      for (k = 0; k < n; k++) respG[grpAll[idxList[k]]] += w0All[idxList[k]];
      var fG = [1, 1, 1];
      for (var g = 0; g < 3; g++) if (respG[g] > 0) fG[g] = fullG[g] / respG[g];
      for (k = 0; k < n; k++) w[k] *= fG[grpAll[idxList[k]]];
      return w;
    }

    if (adj === 'ps') {
      /* 事后分层（严格定义）：以「抽样层 × 辅助组」交叉格为后分层格子，权重和校准到外部已知的格子人口数 N_{hg} */
      var nCells = 0, i2;
      for (k = 0; k < n; k++) {
        var cell = layerAll[idxList[k]] * 3 + grpAll[idxList[k]];
        if (cell >= nCells) nCells = cell + 1;
      }
      var sumC = new Float64Array(nCells);
      for (k = 0; k < n; k++) {
        sumC[layerAll[idxList[k]] * 3 + grpAll[idxList[k]]] += w0All[idxList[k]];
      }
      for (k = 0; k < n; k++) {
        var cc = layerAll[idxList[k]] * 3 + grpAll[idxList[k]];
        var hC = layerAll[idxList[k]], gC = grpAll[idxList[k]];
        var tgtC = cfgX.hgTarget[hC][gC], sC = sumC[cc];
        if (sC > 0 && tgtC > 0) w[k] *= tgtC / sC;
      }
      return w;
    }

    /* rake：迭代比例拟合（IPF），轮流把层边际与辅助组边际校准到外部已知人数。
       目标层边际与辅助组边际若来自同一人口（自然相容），30 轮迭代即收敛到 1e-6 以内。 */
    var layerT = cfgX.layerTarget, grpT = cfgX.grpTarget, nG = grpT.length, nL = layerT.length;
    var sL = new Float64Array(nL), sG = new Float64Array(nG);
    for (var it = 0; it < 30; it++) {
      var h3, g3;
      for (h3 = 0; h3 < nL; h3++) sL[h3] = 0;
      for (k = 0; k < n; k++) sL[layerAll[idxList[k]]] += w[k];
      for (k = 0; k < n; k++) {
        var h4 = layerAll[idxList[k]];
        if (sL[h4] > 0 && layerT[h4] > 0) w[k] *= layerT[h4] / sL[h4];
      }
      for (g3 = 0; g3 < nG; g3++) sG[g3] = 0;
      for (k = 0; k < n; k++) sG[grpAll[idxList[k]]] += w[k];
      for (k = 0; k < n; k++) {
        var g4 = grpAll[idxList[k]];
        if (sG[g4] > 0 && grpT[g4] > 0) w[k] *= grpT[g4] / sG[g4];
      }
    }
    return w;
  }

  /* 加权样本方差（可靠性权重无偏式）：w 全相等时严格等于普通样本方差 */
  function weightedVar(vals, w, n, ybarW) {
    var s1 = 0, s2 = 0, i;
    for (i = 0; i < n; i++) { s1 += w[i]; s2 += w[i] * w[i]; }
    var den = s1 - s2 / Math.max(1e-30, s1);
    if (n < 2 || den <= 1e-12) return null;
    var ss = 0;
    for (i = 0; i < n; i++) { var d = vals[i] - ybarW; ss += w[i] * d * d; }
    return { s2: ss / den, sumW: s1, sumW2: s2, neff: (s1 * s1) / s2 };
  }

  /* 小型稠密线性方程求解（部分主元高斯消元），供校准残差的 WLS 正规方程使用 */
  function solveLin(A0, b0, p) {
    var A = [], i, j, k;
    for (i = 0; i < p; i++) { A.push(Array.prototype.slice.call(A0[i])); }
    for (j = 0; j < p; j++) A[j].push(b0[j]);
    for (i = 0; i < p; i++) {
      var piv = i;
      for (k = i + 1; k < p; k++) if (Math.abs(A[k][i]) > Math.abs(A[piv][i])) piv = k;
      if (piv !== i) { var tr = A[i]; A[i] = A[piv]; A[piv] = tr; }
      var d = A[i][i];
      if (Math.abs(d) < 1e-12) { A[i][i] = 1e-12; d = 1e-12; }
      for (k = i + 1; k < p; k++) {
        var f = A[k][i] / d;
        if (f === 0) continue;
        for (var c = i; c <= p; c++) A[k][c] -= f * A[i][c];
      }
    }
    var x = new Float64Array(p);
    for (i = p - 1; i >= 0; i--) {
      var s0 = A[i][p];
      for (j = i + 1; j < p; j++) s0 -= A[i][j] * x[j];
      x[i] = s0 / A[i][i];
    }
    return x;
  }

  /* 校准估计的 GREG 线性化残差 e_i = y_i − x_i'β̂（β̂ 用调整后权重做 WLS）：
     none 返回 null（沿用围绕均值的设计残差）；ps 用交叉格饱和模型（组内加权均值精确解）；
     resp / rake 用 层 + 组 可加工作模型。返回 { e, p }（e 长度 nR）。 */
  function calcGregResid(vals, w, nR, layerR, grpR, adj) {
    var i, k;
    if (adj === 'none' || nR < 4) return null;
    if (adj === 'ps') {
      var nC = 0;
      for (i = 0; i < nR; i++) {
        var c = layerR[i] * 3 + grpR[i];
        if (c >= nC) nC = c + 1;
      }
      var sw = new Float64Array(nC), swy = new Float64Array(nC), used = 0;
      for (i = 0; i < nR; i++) { var c2 = layerR[i] * 3 + grpR[i]; sw[c2] += w[i]; swy[c2] += w[i] * vals[i]; }
      var beta = new Float64Array(nC);
      for (k = 0; k < nC; k++) if (sw[k] > 1e-12) { beta[k] = swy[k] / sw[k]; used++; }
      var eP = new Float64Array(nR);
      for (i = 0; i < nR; i++) eP[i] = vals[i] - beta[layerR[i] * 3 + grpR[i]];
      return { e: eP, p: Math.max(1, used) };
    }
    /* 层 + 组 可加模型（H=1 时层指示自动省略；最大有效参数数 = 层数 + 2） */
    var hSet = {}, hs = [];
    for (i = 0; i < nR; i++) if (!hSet[layerR[i]]) { hSet[layerR[i]] = true; hs.push(layerR[i]); }
    hs.sort(function (a, b) { return a - b; });
    var baseH = hs[0], hMap = {};
    for (k = 0; k < hs.length; k++) hMap[hs[k]] = k;
    var p = 1 + Math.max(0, hs.length - 1) + 2;
    var X = [];
    for (i = 0; i < nR; i++) {
      var row = [1];
      for (k = 1; k < hs.length; k++) row.push(hMap[layerR[i]] === k ? 1 : 0);
      row.push(grpR[i] === 1 ? 1 : 0); row.push(grpR[i] === 2 ? 1 : 0);
      X.push(row);
    }
    var XtWX = [], XtWy = [];
    for (k = 0; k < p; k++) { XtWX.push(new Float64Array(p)); XtWy.push(0); }
    for (i = 0; i < nR; i++) {
      var wv = w[i], row2 = X[i], yv = vals[i];
      for (k = 0; k < p; k++) if (row2[k] !== 0) {
        XtWy[k] += wv * row2[k] * yv;
        for (var l = k; l < p; l++) if (row2[l] !== 0) XtWX[k][l] += wv * row2[k] * row2[l];
      }
    }
    for (k = 0; k < p; k++) for (var l2 = 0; l2 < k; l2++) XtWX[k][l2] = XtWX[l2][k];
    for (k = 0; k < p; k++) XtWX[k][k] += 1e-9 * (1 + XtWX[k][k]);   /* 轻微岭正则防空组奇异 */
    var bta = solveLin(XtWX, XtWy, p), eA = new Float64Array(nR);
    for (i = 0; i < nR; i++) {
      var pr2 = 0, r3 = X[i];
      for (k = 0; k < p; k++) pr2 += bta[k] * r3[k];
      eA[i] = vals[i] - pr2;
    }
    return { e: eA, p: p };
  }

  /* 置信区间：Wald（t 区间）或 Wilson（Korn–Graubard 有效样本量折算，截断在 nEff 以内） */
  function makeCI(est, v, df, cfg, nEffReal) {
    var t = SL.tCrit975(Math.max(1, df)), se = Math.sqrt(Math.max(0, v));
    if (cfg.target === 'prop' && cfg.interval === 'wilson') {
      var nT = nEffReal;
      if (est > 1e-12 && est < 1 - 1e-12 && v > 1e-15) {
        nT = (est * (1 - est)) / v;   /* KG 口径 ñ = p̂(1−p̂)/v̂ */
      }
      nT = Math.max(2, Math.min(nEffReal > 2 ? nEffReal : 2, nT));
      var tt = t * t, den = 1 + tt / nT;
      var cen = (est + tt / (2 * nT)) / den;
      var half = (t / den) * Math.sqrt(est * (1 - est) / nT + tt / (4 * nT * nT));
      var lo = cen - half, hi = cen + half;
      if (lo < 0) lo = 0;
      if (hi > 1) hi = 1;
      return { lo: lo, hi: hi, crit: t };
    }
    return { lo: est - t * se, hi: est + t * se, crit: t };
  }

  /* ---- 缓冲区 ---- */
  function makeBuf(spop) {
    var cap = Math.max(4096, spop.N * 2);
    return {
      pos: new Int32Array(cap), w0: new Float64Array(cap), dr: new Int32Array(cap),
      posR: new Int32Array(cap), w0R: new Float64Array(cap), layerR: new Int32Array(cap), grpR: new Int32Array(cap),
      vals: new Float64Array(cap), key: new Float64Array(cap),
      drSumS: new Float64Array(4096), drCnt: new Int32Array(4096), qArr: new Float64Array(4096)
    };
  }

  /* 键值法无放回加权抽 k 个（Efraimidis–Spirakis 指数竞赛）：
     每个单元生成 key = −ln(U)/qWeight，取最小的 k 个。用一个容量 k 的最大堆存当前最小的 k 个键，
     堆顶是这 k 个里最大的键（最先被淘汰者）。qW 全为 1 时严格等价于无放回简单随机抽样。 */
  function weightedPick(buf, srcIdx, m, k, qW, rng, outPos) {
    if (!buf.hKeys || buf.hKeys.length < k) {
      buf.hKeys = new Float64Array(Math.max(4096, k * 2));
      buf.hIdx = new Int32Array(Math.max(4096, k * 2));
    }
    var keys = buf.hKeys, hIdx = buf.hIdx, hn = 0, i;
    for (i = 0; i < m; i++) {
      var u = rng();
      if (u < 1e-15) u = 1e-15;
      var key = -Math.log(u) / qW[srcIdx[i]];
      if (hn < k) {
        hIdx[hn] = i; keys[hn] = key; hn++;
        if (hn === k) { for (var s = Math.floor(hn / 2) - 1; s >= 0; s--) siftDown(hIdx, keys, hn, s); }
      } else if (key < keys[0]) {
        hIdx[0] = i; keys[0] = key; siftDown(hIdx, keys, hn, 0);
      }
    }
    for (i = 0; i < hn; i++) outPos[i] = srcIdx[hIdx[i]];
    return hn;
  }
  function siftDown(hIdx, keys, n, s) {
    while (true) {
      var c = 2 * s + 1;
      if (c >= n) break;
      if (c + 1 < n && keys[c + 1] > keys[c]) c++;
      if (keys[s] >= keys[c]) break;
      var tk = keys[s]; keys[s] = keys[c]; keys[c] = tk;
      var ti = hIdx[s]; hIdx[s] = hIdx[c]; hIdx[c] = ti;
      s = c;
    }
  }

  /* ---- 单次抽样：返回与 SL.oneTrial 同构（ybar, v, nEff）并附 lo/hi/df/权重细节 ---- */
  function oneTrial(spop, plan, cfgIn, rng, buf, wantDetail) {
    if (!buf || !buf.pos) buf = makeBuf(spop);
    var cfg = cfgIn && cfgIn._norm ? cfgIn : normCfg(cfgIn);
    if (isBaseMode(cfg)) {
      var pBase = SL.makePlan(spop, cfg.method, cfg.n, cfg.clusterSize, cfg.costRatio);
      /* SL.oneTrial 依赖 buf.perm / samp / layerPerm / clusterPerm（SL.makeBuf 未对外导出），
         调用方若传入 RW.makeBuf 会报 undefined；基础委托不在模拟循环内，这里自备 SL 兼容缓冲区。 */
      var N0 = spop.N, p0 = 0, slBuf = {
        perm: new Int32Array(N0), samp: new Int32Array(Math.max(4, pBase.nEff || pBase.n || 4)),
        clusterPerm: new Int32Array(spop.M || Math.ceil(N0 / Math.max(1, spop.clusterSize)))
      };
      for (p0 = 0; p0 < N0; p0++) slBuf.perm[p0] = p0;
      for (p0 = 0; p0 < slBuf.clusterPerm.length; p0++) slBuf.clusterPerm[p0] = p0;
      if (pBase.nh) {
        slBuf.layerPerm = spop.strata.map(function (st) {
          var a = new Int32Array(st.count);
          for (var z9 = 0; z9 < st.count; z9++) a[z9] = z9;
          return a;
        });
      }
      var oB = SL.oneTrial(spop, pBase, rng, slBuf, wantDetail);
      var tB = SL.critValue(spop, pBase);
      if (oB.df) tB = { t: SL.tCrit975(oB.df), df: oB.df };
      var outB = { ybar: oB.ybar, v: oB.v, nEff: oB.nEff, nDrawn: oB.nEff, df: tB.df,
        lo: oB.ybar - tB.t * Math.sqrt(oB.v), hi: oB.ybar + tB.t * Math.sqrt(oB.v), nEffW: oB.nEff };
      if (wantDetail) {
        outB.idx = oB.idx; outB.sh = oB.sh; outB.nhTaken = oB.nhTaken; outB.se2 = oB.se2;
        outB.w = new Float64Array(oB.idx.length);
        outB.w0 = new Float64Array(oB.idx.length);
        var nbD = oB.idx.length;
        outB.drawnPos = oB.idx; outB.drawnW = outB.w; outB.drawnW0 = outB.w0;
        outB.drawnResp = new Uint8Array(nbD); outB.drawnGrp = new Int32Array(nbD);
        for (var q = 0; q < nbD; q++) {
          var ww = spop.N / Math.max(1, plan.nEff);
          if (plan.nh) ww = spop.strata[spop.layer[oB.idx[q]]].count / Math.max(1, plan.nh[spop.layer[oB.idx[q]]]);
          if (cfg.method === 'cluster') {
            var gCl = spop.uGroup ? spop.uGroup[oB.idx[q]] : -1;
            ww = (spop.M || Math.ceil(spop.N / spop.clusterSize)) / Math.max(1, pBase.m);
          }
          outB.w[q] = ww; outB.w0[q] = ww;
          outB.drawnResp[q] = 1;
          outB.drawnGrp[q] = spop.grp ? spop.grp[oB.idx[q]] : 0;
        }
      }
      return outB;
    }

    var N = spop.N, H = spop.H, m = cfg.method;
    var vec = cfg.target === 'prop' ? spop.z : spop.y;
    var scale = cfg.target === 'total' ? N : 1;
    var pos = buf.pos, w0 = buf.w0, dr = buf.dr, allGrp = buf.allGrp || (buf.allGrp = new Int32Array(pos.length));
    var nRec = 0, i, h, j;
    var layerDrawnCnt = new Int32Array(H);

    function pushRec(p, wBase, dNo) {
      if (nRec >= pos.length) return;
      pos[nRec] = p; w0[nRec] = wBase; dr[nRec] = dNo; allGrp[nRec] = spop.grp[p];
      layerDrawnCnt[spop.layer[p]]++;
      nRec++;
    }

    if (m === 'srs_wor' || m === 'sys') {
      var n = plan.n, perm = buf.perm || (buf.perm = new Int32Array(N));
      if (!buf.permInit) { for (i = 0; i < N; i++) perm[i] = i; buf.permInit = true; }
      if (m === 'srs_wor') {
        for (i = 0; i < n; i++) { var jj = i + Math.floor(rng() * (N - i)), tt = perm[i]; perm[i] = perm[jj]; perm[jj] = tt; }
        for (i = 0; i < n; i++) pushRec(perm[i], N / n, 0);
      } else {
        var step = plan.step, r0 = rng() * step;
        for (i = 0; i < n; i++) { var ps = Math.floor(r0 + i * step); if (ps >= N) ps = N - 1; pushRec(ps, N / n, 0); }
      }
    } else if (m === 'srs_wr') {
      for (i = 0; i < plan.n; i++) pushRec(Math.floor(rng() * N), N / plan.n, 0);
    } else if (m === 'strat_prop' || m === 'strat_neyman' || m === 'strat_cost') {
      for (h = 0; h < H; h++) {
        var st = spop.strata[h], nh = plan.nh[h];
        if (nh < 1) continue;
        var lp = buf['lp' + h] || (buf['lp' + h] = (function (cnt) { var a = new Int32Array(cnt); for (var z0 = 0; z0 < cnt; z0++) a[z0] = z0; return a; })(st.count));
        for (i = 0; i < nh; i++) { var j2 = i + Math.floor(rng() * (st.count - i)), t2 = lp[i]; lp[i] = lp[j2]; lp[j2] = t2; }
        for (i = 0; i < nh; i++) pushRec(st.idx[lp[i]], st.count / nh, 0);
      }
    } else if (m === 'quota') {
      var outP = buf.outP || (buf.outP = new Int32Array(2048));
      for (h = 0; h < H; h++) {
        var stQ = spop.strata[h], nhQ = plan.nh[h];
        if (nhQ < 1) continue;
        var got = weightedPick(buf, stQ.idx, stQ.count, nhQ, spop.qWeight, rng, outP);
        for (i = 0; i < got; i++) pushRec(outP[i], stQ.count / nhQ, 0);
      }
    } else if (m === 'cluster') {
      var grpArr = buf.grpArr || (buf.grpArr = (function (G) { var a = new Int32Array(G); for (var z1 = 0; z1 < G; z1++) a[z1] = z1; return a; })(spop.groups.length));
      var mm = plan.m, GG = spop.groups.length;
      for (i = 0; i < mm; i++) { var j3 = i + Math.floor(rng() * (GG - i)), t3 = grpArr[i]; grpArr[i] = grpArr[j3]; grpArr[j3] = t3; }
      var wCl = N / (mm * plan.bbar);
      for (i = 0; i < mm; i++) {
        var gp = spop.groups[grpArr[i]];
        for (j = 0; j < gp.size; j++) pushRec(gp.pos[j], wCl, i);
      }
    } else if (m === 'pps') {
      var bBase = Math.max(1, plan.b || cfg.clusterSize || spop.clusterSize);
      for (h = 0; h < H; h++) {
        var listG = spop.hGroups[h], cdfG = spop.hGroupCdf[h].cdf, mh = plan.mh[h], Nh = spop.strata[h].count;
        var drOffset = h * 512;
        var work = buf.workArr || (buf.workArr = new Int32Array(65536));
        for (j = 0; j < mh; j++) {
          var uP = rng(), gi = 0;
          while (gi < cdfG.length - 1 && cdfG[gi] < uP) gi++;
          var grpP = listG[gi], bJ = Math.min(bBase, grpP.size);
          for (var w2 = 0; w2 < grpP.size; w2++) work[w2] = grpP.pos[w2];
          for (i = 0; i < bJ; i++) {
            var j4 = i + Math.floor(rng() * (grpP.size - i));
            var tmpW = work[i]; work[i] = work[j4]; work[j4] = tmpW;
          }
          var wRecP = Nh / (mh * bJ);
          for (i = 0; i < bJ; i++) pushRec(work[i], wRecP, drOffset + j);
        }
      }
    }

    /* 回应筛选：单元是否回应按 φ_i 当次独立判定。记录回应者在抽中列表里的原始序号 respIdx。 */
    var respIdx = buf.respIdx || (buf.respIdx = new Int32Array(pos.length));
    var nR = 0, respByLayer = new Int32Array(H), firstByLayer = new Int32Array(H);
    for (h = 0; h < H; h++) firstByLayer[h] = -1;
    for (i = 0; i < nRec; i++) {
      var hR = spop.layer[pos[i]];
      if (firstByLayer[hR] < 0) firstByLayer[hR] = i;
      if (cfg.rr < 0.999999 && rng() >= spop.phi[pos[i]]) continue;
      respIdx[nR++] = i;
      respByLayer[hR]++;
    }
    /* 追访兜底：某层抽中了人但 0 回应时，把该层抽中顺序的第一个单元视为追访成功（层内近似均匀随机，避免权重无定义） */
    for (h = 0; h < H; h++) {
      if (layerDrawnCnt[h] > 0 && respByLayer[h] === 0 && firstByLayer[h] >= 0) respIdx[nR++] = firstByLayer[h];
    }

    var layerTarget = [], grpTarget = [spop.grpPop[0], spop.grpPop[1], spop.grpPop[2]], sTarget = 0;
    for (h = 0; h < H; h++) { layerTarget[h] = spop.strata[h].count; sTarget += layerTarget[h]; }
    var layerAllArr = buf.layerAll || (buf.layerAll = new Int32Array(pos.length));
    for (i = 0; i < nRec; i++) layerAllArr[i] = spop.layer[pos[i]];
    var wFinal = adjustWeights(respIdx.subarray(0, nR), w0, allGrp, layerAllArr, cfg.adj, { layerTarget: layerTarget, grpTarget: grpTarget, hgTarget: spop.hgPop }, nRec);

    var vals = buf.vals, posR = buf.posR, layerR = buf.layerR, grpR = buf.grpR;
    for (i = 0; i < nR; i++) {
      var pr = pos[respIdx[i]];
      posR[i] = pr; layerR[i] = spop.layer[pr]; grpR[i] = spop.grp[pr]; vals[i] = vec[pr] * scale;
    }
    var greg = calcGregResid(vals, wFinal, nR, layerR, grpR, cfg.adj);

    var sumW = 0, sumW2 = 0, ybar = 0, v = 0, df = 1, i2;
    for (i = 0; i < nR; i++) { sumW += wFinal[i]; sumW2 += wFinal[i] * wFinal[i]; }
    var nEffW = sumW * sumW / Math.max(1e-30, sumW2);

    if (m === 'pps') {
      /* 层内估计 μ̂_h 为回应记录加权均值；方差用独立抽次影响值聚合（Taylor 线性化）：
         u_j = Σ_{r∈抽次j} w_r(y_r − μ̂_h) / Σ_{层内} w，Var̂(μ̂_h) = [m_h/(m_h−1)]·Σ_j u_j²。
         当抽次内权重全相等时 u_j = (ȳ_j−μ̂_h)/m_h，上式严格退化为样本方差 s²/m_h。 */
      var estSum = 0, vSum = 0, dfN = 0, dfD = 0;
      var drS = buf.drSumS;
      for (h = 0; h < H; h++) {
        var Wh2 = spop.strata[h].count / N, mh2 = plan.mh[h], Wlh = 0, Alh = 0;
        if (mh2 < 2) continue;
        for (j = 0; j < mh2; j++) drS[j] = 0;
        for (i = 0; i < nR; i++) {
          if (layerR[i] !== h) continue;
          Wlh += wFinal[i]; Alh += wFinal[i] * vals[i];
        }
        var yh2 = Wlh > 0 ? Alh / Wlh : spop.strata[h].mean * scale;
        for (i = 0; i < nR; i++) {
          if (layerR[i] !== h) continue;
          var drL = dr[respIdx[i]] - h * 512;
          if (drL >= 0 && drL < mh2) drS[drL] += wFinal[i] * (greg ? greg.e[i] : (vals[i] - yh2));
        }
        var vh2 = 0;
        for (j = 0; j < mh2; j++) { var uj = drS[j] / Math.max(1e-30, Wlh); vh2 += uj * uj; }
        vh2 *= mh2 / Math.max(1, mh2 - 1);
        var ah2 = Wh2 * Wh2 * vh2;
        estSum += Wh2 * yh2;
        vSum += ah2;
        dfN += ah2;
        if (mh2 >= 2) dfD += ah2 * ah2 / (mh2 - 1);
      }
      ybar = estSum;
      v = vSum;
      df = dfD > 0 ? (dfN * dfN) / dfD : Math.max(1, plan.nEff - 2);
    } else if (plan.nh) {
      /* 分层：固定层权 W_h = N_h/N 合成层内加权均值，Satterthwaite 有效自由度 */
      var dfN2 = 0, dfD2 = 0;
      ybar = 0; v = 0;
      for (h = 0; h < H; h++) {
        var nhD = layerDrawnCnt[h];
        if (nhD < 1) continue;
        var WhS = spop.strata[h].count / N, Sw = 0, S2w = 0, Syw = 0, cntR = 0;
        for (i = 0; i < nR; i++) {
          if (layerR[i] !== h) continue;
          var wv = wFinal[i], vv = vals[i];
          Sw += wv; S2w += wv * wv; Syw += wv * vv; cntR++;
        }
        var ybarH = Sw > 0 ? Syw / Sw : spop.strata[h].mean * scale;
        ybar += WhS * ybarH;
        var s2LinH = 0;
        if (cntR >= 2 && Sw > 1e-12) {
          for (i = 0; i < nR; i++) {
            if (layerR[i] !== h) continue;
            var lh = wFinal[i] * (greg ? greg.e[i] : (vals[i] - ybarH)) / Sw;
            s2LinH += lh * lh;
          }
          s2LinH *= cntR / Math.max(1, cntR - (greg ? Math.min(cntR - 1, Math.ceil(greg.p / Math.max(1, H))) : 1));
        } else {
          s2LinH = (cfg.target === 'prop' ? spop.zStrata[h].var1 : spop.strata[h].sd * spop.strata[h].sd) * scale * scale / Math.max(1, nhD);
        }
        var fpcH = 1 - Math.min(0.999, nhD / spop.strata[h].count);
        var aH = WhS * WhS * fpcH * s2LinH;
        v += aH; dfN2 += aH;
        if (cntR >= 2) dfD2 += aH * aH / (cntR - 1);
      }
      df = dfD2 > 0 ? dfN2 * dfN2 / dfD2 : Math.max(1, plan.nEff - H);
    } else {
      /* 非分层：整体加权比值估计；整群全查用抽群聚合的线性化残差（保留群间同质性） */
      var wS = sumW, ybAll = 0;
      for (i = 0; i < nR; i++) ybAll += wFinal[i] * vals[i];
      ybAll = wS > 0 ? ybAll / wS : spop.muTrue * scale;
      ybar = ybAll;
      if (m === 'cluster') {
        var gRes = buf.gRes || (buf.gRes = new Float64Array(4096));
        for (j = 0; j < plan.m; j++) gRes[j] = 0;
        for (i = 0; i < nR; i++) {
          var dj = dr[respIdx[i]];
          if (dj >= 0 && dj < plan.m) gRes[dj] += wFinal[i] * (greg ? greg.e[i] : (vals[i] - ybAll));
        }
        var seG = 0;
        for (j = 0; j < plan.m; j++) seG += gRes[j] * gRes[j];
        v = (plan.m / Math.max(1, plan.m - 1)) * seG / Math.max(1e-30, wS * wS);
        df = plan.m - 1;
      } else {
        if (nR >= 2 && wS > 1e-12) {
          var linS = 0, pG = greg ? Math.min(nR - 1, greg.p) : 1;
          for (i = 0; i < nR; i++) { var la = wFinal[i] * (greg ? greg.e[i] : (vals[i] - ybAll)) / wS; linS += la * la; }
          var fpc0 = m === 'srs_wr' ? 0 : Math.max(0, 1 - nRec / N);
          v = fpc0 * (nR / Math.max(1, nR - pG)) * linS;   /* GREG/Hájek 线性化方差，等权无调整时严格等于 (1−n/N)s²/n */
          df = Math.max(1, nR - pG);
        } else {
          v = spop.varPop1 * scale * scale / Math.max(2, nEffW);
          df = Math.max(1, Math.round(nEffW) - 1);
        }
      }
    }

    var ci = makeCI(ybar, v, df, cfg, Math.max(2, Math.min(nEffW, Math.max(plan.nEff, 2))));
    var out = {
      ybar: ybar, v: v, df: df, nEff: nR, nDrawn: nRec, nEffW: nEffW,
      lo: ci.lo, hi: ci.hi, adjScale: sumW / Math.max(1e-30, sTarget)
    };
    if (wantDetail) {
      var dIdx = new Int32Array(nR), dW = new Float64Array(nR), dW0 = new Float64Array(nR);
      for (i = 0; i < nR; i++) { dIdx[i] = posR[i]; dW[i] = wFinal[i]; dW0[i] = w0[respIdx[i]]; }
      out.idx = dIdx; out.w = dW; out.w0 = dW0;
      var fPos = new Int32Array(nRec), fW0 = new Float64Array(nRec), fW = new Float64Array(nRec),
          fResp = new Uint8Array(nRec), fGrp = new Int32Array(nRec);
      var wOfDraw = new Float64Array(nRec);
      for (i = 0; i < nR; i++) wOfDraw[respIdx[i]] = wFinal[i];
      for (i = 0; i < nRec; i++) {
        fPos[i] = pos[i]; fW0[i] = w0[i]; fW[i] = wOfDraw[i]; fGrp[i] = allGrp[i];
        fResp[i] = wOfDraw[i] > 0 ? 1 : 0;
      }
      /* 追访兜底进入 respIdx 的人权重若恰好为 0 仍算回应：直接用映射标记 */
      for (i = 0; i < nR; i++) fResp[respIdx[i]] = 1;
      out.drawnPos = fPos; out.drawnW0 = fW0; out.drawnW = fW; out.drawnResp = fResp; out.drawnGrp = fGrp;
    }
    return out;
  }

  /* ---- 重复模拟 R 次 ---- */
  function simulate(spop, plan, cfgIn, R, seed, opts) {
    opts = opts || {};
    var cfg = normCfg(cfgIn);
    if (isBaseMode(cfg) && cfg.method !== 'pps' && cfg.method !== 'quota') {
      var planB = SL.makePlan(spop, cfg.method, cfg.n, cfg.clusterSize, cfg.costRatio);
      var sB = SL.simulate(spop, planB, R, seed);
      sB.truth = spop.muTrue;
      sB.nDrawnMean = planB.nEff;
      sB.nEffWMean = sB.nEff;
      sB.respRateMean = 1;
      sB.nEff = planB.nEff;
      sB.deffEmp = sB.empVar / SL.theory(spop, planB).vSrs;
      return sB;
    }
    var rng = SL.mulberry32(seed >>> 0), buf = makeBuf(spop);
    var tTrue = truth(spop, cfg);
    var means = new Float64Array(R), vars = new Float64Array(R), lo = new Float64Array(R), hi = new Float64Array(R), cov = new Uint8Array(R);
    var nEffMean = 0, nDrawMean = 0, nEffWMean = 0, c = 0, wSumTot = 0;
    for (var r = 0; r < R; r++) {
      var o = oneTrial(spop, plan, cfg, rng, buf, false);
      means[r] = o.ybar; vars[r] = o.v; lo[r] = o.lo; hi[r] = o.hi;
      cov[r] = (o.lo <= tTrue && tTrue <= o.hi) ? 1 : 0;
      c += cov[r];
      nEffMean += o.nEff; nDrawMean += o.nDrawn; nEffWMean += o.nEffW;
    }
    var mSum = 0, vSum = 0, vEst = 0, wSum = 0;
    for (r = 0; r < R; r++) mSum += means[r];
    var mBar = mSum / R;
    for (r = 0; r < R; r++) { var dv = means[r] - mBar; vSum += dv * dv; vEst += vars[r]; wSum += hi[r] - lo[r]; }
    var empVar = vSum / Math.max(1, R - 1);
    var nEffAvg = plan.nEff || Math.max(2, nDrawMean / R);
    var th0 = theory(spop, plan, cfg);
    var scaleF = cfg.target === 'total' ? spop.N : 1;
    var thVarTarget = (cfg.target === 'prop' ? spop.zVar1 : spop.varPop1) * (1 - nEffAvg / spop.N) / nEffAvg * scaleF * scaleF;
    return {
      R: R, means: means, vars: vars, lo: lo, hi: hi, cov: cov,
      meanOfMeans: mBar, empVar: empVar, empSE: Math.sqrt(empVar), meanV: vEst / R,
      coverage: c / R, meanWidth: wSum / R, bias: mBar - tTrue, truth: tTrue,
      nEff: nEffMean / R, nEffPlan: plan.nEff, nDrawnMean: nDrawMean / R, nEffWMean: nEffWMean / R,
      respRateMean: nEffMean / Math.max(1e-9, nDrawMean),
      crit: { t: SL.tCrit975(Math.max(1, th0.df)), df: th0.df },
      deffEmp: thVarTarget > 0 ? (empVar / thVarTarget) : NaN
    };
  }

  /* ---- 反推样本量（基于理论方差，tol 为均值或比例尺度半宽） ---- */
  function solveN(spop, cfgIn, tol) {
    var cfg = normCfg(cfgIn);
    /* tol 与返回 half 均按当前目标指标尺度（total 时为总量尺度） */
    cfg.adj = 'none';
    var H = spop.H, nMin = Math.min(Math.min(500, Math.floor(spop.N * 0.5)), Math.max(8, 2 * H)), nMax = Math.min(500, Math.floor(spop.N * 0.5));
    function halfAt(n) {
      cfg.n = n;
      var p = makePlan(spop, cfg), th = theory(spop, p, cfg);
      return th.se * SL.tCrit975(Math.max(1, th.df));
    }
    var nCur = Math.max(nMin, Math.min(nMax, Math.round(cfg.n)));
    if (halfAt(nCur) <= tol) {
      /* 已达标：向小找最小整数 n */
      var lo0 = nMin, hi0 = nCur;
      for (var i = 0; i < 20 && lo0 < hi0; i++) {
        var mid = Math.floor((lo0 + hi0) / 2);
        if (halfAt(mid) <= tol) hi0 = mid; else lo0 = mid + 1;
      }
      return { n: lo0, half: halfAt(lo0), reachable: true, capped: lo0 <= nMin };
    }
    if (halfAt(nMax) > tol) return { n: nMax, half: halfAt(nMax), reachable: false, capped: false };
    var lo = nCur, hi = nMax;
    for (var k = 0; k < 22 && lo < hi; k++) {
      var m2 = Math.floor((lo + hi) / 2);
      if (halfAt(m2) <= tol) hi = m2; else lo = m2 + 1;
    }
    return { n: lo, half: halfAt(lo), reachable: true, capped: false };
  }

  /* ---- 预调查包装：支持扩展设计（PPS 按群数、配额按样本数）与非均值指标 ---- */
  function pilotDraw(spop, cfgIn, pilotN, seed) {
    var cfg = normCfg(cfgIn);
    var rng = SL.mulberry32(seed >>> 0);
    var useZ = cfg.target === 'prop';
    var vec = useZ ? spop.z : spop.y, scale = cfg.target === 'total' ? spop.N : 1;
    var H = spop.H, N = spop.N;
    if (cfg.method === 'cluster') {
      /* 整群预调查的 pilotN 在界面上是「预调查群数」，必须乘以群大小折算成单元数再交给 makePlan；
         此前直接当单元数传入，设 8 群会被 round(8/clusterSize) 压成 2 群。 */
      var G = spop.M || Math.ceil(N / Math.max(1, cfg.clusterSize));
      var mWant = Math.max(3, Math.min(Math.min(40, G), Math.round(pilotN)));
      var pCfgC = {}; for (var kc in cfg) pCfgC[kc] = cfg[kc];
      pCfgC.n = mWant * Math.max(2, cfg.clusterSize || spop.clusterSize);
      var plC = makePlan(spop, pCfgC), bufC = makeBuf(spop);
      var trC = oneTrial(spop, plC, pCfgC, rng, bufC, true);
      return { tr: trC, plan: plC };
    }
    /* PPS 与其他分层/简单方法：pilotN 是目标抽中单元数；PPS 的层抽次下限由 makePlan 统一处理并在 plan.warn 说明 */
    var pCfg2 = {}; for (var k2 in cfg) pCfg2[k2] = cfg[k2];
    pCfg2.n = Math.max(2 * H, Math.min(pilotN, Math.floor(N * 0.5)));
    var pl = makePlan(spop, pCfg2), buf2 = makeBuf(spop);
    var tr2 = oneTrial(spop, pl, pCfg2, rng, buf2, true);
    return { tr: tr2, plan: pl };
  }

  /* 预调查结果 → 推荐正式调查样本量与发放量。
     est: { s, sdArr, pHat, se2 }（在目标均值尺度上估出的离散度） */
  function recommendN(spop, cfgIn, est, tol, respRate) {
    var cfg = normCfg(cfgIn);
    var rr = Math.max(0.05, Math.min(1, respRate == null ? cfg.rr : respRate));
    /* 构造规划用总体副本：把离散程度替换为预调查估计 */
    var pp = {};
    for (var k in spop) if (Object.prototype.hasOwnProperty.call(spop, k)) pp[k] = spop[k];
    if (cfg.target === 'prop' && est.pHat != null) {
      var ph = Math.max(0.005, Math.min(0.995, est.pHat));
      pp.zVar1 = ph * (1 - ph) * spop.N / (spop.N - 1);
      pp.zStrata = spop.zStrata.map(function (s, h) {
        var phh = est.pArr && est.pArr[h] != null ? Math.max(0.005, Math.min(0.995, est.pArr[h])) : ph;
        return { mean: s.mean, sd: Math.sqrt(phh * (1 - phh)), var1: phh * (1 - phh) * spop.strata[h].count / Math.max(1, spop.strata[h].count - 1) };
      });
    } else if (est.sdArr) {
      pp.varPop1 = est.s * est.s;
      pp.strata = spop.strata.map(function (s, h) {
        return { count: s.count, mean: s.mean, sd: est.sdArr[h], idx: s.idx };
      });
    }
    var sol = solveN(pp, cfg, tol);   /* tol 与 sol.half 同为当前目标指标尺度 */
    return {
      nEff: sol.n, nIssue: Math.ceil(sol.n / rr), respRate: rr,
      halfAtN: sol.half,
      reachable: sol.reachable, capped: sol.capped, plan: makePlan(pp, cfg)
    };
  }

  /* 四种调整横向对比（共同随机数种子，比较更干净） */
  function compareAdjustments(spop, plan, cfgIn, R, seed) {
    var modes = ['none', 'resp', 'ps', 'rake'];
    var out = [];
    for (var i = 0; i < modes.length; i++) {
      var c2 = {}; for (var k in cfgIn) c2[k] = cfgIn[k];
      c2.adj = modes[i];
      var s = simulate(spop, plan, c2, R, seed, { quick: true });
      out.push({
        adj: modes[i], bias: s.bias, coverage: s.coverage, meanWidth: s.meanWidth,
        nEffWMean: s.nEffWMean, nEffMean: s.nEff, respRateMean: s.respRateMean, se: s.empSE
      });
    }
    return out;
  }

  return {
    DEFAULTS: DEFAULTS,
    normCfg: normCfg,
    isBaseMode: isBaseMode,
    enrich: enrich,
    makePlan: makePlan,
    theory: theory,
    critFor: critFor,
    truth: truth,
    oneTrial: oneTrial,
    simulate: simulate,
    solveN: solveN,
    pilotDraw: pilotDraw,
    recommendN: recommendN,
    compareAdjustments: compareAdjustments,
    makeBuf: makeBuf
  };
})();

if (typeof module !== 'undefined') {
  if (typeof SL === 'undefined') { global.SL = require('./sampling-core.js'); }
  module.exports = RW;
}

