/* 边界与极端参数检查：滑块拖到底时不能崩、不能给错数 */
const SL = require('./sampling-core.js');

const cases = [
  { tag: '小总体大抽样比', N: 500, H: 1, d: 0, sv: 0, n: 400, b: 20, method: 'srs_wor' },
  { tag: '六层小样本', N: 300, H: 6, d: 3, sv: 0.4, n: 20, b: 10, method: 'strat_prop' },
  { tag: '内曼六层小样本', N: 300, H: 6, d: 3, sv: 0.8, n: 24, b: 10, method: 'strat_neyman' },
  { tag: '十二层小样本', N: 1000, H: 12, d: 5, sv: 0.5, n: 60, b: 20, method: 'strat_neyman' },
  { tag: '二十四层极限', N: 2000, H: 24, d: 6, sv: 0.5, n: 60, b: 20, method: 'strat_prop' },
  { tag: '层容量悬殊', N: 5000, H: 6, d: 3, sv: 0.5, skew: 1, n: 120, b: 20, method: 'strat_prop' },
  { tag: '极少群整群', N: 1000, H: 1, d: 0, sv: 0, n: 100, b: 50, method: 'cluster' },
  { tag: '系统抽样大样本量', N: 3000, H: 2, d: 2, sv: 0, n: 1000, b: 30, method: 'sys' },
  { tag: '有放回', N: 800, H: 2, d: 1, sv: 0.3, n: 60, b: 20, method: 'srs_wr' },
  { tag: 'n 超过 N 的钳制', N: 100, H: 1, d: 0, sv: 0, n: 500, b: 20, method: 'srs_wor' },
  { tag: '单层选分层', N: 1000, H: 1, d: 0, sv: 0, n: 100, b: 20, method: 'strat_prop' }
];

const edgeRows = [];
console.log('案例'.padEnd(20), 'nEff', 'SE理论', 'SE经验', '相对差', '覆盖率', '警告');
for (const c of cases) {
  try {
    const pop = SL.buildPopulation({ N: c.N, H: c.H, d: c.d, sv: c.sv, skew: c.skew || 0, sigma: 1, mu: 100, order: 'random', seed: 7, clusterSize: c.b });
    const plan = SL.makePlan(pop, c.method, c.n, c.b);
    const th = SL.theory(pop, plan);
    const sim = SL.simulate(pop, plan, 8000, 99);
    const rel = (sim.empSE - th.se) / th.se * 100;
    const clampNote = pop.H !== c.H ? 'H 从 ' + c.H + ' 钳到 ' + pop.H + '；' : '';
    console.log(
      c.tag.padEnd(18),
      String(plan.nEff).padStart(5),
      th.se.toFixed(4).padStart(8),
      sim.empSE.toFixed(4).padStart(8),
      (rel.toFixed(1) + '%').padStart(8),
      sim.coverage.toFixed(3).padStart(6),
      clampNote + (plan.warn || '')
    );
    edgeRows.push({ tag: c.tag, neff: plan.nEff, th_se: th.se, emp_se: sim.empSE,
      rel: rel / 100, cov: sim.coverage, warn: (clampNote + (plan.warn || '')).trim(), H: pop.H });
  } catch (e) {
    console.log(c.tag.padEnd(18), '崩溃:', e.message);
    edgeRows.push({ tag: c.tag, error: e.message });
  }
}

/* 分层分配是否满足整数约束 */
const pop2 = SL.buildPopulation({ N: 300, H: 6, d: 0, sv: 0.8, sigma: 1, mu: 100, order: 'random', seed: 7, clusterSize: 10 });
console.log('\n分层分配检查（n=24, H=6, 层容量 ' + pop2.strata.map(s => s.count).join('/') + '）');
for (const m of ['strat_prop', 'strat_neyman']) {
  const p = SL.makePlan(pop2, m, 24, 10);
  const nh = Array.from(p.nh);
  const caps = pop2.strata.map(s => s.count);
  console.log(m, 'nh =', nh.join(','), '| 合计', nh.reduce((a, b) => a + b, 0),
    '| 每层>=2:', nh.every(v => v >= 2), '| 不超容量:', nh.every((v, i) => v <= caps[i]));
}

