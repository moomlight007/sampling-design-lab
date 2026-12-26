/* 实地调查扩展引擎（survey-engine.js, RW）的数值验证与回归断言
   覆盖：零回归委托、低比例区间、群大小不等与 PPS、非随机无回答与四种校准、
        非概率配额抽样与调整边界、样本量反推与预调查闭环。
   运行：node verify-survey.js  → 生成 survey_js_result.json */
const SL = require('./sampling-core.js');
const RW = require('./survey-engine.js');
const fs = require('fs');

const R = 12000;
const base = SL.buildPopulation({ N: 5000, H: 3, d: 3, sv: 0.5, sigma: 1, mu: 100, order: 'random', seed: 42, clusterSize: 20 });

function build(rwOpt, popOpt) {
  const bp = popOpt ? SL.buildPopulation(Object.assign({ N: 5000, H: 3, d: 3, sv: 0.5, sigma: 1, mu: 100, order: 'random', seed: 42, clusterSize: 20 }, popOpt)) : base;
  return RW.enrich(bp, Object.assign({ seed: 42, p0: 0.32, rr: 0.7, biasNr: 0.8, mnar: 0.15, qBias: 0.45, bCv: 0 }, rwOpt || {}));
}
function runCase(sp, cfgIn, seed, rNum) {
  const cfg = RW.normCfg(cfgIn);
  const plan = RW.makePlan(sp, cfg);
  const th = RW.theory(sp, plan, cfg);
  const sim = RW.simulate(sp, plan, cfg, rNum || R, seed || 20261226);
  return {
    method: cfg.method, target: cfg.target, interval: cfg.interval, adj: cfg.adj,
    rr: cfg.rr, biasNr: cfg.biasNr, nPlan: cfg.n, nEffPlan: plan.nEff, mPlan: plan.m || null, mh: plan.mh ? Array.from(plan.mh) : null,
    thSE: th.se, empSE: sim.empSE, meanSE: Math.sqrt(sim.meanV), deffEmp: sim.deffEmp,
    seRelDiff: (sim.empSE - th.se) / th.se,
    bias: sim.bias, coverage: sim.coverage, truth: sim.truth,
    nDrawnMean: sim.nDrawnMean, nEffWMean: sim.nEffWMean
  };
}

const out = { env: { node: process.version, R }, zeroRegression: {}, prop: [], pps: [], nonresponse: [], quota: [], planning: [] };

/* 1. 零回归：默认配置必须与 SL 逐位一致 */
const spBase = build({ rr: 1 });
let maxAbsDiff = 0;
for (const m of ['srs_wor', 'srs_wr', 'strat_prop', 'strat_neyman', 'strat_cost', 'cluster', 'sys']) {
  const c = RW.normCfg({ method: m, n: 120, costRatio: 3 });
  const pR = RW.makePlan(spBase, c), pS = SL.makePlan(spBase, m, 120, 20, 3);
  const tR = RW.theory(spBase, pR, c), tS = SL.theory(spBase, pS);
  const sR = RW.simulate(spBase, pR, c, 2000, 99), sS = SL.simulate(spBase, pS, 2000, 99);
  maxAbsDiff = Math.max(maxAbsDiff, Math.abs(tR.v - tS.v), Math.abs(sR.empSE - sS.empSE), Math.abs(sR.coverage - sS.coverage));
}
out.zeroRegression = { maxAbsDiff };
if (maxAbsDiff !== 0) throw new Error('零回归失败：默认配置与 SL 不一致，最大差 ' + maxAbsDiff);

/* 2. 比例指标：低比例下 Wald 与 Wilson 对比 */
for (const p0 of [0.32, 0.03, 0.008]) {
  const sp = build({ p0 });
  for (const method of ['srs_wor', 'strat_prop']) {
    for (const interval of ['wald', 'wilson']) {
      out.prop.push(Object.assign({ p0 }, runCase(sp, { method, n: 200, target: 'prop', interval }, 101)));
    }
  }
}
const waldLow = out.prop.find(r => r.p0 === 0.008 && r.method === 'srs_wor' && r.interval === 'wald');
const wilLow = out.prop.find(r => r.p0 === 0.008 && r.method === 'srs_wor' && r.interval === 'wilson');
if (Math.abs(spBase.pTrue - 0.32) > 1e-12) throw new Error('pTrue 计算错误');
if (waldLow.coverage > 0.88 || wilLow.coverage < 0.94) throw new Error('低比例下 Wald 崩塌或 Wilson 覆盖不足的现象未复现');

/* 3. PPS（放回 PPS 抽群 + 群内无放回）：等群与不等群 */
for (const bCv of [0, 0.6]) {
  for (const H of [1, 3]) {
    const sp = build({ bCv }, { H });
    const rowP = runCase(sp, { method: 'pps', n: 240, clusterSize: 10, bCv }, 202, 12000); rowP.H = H; rowP.bCv = bCv; out.pps.push(rowP);
  }
}
for (const r of out.pps) {
  if (Math.abs(r.seRelDiff) > 0.03) throw new Error('PPS 理论与经验 SE 偏差超 3%: ' + JSON.stringify(r));
  if (r.coverage < 0.925 || r.coverage > 0.97) throw new Error('PPS 覆盖率偏离合理区间: ' + r.coverage);
}

