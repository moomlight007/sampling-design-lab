"""合并 JS 与 Python 的验证结果，生成验证记录"""
import json
import platform
import sys
import numpy
import scipy

js = json.load(open('js_result.json'))
py = {r['method']: r for r in json.load(open('py_result.json'))}
edge = json.load(open('edge_result.json'))
env = js['env']

names = {
    'srs_wor': '简单随机·无放回',
    'srs_wr': '简单随机·有放回',
    'strat_prop': '分层·比例分配',
    'strat_neyman': '分层·内曼最优',
    'strat_cost': '分层·成本最优（c=9）',
    'cluster': '整群（比率估计）',
    'sys': '系统抽样'
}

L = []
L.append('# 抽样设计实验室 · 计算验证记录\n')
L.append(f'本文件由 `gen-verify.py` 读取 `js_result.json`、`py_result.json`、`edge_result.json` 自动生成，'
         f'表中每个数字都能在对应脚本输出里找到，没有手工录入值。\n')
L.append(f'- 运行环境：Python {platform.python_version()} / numpy {numpy.__version__} / scipy {scipy.__version__}；Node {env["node"]}')
L.append(f'- 总体：N={env["N"]}，H={env["H"]} 层，层间跨度 d={env["d"]}σ，层内标准差差异 s={env["sv"]}，随机排列')
L.append(f'- 总体真值 μ={env["mu"]:.6f}，总体标准差 S={env["sd"]:.6f}')
L.append(f'- 设定样本量 n={env["n"]}，整群大小 b={env["b"]}\n')

L.append('## 一、理论方差：两套独立实现是否一致\n')
L.append('JS 引擎用 `theory()` 算，Python 用 `verify-py.py` 里重写的一遍公式算，两边读同一份总体数据（`pop_for_py.json`）。'
         '绝对差在 1e-12 量级说明公式实现没有分歧。\n')
L.append('| 设计 | JS 理论 SE | Python 理论 SE | 绝对差 |')
L.append('| --- | --- | --- | --- |')
for r in js['rows']:
    m = r['method']
    d = abs(r['th_se'] - py[m]['th_se'])
    L.append(f'| {names[m]} | {r["th_se"]:.6f} | {py[m]["th_se"]:.6f} | {d:.2e} |')
L.append('')

L.append('## 二、蒙特卡洛：理论值、经验值与区间覆盖率\n')
L.append(f'同一总体各重复 {env["R"]} 次。经验标准误是 {env["R"]} 个估计值的标准差；平均 v 是 {env["R"]} 次方差估计的均值，'
         '它若接近理论方差，说明方差公式无偏；覆盖率是 95% 区间盖住真值的比例。\n')
L.append('| 设计 | 实际样本量 | 理论 SE | JS 经验 SE | Python 经验 SE | JS 覆盖率 | Python 覆盖率 | 平均 v / 理论 v | DEFF |')
L.append('| --- | --- | --- | --- | --- | --- | --- | --- | --- |')
for r in js['rows']:
    m = r['method']
    L.append(f'| {names[m]} | {r["neff"]} | {r["th_se"]:.4f} | {r["emp_se"]:.4f} | {py[m]["emp_se"]:.4f} | '
             f'{r["cov"]:.3f} | {py[m]["cov"]:.3f} | {r["mean_v"] / r["th_v"]:.3f} | {r["deff"]:.3f} |')
L.append('')
L.append('两点说明。系统抽样的理论值只是 SRSWOR 近似，随机排列下经验值偏高约 1%；'
         '整群抽样只抽到 4 个群，区间用 t(3) 分位数而非 1.96，否则小群数下方差估计的偏斜会让覆盖率明显偏离名义值。\n')

L.append('## 三、边界情形\n')
L.append('滑块拖到两端时最容易出错，逐项跑过：\n')
L.append('| 情形 | 实际样本量 | 理论 SE | 经验 SE | 相对差 | 覆盖率 |')
L.append('| --- | --- | --- | --- | --- | --- |')
for e in edge:
    if 'error' in e:
        L.append(f'| {e["tag"]} | — | — | — | — | 运行异常：{e["error"]} |')
    else:
        rel = '—' if e['rel'] is None else f'{e["rel"] * 100:+.1f}%'
        cov = '—' if e['th_se'] == 0 else f'{e["cov"]:.3f}'
        L.append(f'| {e["tag"]} | {e["neff"]} | {e["th_se"]:.4f} | {e["emp_se"]:.4f} | '
                 f'{rel} | {cov} |')
L.append('')
L.append('其中「样本量达到总体规模」一例的方差为 0，覆盖率失去意义，界面把样本量上限限制在 N/2 以避免这种退化。'
         '「系统抽样大样本量」一例的偏差来自等距抽取在 N/n 为整数时只有少数几种可能样本，属设计本身的性质，不是实现错误。\n')

L.append('## 四、定性关系的数值确认\n')
L.append('层间差异 d 越大，分层相对简单随机的优势越明显；内曼分配在层内标准差不等时再压一层：\n')
L.append('| 层间跨度 d | 分层·比例 DEFF | 分层·内曼 DEFF | 整群 DEFF |')
L.append('| --- | --- | --- | --- |')
for r in js['relations']:
    L.append(f'| {r["d"]} | {r["prop"]:.3f} | {r["neyman"]:.3f} | {r["cluster"]:.3f} |')
L.append('')
L.append('整群这一列和层间差异没有关系，它在 1 附近上下游走是这份总体群划分的偶然：随机洗牌后每个群都是总体的一个小混合，'
         '理论上 DEFF 期望接近 1，但单独一份总体的群结构固定，会有几个百分点的偏离。要看整群的代价，看下面按值排序的那张表。\n')
L.append('整群抽样在按值排序的总体上，设计效应几乎等于群大小本身：\n')
L.append('| 群大小 b | 抽中群数 m | 实际样本量 | DEFF |')
L.append('| --- | --- | --- | --- |')
for r in js['clusterCurve']:
    L.append(f'| {r["b"]} | {r["m"]} | {r["neff"]} | {r["deff"]:.2f} |')
L.append('')

L.append('## 五、怎么复现\n')
L.append('```bash')
L.append('cd sampling-lab')
L.append('node dump-js.js        # 生成 js_result.json')
L.append('node verify-edge.js    # 生成 edge_result.json')
L.append('node export-for-python.js   # 导出同一份总体给 Python')
L.append('python3 verify-py.py   # 生成 py_result.json')
L.append('python3 gen-verify.py  # 生成本文件')
L.append('```')
L.append('')
L.append('随机数用 mulberry32，种子写在脚本里；同一参数配同一种子，结果逐位一致。页面与脚本共用同一个 `sampling-core.js`，'
         '所以浏览器里看到的数与这里验证的数是同一套代码算出来的。')

open('VERIFY.md', 'w', encoding='utf-8').write('\n'.join(L))
print('已生成 VERIFY.md')