/* 成本最优分配：独立按 n_h ∝ N_h·S_h/√c_h 算一遍，检查取整后的分配是否与之相符 */
console.log('\n成本最优分配检查（H=6, n=120, 成本比 9）');
{
  const p = SL.makePlan(pop2, 'strat_cost', 120, 10, 9);
  const nh = Array.from(p.nh);
  const c = Array.from(p.cost);
  const raw = pop2.strata.map((st, h) => st.count * st.sd / Math.sqrt(c[h]));
  const tot = raw.reduce((a, b) => a + b, 0);
  const want = raw.map(v => v / tot * 120);
  const dev = nh.map((v, i) => Math.abs(v - want[i]));
  console.log('c =', c.map(v => v.toFixed(1)).join('/'), '| 连续解 =', want.map(v => v.toFixed(1)).join(','),
    '| 取整后 =', nh.join(','), '| 最大偏差', Math.max(...dev).toFixed(2));
  /* 成本比 1 必须与内曼逐位相同 */
  const a = Array.from(SL.makePlan(pop2, 'strat_cost', 120, 10, 1).nh).join();
  const b = Array.from(SL.makePlan(pop2, 'strat_neyman', 120, 10).nh).join();
  console.log('成本比 1 是否等于内曼:', a === b, '(' + a + ')');
}

/* 层数上限与层容量分布：层数不再写死，容量可以不等 */
console.log('\n层数上限与层容量分布');
const extra = { layerCap: [], skewSizes: [], skewAlloc: [], dfCompare: [], degenerate: null, clampH: null };
[200, 500, 960, 2000, 20000].forEach(N => {
  console.log('N=' + N, 'H 上限 =', SL.maxLayers(N));
  extra.layerCap.push({ N: N, maxH: SL.maxLayers(N) });
});
{
  const over = SL.buildPopulation({ N: 5000, H: 99, d: 3, sv: 0.5, skew: 0, sigma: 1, mu: 100, order: 'random', seed: 7, clusterSize: 20 });
  const tot = over.strata.reduce((a, s) => a + s.count, 0);
  console.log('H=99 请求 →', '实际 H=' + over.H, '| 容量合计 =', tot, '/ N=' + over.N);
  extra.clampH = { asked: 99, got: over.H, total: tot, N: over.N };
  [0, 0.5, 1].forEach(sk => {
    const p = SL.buildPopulation({ N: 5000, H: 6, d: 3, sv: 0.5, skew: sk, sigma: 1, mu: 100, order: 'random', seed: 7, clusterSize: 20 });
    const cnt = p.strata.map(s => s.count);
    console.log('skew=' + sk, '容量 =', cnt.join('/'), '| 合计', cnt.reduce((a, b) => a + b, 0),
      '| 最小层', Math.min(...cnt));
    extra.skewSizes.push({ skew: sk, sizes: cnt, total: cnt.reduce((a, b) => a + b, 0) });
  });
  /* 容量偏斜下比例分配与内曼分配的分歧 */
  const psk = SL.buildPopulation({ N: 5000, H: 6, d: 3, sv: 0.5, skew: 1, sigma: 1, mu: 100, order: 'random', seed: 7, clusterSize: 20 });
  ['strat_prop', 'strat_neyman'].forEach(m => {
    const pl = SL.makePlan(psk, m, 120, 20);
    const deff = SL.theory(psk, pl).deff;
    console.log('skew=1 n=120', m, 'nh =', Array.from(pl.nh).join(','), '| DEFF =', deff.toFixed(3));
    extra.skewAlloc.push({ method: m, nh: Array.from(pl.nh), deff: deff });
  });
}

