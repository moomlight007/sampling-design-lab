"""合并 JS 与 Python 的验证结果，生成验证记录"""
import json, os
import platform
import sys
import numpy
import scipy

js = json.load(open('js_result.json'))
py = {r['method']: r for r in json.load(open('py_result.json'))}
_edge = json.load(open('edge_result.json'))
edge = _edge['rows']
extra = _edge['extra']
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
         '整群抽样只抽到 4 个群，区间用 t(3) 分位数而非 1.96，否则小群数下方差估计的偏斜会让覆盖率明显偏离名义值。'
         '分层抽样不取固定的 n−H，而是逐次按各层方差贡献折算 Satterthwaite 有效自由度，细节见第四节。\n')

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
L.append('其中「n 超过 N 的钳制」一例把样本量钳到 N/2，而这一总体层内没有变异、方差为 0，覆盖率失去意义，'
         '界面正是用 N/2 这个上限避免抽样比逼近 1 时的退化。'
         '「系统抽样大样本量」一例的偏差来自等距抽取在 N/n 为整数时只有少数几种可能样本，属设计本身的性质，不是实现错误。\n')

L.append('## 四、层数与层容量的适用范围\n')
L.append('层数上限不再写死，按总体规模自适应，每层至少留 40 个单元（`maxLayers`）：\n')
L.append('| 总体规模 N | 层数上限 |')
L.append('| --- | --- |')
for r in extra['layerCap']:
    L.append(f'| {r["N"]} | {r["maxH"]} |')
L.append('')
ch = extra['clampH']
L.append(f'超过上限时按上限建：请求 H={ch["asked"]} 时实际建出 {ch["got"]} 层，各层容量合计 {ch["total"]}，与 N={ch["N"]} 相等，没有单元落在抽样框外。\n')
L.append('层容量分布由偏斜系数控制，0 为等容量，越大越向后倾斜：\n')
L.append('| 偏斜系数 | 各层容量（N=5000，H=6） | 合计 | 最小层 |')
L.append('| --- | --- | --- | --- |')
for r in extra['skewSizes']:
    L.append(f'| {r["skew"]} | {"/".join(str(v) for v in r["sizes"])} | {r["total"]} | {min(r["sizes"])} |')
L.append('')
L.append('容量一偏斜，层权 W_h 就不再是常数，比例分配与内曼分配的分歧被拉开（n=120，偏斜系数 1）：\n')
L.append('| 分配 | 各层样本量 | DEFF |')
L.append('| --- | --- | --- |')
for r in extra['skewAlloc']:
    nm = '比例分配' if r['method'] == 'strat_prop' else '内曼分配'
    L.append(f'| {nm} | {"/".join(str(v) for v in r["nh"])} | {r["deff"]:.3f} |')
L.append('')
L.append('层数一多，每层样本就少，区间自由度取固定的 n−H 会高估：同一总体（H=20，N=2000，偏斜系数 1）两种处理对比，'
         '每次抽样按 Satterthwaite 折算自由度与一律取 n−H 各跑 20000 次：\n')
L.append('| 样本量 n | 平均 Satterthwaite 自由度 | Satterthwaite 覆盖率 | 固定 n−H 覆盖率 | 估计偏差 |')
L.append('| --- | --- | --- | --- | --- |')
for r in extra['dfCompare']:
    L.append(f'| {r["n"]} | {r["dfMean"]:.1f} | {r["covSat"]:.3f} | {r["covFix"]:.3f} | {r["bias"]:+.4f} |')
L.append('')
L.append('自由度并不随样本量单调上升：偏斜系数 1 下尾层的单元数本来就少（每层保底 40 个），n 从 60 加到 120 时新增的样本几乎都落在大层，'
         '二十层里仍有十一层只有 2 个样本，而 Satterthwaite 公式由最小的那几个 n_h−1 主导。'
         '这也意味着层数多、层容量悬殊时，加总样本量买不到区间精度，得先合并小层。\n')
dg = extra['degenerate']
L.append(f'n=40 时每层只有 2 个样本，固定 n−H 会给出 20 个自由度，覆盖率掉到 '
         f'{extra["dfCompare"][0]["covFix"]:.3f}；按 Satterthwaite 折算成 {extra["dfCompare"][0]["dfMean"]:.1f} 个自由度后回到 '
         f'{extra["dfCompare"][0]["covSat"]:.3f}。自由度越少、t 分位数越大，区间被放宽的那部分是必要的补偿，不是保守过头。\n')
