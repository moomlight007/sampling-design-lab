/* 把 JS 侧的验证结果写成 JSON，供生成验证记录 */
const SL = require('./sampling-core.js');
const fs = require('fs');

const N = 5000, H = 3, d = 2.0, sv = 0.5, b = 30, n = 120, R = 20000;  /* b=30 时 5000/30 不能整除，检验比率估计 */
const pop = SL.buildPopulation({ N, H, d, sv, sigma: 1, mu: 100, order: 'random', seed: 42, clusterSize: b });

const rows = [];
for (const m of ['srs_wor', 'srs_wr', 'strat_prop', 'strat_neyman', 'strat_cost', 'cluster', 'sys']) {
  const plan = SL.makePlan(pop, m, n, b, 9);   /* 分层类统一传成本比 9，对不用成本的方法无影响 */
  const th = SL.theory(pop, plan);
  const sim = SL.simulate(pop, plan, R, 2024);
  rows.push({
    method: m, neff: plan.nEff,
    th_se: th.se, th_v: th.v, deff: th.deff,
    emp_se: sim.empSE, mean_v: sim.meanV, cov: sim.coverage,
    rel_se: (sim.empSE - th.se) / th.se,
    rel_v: (sim.meanV - th.v) / th.v
  });
}

/* 理论关系 */
const relations = [];
for (const dd of [0, 1, 3]) {
  const p2 = SL.buildPopulation({ N, H: 3, d: dd, sv: 0.5, sigma: 1, mu: 100, order: 'random', seed: 42, clusterSize: b });
  const g = (m) => SL.theory(p2, SL.makePlan(p2, m, n, b)).deff;
  relations.push({ d: dd, prop: g('strat_prop'), neyman: g('strat_neyman'), cluster: g('cluster') });
}

/* 群大小与 DEFF（有序排列） */
const clusterCurve = [];
for (const bb of [5, 10, 20, 40]) {
  const p3 = SL.buildPopulation({ N, H: 3, d: 2, sv: 0.5, sigma: 1, mu: 100, order: 'sorted', seed: 42, clusterSize: bb });
  const plan = SL.makePlan(p3, 'cluster', n, bb);
  clusterCurve.push({ b: bb, m: plan.m, neff: plan.nEff, deff: SL.theory(p3, plan).deff });
}

fs.writeFileSync('js_result.json', JSON.stringify({
  env: { node: process.version, N, H, d, sv, b, n, R, mu: pop.muTrue, sd: pop.sdPop },
  rows, relations, clusterCurve
}, null, 1));
console.log('已写出 js_result.json');