/* 层数多、每层样本少：Satterthwaite 自由度与固定 n−H 的覆盖率对比 */
console.log('\n大层数的区间自由度（H=20, N=2000, skew=1, n=40 与 n=120）');
function coverageTwoWays(pop, plan, R, seed) {
  const rng = SL.mulberry32(seed >>> 0);
  const buf = {
    perm: Int32Array.from({ length: pop.N }, (_, i) => i),
    samp: new Int32Array(Math.max(4, plan.nEff)),
    gmeans: null,
    layerPerm: pop.strata.map(st => Int32Array.from({ length: st.count }, (_, i) => i)),
    clusterPerm: Int32Array.from({ length: pop.M }, (_, i) => i)
  };
  const dfFix = Math.max(1, plan.nEff - pop.H);
  const tFix = SL.tInv(0.975, dfFix);
  let cSat = 0, cFix = 0, bias = 0, dfSum = 0;
  for (let r = 0; r < R; r++) {
    const o = SL.oneTrial(pop, plan, rng, buf);
    const se = Math.sqrt(o.v);
    const tSat = SL.tCrit975(o.df);
    if (Math.abs(o.ybar - pop.muTrue) <= tSat * se) cSat++;
    if (Math.abs(o.ybar - pop.muTrue) <= tFix * se) cFix++;
    bias += o.ybar - pop.muTrue;
    dfSum += o.df;
  }
  return { covSat: cSat / R, covFix: cFix / R, bias: bias / R, dfMean: dfSum / R };
}
{
  const pbig = SL.buildPopulation({ N: 2000, H: 20, d: 3, sv: 0.5, skew: 1, sigma: 1, mu: 100, order: 'random', seed: 11, clusterSize: 20 });
  [40, 60, 120].forEach(n => {
    const pl = SL.makePlan(pbig, 'strat_prop', n, 20);
    const r = coverageTwoWays(pbig, pl, 20000, 4242);
    console.log('n=' + n, '| nh =', Array.from(pl.nh).join(','), '| 平均自由度', r.dfMean.toFixed(1),
      '| Satterthwaite 覆盖率', r.covSat.toFixed(3), '| 固定 n−H 覆盖率', r.covFix.toFixed(3),
      '| 偏差', r.bias.toFixed(4));
    extra.dfCompare.push({ n: n, nh: Array.from(pl.nh), dfMean: r.dfMean,
      covSat: r.covSat, covFix: r.covFix, bias: r.bias });
  });
}

/* 样本量少于层数：分配降到每层 1 个，估计量仍覆盖全部层 */
console.log('\n样本量少于层数的退化路径（H=20, n=10）');
{
  const pbig = SL.buildPopulation({ N: 2000, H: 20, d: 3, sv: 0.5, skew: 1, sigma: 1, mu: 100, order: 'random', seed: 11, clusterSize: 20 });
  const pl = SL.makePlan(pbig, 'strat_prop', 10, 20);
  const nh = Array.from(pl.nh);
  const sim = SL.simulate(pbig, pl, 20000, 77);
  console.log('nh =', nh.join(','), '| 抽到样本的层数', nh.filter(v => v > 0).length, '/', pbig.H,
    '| 偏差', sim.bias.toFixed(4), '| 覆盖率', sim.coverage.toFixed(3), '| 警告：' + (pl.warn || '无'));
  /* 把 n 抬到层数以上，分配应恢复每层至少 1 个、覆盖率回升 */
  const pl2 = SL.makePlan(pbig, 'strat_prop', 40, 20);
  const sim2 = SL.simulate(pbig, pl2, 20000, 77);
  console.log('n=40 对照：每层', Array.from(pl2.nh).join(','), '| 偏差', sim2.bias.toFixed(4), '| 覆盖率', sim2.coverage.toFixed(3));
  extra.degenerate = {
    n: 10, nh: nh, covered: nh.filter(v => v > 0).length, H: pbig.H,
    bias: sim.bias, cov: sim.coverage, warn: pl.warn || '',
    n2: 40, nh2: Array.from(pl2.nh), bias2: sim2.bias, cov2: sim2.coverage
  };
}

require('fs').writeFileSync('edge_result.json',
  JSON.stringify({ rows: edgeRows, extra: extra }, null, 1));
