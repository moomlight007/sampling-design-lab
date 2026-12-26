import json, pathlib, re
from playwright.sync_api import sync_playwright

import os
PROJ = os.path.dirname(os.path.abspath(__file__))
errors = []
with sync_playwright() as p:
    b = p.chromium.launch(executable_path='/usr/local/bin/chromium', args=['--no-sandbox'])
    ctx = b.new_context(accept_downloads=True, viewport={'width': 1440, 'height': 1000})
    page = ctx.new_page()
    page.on('pageerror', lambda e: errors.append('pageerror: ' + getattr(e, 'stack', None) or str(e)))
    page.on('console', lambda m: errors.append('console.error: ' + m.text) if m.type == 'error' else None)
    page.goto('file://' + PROJ + '/index.html')
    page.wait_for_timeout(500)

    def num_in_flow(pat):
        m = re.search(pat, page.inner_text('#flow').replace('\n', ' '))
        return int(m.group(1)) if m else -1

    # 1. 基础模式：预调查后改 tol，rec 立即更新且预调查均值不变（不重抽预调查）
    page.click('#segStage button[data-v="pilot"]')
    page.wait_for_timeout(250)
    page.click('#btnPilot')
    page.wait_for_timeout(300)
    ybar_before = re.search(r'样本均值\s*([\d.]+)', page.inner_text('#flow').replace('\n', ' ')).group(1)
    n1 = num_in_flow(r'有效样本量 (\d+)')
    page.eval_on_selector('#fTol2', "el => { el.value = '0.12'; el.dispatchEvent(new Event('input', {bubbles:true})); }")
    page.wait_for_timeout(350)
    n2 = num_in_flow(r'有效样本量 (\d+)')
    ybar_after = re.search(r'样本均值\s*([\d.]+)', page.inner_text('#flow').replace('\n', ' ')).group(1)
    assert n2 > n1 and ybar_before == ybar_after, f'基础 rec 未随 tol 更新或预调查被重抽: {n1}->{n2}, {ybar_before}->{ybar_after}'
    print(f'1) 基础模式 tol 0.20->0.12: 推荐有效样本 {n1} -> {n2}，预调查均值保持 {ybar_after} OK')

    # 扩展模式同样测
    page.click('#segAdj button[data-v="rake"]')
    page.wait_for_timeout(300)
    page.click('#segStage button[data-v="pilot"]')
    page.wait_for_timeout(200)
    page.click('#btnPilot')
    page.wait_for_timeout(300)
    x1 = num_in_flow(r'需要有效样本 (\d+)')
    page.eval_on_selector('#fTol2', "el => { el.value = '0.18'; el.dispatchEvent(new Event('input', {bubbles:true})); }")
    page.wait_for_timeout(350)
    x2 = num_in_flow(r'需要有效样本 (\d+)')
    assert x2 < x1, f'扩展 rec 未随 tol 更新: {x1}->{x2}'
    print(f'2) 扩展模式 tol 0.12->0.18 放宽: 推荐有效样本 {x1} -> {x2} OK')
    page.click('#segAdj button[data-v="none"]')
    page.wait_for_timeout(250)

    # 3. 样本清单导出数据真实性：改 seed 后不重抽直接导出，逐行用 SL.buildPopulation 独立核对
    page.click('#segStage button[data-v="design"]')
    page.wait_for_timeout(200)
    page.click('#methods button[data-v="strat_prop"]')
    page.fill('#fSeed', '888')
    page.dispatch_event('#fSeed', 'change')
    page.wait_for_timeout(350)
    with page.expect_download() as d1:
        page.click('#btnSample')
    txt = pathlib.Path(d1.value.path()).read_text(encoding='utf-8-sig')
    lines = txt.splitlines()
    seed_line = [l for l in lines if l.startswith('# 总体,')][0]
    m_seed = re.search(r'种子=(\d+)', seed_line).group(1)
    rows = [l.split(',') for l in lines if l and not l.startswith('#')][1:]
    # 在页面内用全局 SL 独立重建当前总体并核对每一行位置、层号、观测值
    check = page.evaluate("""([rows, hdrSeed]) => {
        const popNow = SL.buildPopulation({N:5000, H:3, d:3, sv:0.5, skew:0, sigma:1, mu:100, order:'random', seed: Number(hdrSeed), clusterSize:20});
        let posOk = 0, valOk = 0, layerOk = 0;
        for (const r of rows) {
            const pos = Number(r[1]) - 1, h = Number(r[2]) - 1, val = Number(r[4]);
            if (popNow.layer[pos] === h) layerOk++;
            if (Math.abs(popNow.y[pos] - val) < 5e-6) valOk++;
            if (pos >= 0 && pos < popNow.N) posOk++;
        }
        return {n: rows.length, posOk, valOk, layerOk, isNow: true};
    }""", [rows, m_seed])
    assert check['valOk'] == len(rows) and check['layerOk'] == len(rows), f'导出观测值与当前总体不一致: {check}'
    assert any('阶段,即时抽样' in l for l in lines), '改 seed 后旧正式调查样本未触发即时重抽'
    print(f'3) 改 seed 后导出即时重抽 OK，{check["n"]} 行位置/层号/观测值与独立重建总体 100% 吻合')

    # 4. 扩展模式整群预调查群数 = 8：实际抽中不同群号数恰好 8 个
    page.click('#methods button[data-v="cluster"]')
    page.wait_for_timeout(200)
    page.eval_on_selector('#fLabRr', "el => { el.value = '70'; el.dispatchEvent(new Event('input', {bubbles:true})); }")
    page.wait_for_timeout(300)
    page.click('#segStage button[data-v="pilot"]')
    page.wait_for_timeout(200)
    page.eval_on_selector('#fPilotN', "el => { el.value = '8'; el.dispatchEvent(new Event('input', {bubbles:true})); }")
    page.wait_for_timeout(250)
    page.click('#btnPilot')
    page.wait_for_timeout(300)
    with page.expect_download() as d2:
        page.click('#btnSample')
    txt2 = pathlib.Path(d2.value.path()).read_text(encoding='utf-8-sig')
    rows2 = [l.split(',') for l in txt2.splitlines() if l and not l.startswith('#')][1:]
    uniq_groups = set(r[3] for r in rows2)
    assert len(uniq_groups) == 8, f'整群预调查设 8 群实际抽了 {len(uniq_groups)} 群'
    print(f'4) 扩展整群预调查 pilotN=8 群：实际抽中不同群数 = {len(uniq_groups)}，抽中记录 {len(rows2)} OK')

    # 5. PPS 低样本量下限提示
    page.click('#methods button[data-v="pps"]')
    page.eval_on_selector('#fn', "el => { el.value = '50'; el.dispatchEvent(new Event('input', {bubbles:true})); }")
    page.wait_for_timeout(400)
    hint_n = page.inner_text('#hintN')
    assert '层抽次下限' in hint_n, f'PPS 下限提示未显示: {hint_n}'
    print(f'5) PPS n=50 下限透明提示 OK: {hint_n}')
    print('JS errors:', errors)
    assert not errors, errors
    b.close()