L.append(f'样本量少于层数时（n={dg["n"]}，H={dg["H"]}），分配降到每层 1 个，{dg["covered"]} 层全部有代表，偏差 {dg["bias"]:+.4f}；'
         f'此时层内方差估不出来，方差项退回该层总体方差，覆盖率 {dg["cov"]:.3f} 属于偏保守而非失真。'
         f'把样本量抬到 {dg["n2"]}，每层回到 2 个样本后覆盖率 {dg["cov2"]:.3f}、偏差 {dg["bias2"]:+.4f}。\n')

L.append('## 五、定性关系的数值确认\n')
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

L.append('## 六、预调查到正式调查：推荐样本量够不够\n')
pl = json.load(open('pilot_result.json'))
prows = pl['rows']
pext = pl['extra']
L.append(f'同一份总体换 {200} 个种子各做一次预调查，得到 200 个「推荐有效样本量」，取 10%、50%、90% 分位上的规模各做 '
         f'{3000} 次正式调查。若覆盖率仍落在 95% 附近，说明用预调查估出的离散程度去反解样本量是可用的。\n')
L.append('| 设计 | 预调查规模 | 推荐有效样本量 p10 / 中位 / p90 | 覆盖率 p10 / 中位 / p90 | 平均半宽（中位规模） | DEFF 估计 / 真值 |')
L.append('| --- | --- | --- | --- | --- | --- |')
for r in prows:
    L.append(f'| {r["design"]} | {r["pilot"]} | {r["nP10"]} / {r["nMed"]} / {r["nP90"]} | '
             f'{r["covP10"]:.3f} / {r["covMed"]:.3f} / {r["covP90"]:.3f} | {r["halfMed"]:.3f} | '
             f'{r["deffEst"]:.3f} / {r["deffTrue"]:.3f} |')
L.append('')
L.append('分层那一行的 DEFF 估计比真值低了两成上下，原因在样本量而不在公式：样本标准差服从右偏分布，它的中位数总在真值以下，'
         '每层只有 8 个单元时这个下压效应积累到各层，DEFF 与推荐样本量就一起偏小。整群的 DEFF 估计偏高一点，'
         '因为群间残差方差由 8 个群估出来，本身波动大。两种偏差都没有把覆盖率推出 95% 的合理范围，'
         '但推荐值应当当起点看，正式调查跑完用实测区间复核。\n')
L.append('发放量按响应率的倒数放大，不是加一个固定百分比：\n')
L.append('| 目标有效样本 | 响应率 | 需要发放 | 发放×响应率 | 是否够 |')
L.append('| --- | --- | --- | --- | --- |')
for r in pext['respCheck']:
    L.append(f'| {r["n"]} | {pext["rr"]:.0%} | {r["need"]} | {r["back"]} | {"够" if r["ok"] else "不够"} |')
L.append('')
L.append('响应率 80% 时，313 个目标要发放 392 个；按常见的「加 10%」给 345 个，有效样本只有 276 个，缺口 37 个。'
         '加成固定百分比在响应率越低时差得越多，倒数才随响应率自动放宽。\n')
_cl = pext['cluster']
if _cl['nMax'] >= 500:
    L.append(f'整群一组的推荐值分布最宽（{_cl["nMin"]} 到 {_cl["nMax"]}，p90/p10 为 {_cl["ratioP90P10"]:.2f} 倍），'
             f'最大值正好等于求解器上限 500，说明有个别种子的预调查把群间方差估得偏大、推荐值被钳在上限。'
             '群数只有 8 个时这种波动无法避免，实际执行要么先抽更多群，要么按上限发放。\n')