/* 4. 非随机无回答与四种调整：mnar 三档 × SRS/分层 × 四种调整 */
for (const mnar of [0, 0.15, 0.8]) {
  const sp = build({ rr: 0.7, biasNr: 0.8, mnar });
  for (const method of ['srs_wor', 'strat_prop']) {
    const row = { mnar, method, theoryBiasNone: method === 'strat_prop' ? sp.nrBiasTheoryStratMean : sp.nrBiasTheoryMean, rows: [] };
    for (const adj of ['none', 'resp', 'ps', 'rake']) {
      row.rows.push(runCase(sp, { method, n: 200, rr: 0.7, biasNr: 0.8, mnar, adj }, 303));
    }
    out.nonresponse.push(row);
    const noneB = row.rows[0].bias;
    if (Math.abs(noneB - row.theoryBiasNone) / Math.abs(row.theoryBiasNone) > 0.03) {
      throw new Error('未调整模拟偏差与 AAPOR 理论偏差公式偏差超 2%');
    }
    if (mnar === 0) {
      for (const r of row.rows.slice(1)) {
        if (Math.abs(r.bias) > 0.02) throw new Error('MAR 下调整后残余偏差超 0.02: ' + method + ' ' + r.adj);
      }
      for (const r of row.rows.slice(2)) {
        if (r.coverage < 0.91 || r.coverage > 0.97) throw new Error('MAR 下 ps/rake 覆盖率超合理区间: ' + r.coverage);
      }
    }
    if (mnar === 0.8) {
      if (row.rows[2].bias >= row.rows[0].bias || Math.abs(row.rows[2].bias) < 0.04) {
        throw new Error('MNAR 残余边界演示失效');
      }
    }
  }
}

/* 5. 配额抽样：qBias=0 退化为分层比例抽样；qBias>0 存在选择偏差且边际校准部分有效 */
const spQ0 = build({ qBias: 0 });
out.quota.push({ qBias: 0, rows: ['none', 'resp', 'ps', 'rake'].map(adj => runCase(spQ0, { method: 'quota', n: 150, qBias: 0, rr: 1, adj }, 404, 8000)) });
for (const qb of [0.3, 0.45]) {
  const spQ = build({ qBias: qb });
  out.quota.push({ qBias: qb, rows: ['none', 'resp', 'ps', 'rake'].map(adj => runCase(spQ, { method: 'quota', n: 150, qBias: qb, rr: 1, adj }, 404, 8000)) });
}
if (Math.abs(out.quota[0].rows[0].bias) > 0.015 || out.quota[0].rows[0].coverage < 0.92) throw new Error('qBias=0 配额未退化为概率分层');
for (const q of out.quota.slice(1)) {
  const b0 = Math.abs(q.rows[0].bias), b2 = Math.abs(q.rows[2].bias);
  if (b0 < 0.15 || b2 >= b0 * 0.85 || b2 < 0.08) throw new Error('配额选择偏差校准规律异常: ' + JSON.stringify(q));
}

/* 6. 反推与预调查闭环（mean / prop / total） */
for (const tg of ['mean', 'prop', 'total']) {
  const c = RW.normCfg({ method: 'strat_prop', n: 120, target: tg, rr: 0.75 });
  const tol = tg === 'mean' ? 0.25 : (tg === 'prop' ? 0.04 : 1200);
  const sol = RW.solveN(spBase, c, tol);
  const pAt = RW.makePlan(spBase, Object.assign({}, c, { n: sol.n }));
  const thAt = RW.theory(spBase, pAt, c);
  const pd = RW.pilotDraw(spBase, c, 60, 4321), tr = pd.tr;
  let pHat = null, pArr = null, s = Math.sqrt(spBase.varPop1), sdArr = spBase.strata.map(x => x.sd);
  if (tg === 'prop') {
    pArr = [];
    let zs = 0;
    for (let i = 0; i < tr.idx.length; i++) zs += spBase.z[tr.idx[i]];
    pHat = zs / tr.idx.length;
    for (let h = 0; h < spBase.H; h++) {
      let zh = 0, nh = 0;
      for (let i = 0; i < tr.idx.length; i++) if (spBase.layer[tr.idx[i]] === h) { zh += spBase.z[tr.idx[i]]; nh++; }
      pArr.push(nh ? zh / nh : pHat);
    }
  }
  const rec = RW.recommendN(spBase, c, { s, sdArr, pHat, pArr }, tol, 0.75);
  const ok = Math.abs(sol.half - tol) / tol < 0.03 && rec.nEff > 0 && rec.nIssue >= rec.nEff;
  if (!ok) throw new Error('反推或预调查推荐不收敛: ' + tg + ' half=' + sol.half);
  out.planning.push({ target: tg, tol, solveN: sol.n, solveHalf: sol.half, thSEatSolveN: thAt.se, recNEff: rec.nEff, recNIssue: rec.nIssue, recHalfAtN: rec.halfAtN, pilotDrawn: tr.idx.length });
}

fs.writeFileSync('survey_js_result.json', JSON.stringify(out, null, 2));
console.log('扩展引擎 JS 验证全部断言通过 → survey_js_result.json');
console.log('  零回归最大差 =', maxAbsDiff);
console.log('  p0=0.008 Wald 覆盖率 =', waldLow.coverage, 'Wilson 覆盖率 =', wilLow.coverage);
console.log('  PPS 最大 SE 相对差 =', Math.max.apply(null, out.pps.map(r => Math.abs(r.seRelDiff))).toFixed(5));
