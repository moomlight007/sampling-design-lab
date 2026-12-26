/* 边界与极端参数检查：滑块拖到底时不能崩、不能给错数 */
const SL = require('./sampling-core.js');

const cases = [
  { tag: '小总体大抽样比', N: 500, H: 1, d: 0, sv: 0, n: 400, b: 20, method: 'srs_wor' },
  { tag: '六层小样本', N: 200, H: 6, d: 3, sv: 0.4, n: 20, b: 10, method: 'strat_prop' },
  { tag: '内曼六层小样本', N: 200, H: 6, d: 3, sv: 0.8, n: 24, b: 10, method: 'strat_neyman' },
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
    const pop = SL.buildPopulation({ N: c.N, H: c.H, d: c.d, sv: c.sv, sigma: 1, mu: 100, order: 'random', seed: 7, clusterSize: c.b });
    const plan = SL.makePlan(pop, c.method, c.n, c.b);
    const th = SL.theory(pop, plan);
    const sim = SL.simulate(pop, plan, 8000, 99);
    const rel = (sim.empSE - th.se) / th.se * 100;
    console.log(
      c.tag.padEnd(18),
      String(plan.nEff).padStart(5),
      th.se.toFixed(4).padStart(8),
      sim.empSE.toFixed(4).padStart(8),
      (rel.toFixed(1) + '%').padStart(8),
      sim.coverage.toFixed(3).padStart(6),
      plan.warn || ''
    );
    edgeRows.push({ tag: c.tag, neff: plan.nEff, th_se: th.se, emp_se: sim.empSE,
      rel: rel / 100, cov: sim.coverage, warn: plan.warn || '' });
  } catch (e) {
    console.log(c.tag.padEnd(18), '崩溃:', e.message);
    edgeRows.push({ tag: c.tag, error: e.message });
  }
}

/* 分层分配是否满足整数约束 */
console.log('\n分层分配检查（n=24, H=6, 层容量 33/33/34/33/33/34）');
const pop2 = SL.buildPopulation({ N: 200, H: 6, d: 0, sv: 0.8, sigma: 1, mu: 100, order: 'random', seed: 7, clusterSize: 10 });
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

require('fs').writeFileSync('edge_result.json', JSON.stringify(edgeRows, null, 1));