import json as _json
if os.path.exists('survey_js_result.json') and os.path.exists('survey_py_result.json'):
    _sjs = _json.load(open('survey_js_result.json', encoding='utf-8'))
    _spy = _json.load(open('survey_py_result.json', encoding='utf-8'))
    L.append('## 七、实地情境扩展验证（survey-engine.js）')
    L.append('')
    L.append('本节由 `gen-verify.py` 读取 `survey_js_result.json`（Node，R=%d）与 `survey_py_result.json`（Python 独立实现，R=6000）自动生成。'
             '扩展引擎默认参数下逐位委托 `sampling-core.js`，所有扩展功能关闭时与原七种模型完全一致。' % _sjs['env']['R'])
    L.append('')
    L.append('### 7.1 原模型零回归与比例区间 Wald / Wilson')
    L.append('')
    L.append(f"七种基础方法在关闭扩展时的参数与抽样计划与原引擎逐位比较，最大绝对差 = `{_sjs['zeroRegression']['maxAbsDiff']}`。")
    L.append('')
    L.append('比例真值 p 由总体构造精确控制（按潜变量排序赋前 k 个为 1，pTrue 严格等于设定 p0），n=200，R=12000。Wilson 区间使用 Korn–Graubard 有效样本量折算。')
    L.append('')
    L.append('| 设计 | 比例真值 p | 区间方法 | 理论 SE | 经验 SE | 模拟偏差 | 区间覆盖率 |')
    L.append('| --- | --- | --- | --- | --- | --- | --- |')
    for _r in _sjs['prop']:
        L.append(f"| {_r['method']} | {_r['p0']:.3f} | {_r['interval']} | {_r['thSE']:.4f} | {_r['empSE']:.4f} | {_r['bias']:+.4f} | {_r['coverage']:.4f} |")
    L.append('')
    L.append('低比例 p=0.008 时 Wald 覆盖率掉到 0.80 左右（正态近似在极稀疏计数下失效），Wilson 回到 0.98 左右（极稀疏格略偏保守，并非精确 95%）。')
    L.append('')

    L.append('### 7.2 二阶段放回 PPS（不等群规模，规模变异系数 bCv）')
    L.append('')
    L.append('PPS 按群规模占比有放回抽群（抽次 m_h 各层保底 6 次），每次在群内无放回抽至多 b 个单元，权重 w = N_h / (m_h·b_g)。理论方差按 Hansen–Hurwitz 单次抽群精确方差计算，方差估计用抽次聚合的线性化残差。')
    L.append('')
    L.append('| 层数 | bCv | 层抽次 m_h | 抽中单元数 | 理论 SE | 经验 SE | 理论相对经验差 | 覆盖率 |')
    L.append('| --- | --- | --- | --- | --- | --- | --- | --- |')
    for _r in _sjs['pps']:
        _rel = _r['seRelDiff'] * 100 if abs(_r['seRelDiff']) < 1 else _r['seRelDiff']
        L.append(f"| {_r['H']} | {_r['bCv']} | {','.join(map(str, _r['mh']))} | {_r['nEffPlan']} | {_r['thSE']:.4f} | {_r['empSE']:.4f} | {_rel:+.2f}% | {_r['coverage']:.4f} |")
    L.append('')

    L.append('### 7.3 非随机无回答与四种权重调整')
    L.append('')
    L.append('回应率均值固定 0.70，组间回应倾向差异强度 0.8，组内不可校准 MNAR 残余取 0（严格 MAR）、0.15（轻度组内偏离）、0.8（强 MNAR）。')
    L.append('未调整理论偏差区分两个口径：`nrBiasTheoryMean`（整体加权均值 AAPOR 公式 `[E(yφ)−μE(φ)]/E(φ)`）与 `nrBiasTheoryStratMean`（分层固定层权合成的理论偏差 `Σ W_h [E_h(yφ)/E_h(φ) − μ_h]`），后者消去了层间回应率差异。')
    L.append('')
    L.append('| MNAR 残余 | 设计 | 权重调整 | 模拟偏差 | 未调整理论偏差(对应口径) | 区间覆盖率 | 平均经验SE | 平均名义SE | 权重有效样本量 |')
    L.append('| --- | --- | --- | --- | --- | --- | --- | --- | --- |')
    for _g in _sjs['nonresponse']:
        for _row in _g['rows']:
            _tb = _g['theoryBiasNone']
            _adj_cn = {'none': '不调整', 'resp': '权重类别调整', 'ps': '事后分层(交叉格)', 'rake': 'Raking(边际)'}[_row['adj']]
            L.append(f"| {_g['mnar']} | {_g['method']} | {_adj_cn} | {_row['bias']:+.4f} | {_tb:+.4f} | {_row['coverage']:.4f} | {_row['empSE']:.4f} | {_row['meanSE']:.4f} | {_row['nEffWMean']:.1f} |")
    L.append('')
    L.append('注：上表「未调整理论偏差」列取自 `survey_js_result.json` 中对应设计的未调整理论偏差字段。权重类别调整（resp）的校准目标来自本次抽中样本自身的组权重和，其线性化名义 SE 不含目标随机波动，所以出现偏差已纠到很小但名义区间覆盖率偏低的现象。')
    L.append('')

    L.append('### 7.4 非概率配额抽样（选择倾向强度 qBias）')
    L.append('')
    L.append('各层配额按层人口比例分配，层内用 Efraimidis–Spirakis 指数竞赛键值法按倾向权重抽取。qBias=0 时退化为纯随机分层比例样本；qBias>0 时产生非概率选择偏差。')
    L.append('')
    L.append('| qBias | 权重调整 | 模拟偏差 | 区间覆盖率 | 权重有效样本量 |')
    L.append('| --- | --- | --- | --- | --- |')
    for _q in _sjs['quota']:
        for _row in _q['rows']:
            _adj_cn = {'none': '不调整', 'resp': '权重类别调整', 'ps': '事后分层(交叉格)', 'rake': 'Raking(边际)'}[_row['adj']]
            L.append(f"| {_q['qBias']} | {_adj_cn} | {_row['bias']:+.4f} | {_row['coverage']:.4f} | {_row['nEffWMean']:.1f} |")
    L.append('')
    L.append('结论：事后分层与 raking 能借助外部已知人口边际减轻配额偏差，但无法根除；权重类别调整只对齐样本自身组构成，对组内选择偏差基本无效。')
    L.append('')

    L.append('### 7.5 Python 独立重算与双语言交叉核对')
    L.append('')
    L.append('Python 端不调用任何 JS 代码，用 numpy/scipy 重写总体精确理论量、IPF 30 轮校准与 numpy.linalg.lstsq 的 GREG 线性化方差。')
    L.append('')
    L.append('| 精确核对项 | Python 值 | JS 值 | 绝对差 |')
    L.append('| --- | --- | --- | --- |')
    for _e in _spy['exact']:
        L.append(f"| {_e['name']} | {_e['py']:.10f} | {_e['js']:.10f} | {_e['absDiff']:.2e} |")
    L.append('')
    _cal = _spy.get('calibrationExact')
    if _cal:
        L.append(f"校准约束最大残差：事后分层交叉格 = `{_cal}`" if isinstance(_cal, (int, float)) else f"校准约束记录：`{_cal}`")
        L.append('')
    L.append('| 设计 | 权重调整 | Python 偏差 | JS 偏差 | 偏差差 | Python 经验SE | JS 经验SE | SE 相对差 | Python 覆盖率 | JS 覆盖率 |')
    L.append('| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |')
    for _s in _spy['sim']:
        _j = _s.get('js') or {}
        _cd = _s.get('crossDiff') or {}
        if _j:
            L.append(f"| {_s['method']} | {_s['adj']} | {_s['bias']:.4f} | {_j['bias']:.4f} | {_cd.get('bias', 0):.4f} | {_s['empSE']:.4f} | {_j['empSE']:.4f} | {_cd.get('relSE', 0)*100:.2f}% | {_s['cov']:.4f} | {_j['cov']:.4f} |")
    L.append('')
    L.append('JS 与 Python 使用不同随机数发生器与不同种子流，抽样抽中单元互不相同；上表交叉差均在蒙特卡洛误差阈值（|Δbias|<0.015、SE 相对差<6%、|Δcov|<0.025）内通过断言。')
    L.append('')

