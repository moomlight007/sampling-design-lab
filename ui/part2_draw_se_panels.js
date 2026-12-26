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
    var vRefSrs = (spop && state.target === 'prop') ? spop.zVar1 : pop.varPop1;
    if (spop && state.target === 'total') vRefSrs *= pop.N * pop.N;
    function seSrs(n) { return Math.sqrt(Math.max(1e-12, (1 - n / pop.N)) * vRefSrs / n); }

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

    $('seMeta').textContent = isExt() ? '每个实测点跑 200 次（' + tgtLabel() + '尺度）' : '每个实测点跑 300 次';
  }

  /* ---- 标准误曲线数据（带缓存） ---- */
  function getSeCurve() {
    var nMax = Math.min(500, Math.floor(pop.N * 0.5));
    var nMin = 8;
    var key = [pop.N, pop.H, pop.param.d, pop.param.sv, pop.param.skew, pop.order, pop.param.seed,
      state.method, state.clusterSize, state.N, state.costRatio,
      isExt() ? ('X|' + state.target + '|' + state.labRr + '|' + state.biasNr + '|' + state.mnar + '|' + state.adj + '|' + state.p0 + '|' + state.bCv + '|' + state.qBias + '|' + state.interval) : ''].join('|');
    if (seCache.key === key && seCache.data) return seCache.data;

    var list = [];
    for (var i = 0; i < 8; i++) {
      var v = Math.round(nMin * Math.pow(nMax / nMin, i / 7));
      if (list.indexOf(v) < 0) list.push(v);
    }
    if (list.indexOf(state.n) < 0 && state.n <= nMax) list.push(state.n);
    list.sort(function (a, b) { return a - b; });

    var data = [];
    var extNow = isExt(), cExt = extNow ? cfgRW() : null;
    for (i = 0; i < list.length; i++) {
      if (extNow) {
        var cfgI = Object.assign({}, cExt, { n: list[i] });
        var pI = RW.makePlan(spop, cfgI);
        var sI = RW.simulate(spop, pI, cfgI, 200, (pop.param.seed + i * 7919 + 13) >>> 0);
        data.push({ n: list[i], nEff: pI.nEff, se: sI.empSE });
      } else {
        var p2 = SL.makePlan(pop, state.method, list[i], state.clusterSize, state.costRatio);
        var s2 = SL.simulate(pop, p2, 300, (pop.param.seed + i * 7919 + 13) >>> 0);
        data.push({ n: list[i], nEff: p2.nEff, se: s2.empSE });
      }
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
    var card2Title = '有效样本量';
    if (isExt() && typeof sim.nEffWMean === 'number') {
      card2Title = '权重有效样本量';
      var wEffPct = sim.nEff > 0 ? Math.min(100, sim.nEffWMean / sim.nEff * 100) : 100;
      nEqTxt = fmt(sim.nEffWMean, 1);
      nEqNote = '(Σw)²/Σw²，为平均回应人数的 ' + wEffPct.toFixed(0) + '%';
    }

    var cards = [
      ['实际样本量', String(isExt() ? plan.nEff : sim.nEff),
        isExt() && state.labRr < 0.999999 ? '设定抽 ' + plan.nEff + '，平均回应 ' + sim.nEff.toFixed(0) + ' 个' : (plan.nEff !== plan.n ? '设定 ' + plan.n : '抽样比 ' + ((isExt() ? plan.nEff : sim.nEff) / pop.N * 100).toFixed(1) + '%'), ''],
      [card2Title, nEqTxt, nEqNote, ''],
      ['经验标准误', fmt(sim.empSE, 4), '自波动 ±' + (100 / Math.sqrt(2 * (sim.R - 1))).toFixed(1) + '%', ''],
      ['理论标准误', fmt(th.se, 4), th.note || '按公式计算', ''],
      ['设计效应 DEFF', fmt(d, 3), deffNote + rhoTxt, deffCls],
      ['95% 覆盖率', (cov * 100).toFixed(1) + '%', '理想值 95%', covCls],
      ['平均区间宽度', fmt(sim.meanWidth, 4), 'CI 上下限之差', ''],
      ['偏差', fmt(sim.bias, 4), '估计' + tgtLabel() + ' − 真值' + tgtLabel(), biasCls]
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
    if (isExt() && spop) {
      var tEx = SL.tCrit975(Math.max(1, th.df));
      var curEx = th.se * tEx, solEx = RW.solveN(spop, cfgRW(), state.tol), curH = fmtHalf(curEx), tolH = fmtHalf(state.tol);
      var tx;
      if (!solEx.reachable) tx = '样本量上限 ' + solEx.n + ' 只能做到 ±' + fmtHalf(solEx.half) + '，达不到 ±' + tolH;
      else if (solEx.capped) tx = '下限 ' + solEx.n + ' 已满足 ±' + tolH + '，再小无法估方差';
      else if (curEx <= state.tol) tx = '当前 ±' + curH + ' 已达标，最少需 n ≈ ' + solEx.n;
      else tx = '需 n ≈ ' + solEx.n + '（当前 ' + plan.nEff + '，理论半宽 ±' + curH + '）';
      el.textContent = tx;
      el.style.color = solEx.reachable ? '' : '#c0392b';
      return;
    }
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

    if (isExt() && spop) {
      if (state.method === 'pps') {
        var mhArr = Array.from(plan.mh), minMh = Math.min.apply(null, mhArr);
        out.push('二阶段放回 PPS：各层共抽 ' + plan.m + ' 个抽次（每层 ' + mhArr.join('/') + ' 次），按群规模占比成比例有放回抽群，每次在群内无放回抽至多 ' + plan.b + ' 个单元，实际抽中约 ' + plan.nEff + ' 个。均值按 Hansen–Hurwitz 抽次均值思路合成，方差用抽次聚合的线性化残差估计。');
        if (minMh < 6) out.push('有层只分到 ' + minMh + ' 个抽群抽次，抽次方差估计自由度偏低，区间容易偏宽或波动大。');
      }
      if (state.method === 'quota') {
        if (state.qBias === 0) out.push('配额倾向强度为 0：层内抽取权重全部相等，配额样本等价于分层比例分配的概率样本，名义分层方差与实际表现吻合。');
        else out.push('配额抽样不是概率抽样：倾向权重与 y 相关（倾向强度 ' + state.qBias.toFixed(2) + '），会产生选择偏差，上方「理论标准误」只是按配额比例算的名义方差，不含偏差项，请以实测偏差与覆盖率为准。');
      }
      if (state.target === 'prop') {
        if (state.interval === 'wald' && state.p0 < 0.03) out.push('总体比例仅 ' + state.p0.toFixed(3) + '，二项计数很稀疏，Wald 区间的覆盖率会明显低于 95%。把上方「比例区间算法」切到 Wilson 再对比。');
        else if (state.interval === 'wilson') out.push('Wilson 区间按 Korn–Graubard 口径把当前方差折算成有效样本量 ñ=p̂(1−p̂)/v̂（不超过权重有效样本量），再解 Wilson 得分区间，对低比例更稳健。');
      }
      if (state.labRr < 0.999999) {
        var bTh = (plan.nh && state.method !== 'quota' && state.method !== 'pps') ? spop.nrBiasTheoryStratMean : spop.nrBiasTheoryMean;
        var adjName = { none: '不调整（直接用原设计权重）', resp: '权重类别调整（对齐本次抽中样本的三个辅助组权重和）', ps: '事后分层（层×辅助组交叉格权重和校准到已知人口格子数）', rake: 'Raking 迭代比例拟合（同时匹配已知层边际与辅助组边际）' }[state.adj];
        out.push('无回答模拟已开启：总体平均回应率 ' + (spop.meanPhi * 100).toFixed(1) + '%，回应倾向含组间差异（强度 ' + state.biasNr.toFixed(2) + '）与组内 MNAR 残余（' + state.mnar.toFixed(2) + '）。当前权重方式为「' + adjName + '」。该回应结构下未调整均值的理论偏差约 ' + (bTh >= 0 ? '+' : '') + bTh.toFixed(4) + '（分层合成公式消去了层间回应率差异）。');
        if (state.mnar > 0.5) out.push('组内不可校准残余较高：辅助变量解释不了的那部分无回答仍留在样本里，任何边际校准都无法彻底消除残余偏差，覆盖率下降是正常现象。');
      }
      out.push('辅助变量说明：三个辅助规模组按与 y 相关的框内辅助指标三等分（总体人数 ' + spop.grpPop.join('/') + '），视作抽样框已知的规模档信息，供权重校准使用；不依赖结果变量本身。');
    }
    $('notes').innerHTML = out.map(function (t) { return '<div>' + t + '</div>'; }).join('');
  }

  /* ---- 调查阶段：预调查 → 正式调查 ----