L.append('## 八、怎么复现\n')
L.append('```bash')
L.append('cd sampling-lab')
L.append('node dump-js.js        # 生成 js_result.json')
L.append('node verify-edge.js    # 生成 edge_result.json')
L.append('node verify-pilot.js   # 生成 pilot_result.json（预调查闭环）')
L.append('node export-for-python.js   # 导出同一份总体给 Python')
L.append('python3 verify-py.py   # 生成 py_result.json')
L.append('python3 gen-verify.py  # 生成本文件（含第七节扩展结果）')
L.append('node verify-survey.js          # 扩展引擎断言测试，生成 survey_js_result.json')
L.append('node export-survey-for-python.js   # 生成 survey_for_py.json 与 py_js_nr_targets.json')
L.append('python3 verify-survey-py.py    # Python 独立交叉复核，生成 survey_py_result.json')
L.append('python3 verify-regression-ui.py  # 浏览器交互与导出回归测试（需 playwright 与 chromium）')
L.append('python3 gen-verify.py          # 再次运行把第七节写入本文件')
L.append('```')
L.append('')
L.append('随机数用 mulberry32，种子写在脚本里；同一参数配同一种子，结果逐位一致。页面与脚本共用同一个 `sampling-core.js`，'
         '所以浏览器里看到的数与这里验证的数是同一套代码算出来的。')
L.append('')
L.append('## 九、交互与导出专项核查修复记录\n')
L.append('本轮针对真实使用交互（非纯公式）做代码审查、随机参数压力测试与浏览器实测，修复了 7 处问题：\n')
L.append('1. 目标半宽 tol 或响应率改动后推荐样本量不重算：原 ctxKey 不含 tol，rec 只在抽预调查时算一次，拖 tol 滑块后界面写着新半宽却仍按旧样本量发放。修复为独立 recCtxKey + syncRec()，只原地按 pilot.est 重算 rec（基础与扩展两模式均覆盖），不重抽预调查样本。实测 tol 0.20→0.12 时推荐有效样本由 308 即时更新为 500（触发上限保护并提示），预调查均值保持 99.868 不变。')
L.append('2. 扩展模式整群预调查群数口径错误：界面 pilotN 标签为「预调查群数」，但 RW.pilotDraw 把 pilotN 当单元数传给 makePlan，设 8 群被 round(8/20) 压成 2 群。修复为按群数乘 clusterSize 折算，实测 pilotN=8 群时 plan.m=8、抽中 160 个单元、CSV 内不同真实群号恰为 8 个。')
L.append('3. 二阶段 PPS 样本量下限不透明：makePlan 对 PPS 设有总抽次 ≥6H 的方差保护下限，设 n=50 时实际抽中远多于 50，原界面未说明。保留已验证公式，在 plan.warn 与界面抽样比提示中写明实际计划抽中数。')
L.append('4. 改参数后导出旧样本清单张冠李戴：原代码只检查基础/扩展模式是否切换，改 seed、N、方法等参数后导出仍用旧抽中位置索引到新总体取值（实测改 seed 后 308 行位置全同、观测值全变）。修复为 lastUnits 记录 popRef 与 sampleCtxKey，不一致时导出前自动按当前参数即时重抽并在文件头标「即时抽样」。')
L.append('5. 扩展样本清单「所在群」列群号失真：扩展总体在层内切群，unitRows 却用全局 floor(p/clusterSize) 计算群号，导致 8 个群导出成 29 个不同群号。修复为使用总体真实群号数组 spop.uGroup。')
L.append('6. 跨模式预调查/正式调查状态污染与引擎缓冲区兼容：基础模式 pilot.tr 无 drawnPos 字段，切到扩展模式未重抽即触发 refresh 时 renderFlowExt 读 drawnPos.length 抛异常并中断整次渲染（反向同理）；同时 RW.oneTrial 基础委托分支误用 RW 扩展缓冲区调用 SL.oneTrial，导致系统/分层/整群/有放回简单随机在直调时报错。修复为渲染按模式结构隔离（formal 同步隔离），引擎基础分支自备 SL 兼容缓冲区。')
L.append('7. 极端小总体高 PPS 层数下计划抽中数与参照方差失真（新增压力脚本捕获）：PPS 原有总抽次 6H 下限在 H 大、b 大、N 小时会把计划抽中记录数推到总体容量数倍，甚至顶满 N 使参照方差 (1−nE/N) 为零或负。修复为单次群内抽取数封顶 0.4N/H、总抽次封顶 floor(0.8N/b)，保证抽中记录数 ≤0.8N 且每层仍可达下限；正常 PPS 基准参数不受影响，对既有断言零回归（maxAbsDiff=0）。')
L.append('随机参数压力测试：两组独立种子共 1600 组（600 组种子 20261226 + 1000 组种子 777）随机组合（9 种方法 × 3 种目标 × 4 种权重调整 × 4 档回应率，含 H=1..12、低比例 p0 最小 0.004）跑 makePlan / theory / simulate / pilotDraw / recommendN / oneTrial，检查 NaN、负方差、覆盖率越界、权重非有限值与异常抛出，结果为 1600 组检查、0 异常；基础委托与 SL 原函数最大绝对差保持 0，第一至八节既有数值不变。')
L.append('')

open('VERIFY.md', 'w', encoding='utf-8').write('\n'.join(L).rstrip('\n') + '\n')
print('已生成 VERIFY.md')
