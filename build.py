"""把模板、核心引擎、界面脚本合成单文件 HTML"""
import os

base = os.path.dirname(os.path.abspath(__file__))

UI_PARTS = [
    'ui/part1_base_charts.js',
    'ui/part2_draw_se_panels.js',
    'ui/part3_flow_ledger.js',
    'ui/part4_state_refresh.js',
    'ui/part5_events_presets.js',
]


def read(name):
    with open(os.path.join(base, name), encoding='utf-8') as f:
        return f.read()


tpl = read('template.html')
core = read('sampling-core.js') + '\n;\n' + read('survey-engine.js')
ui = ''.join(read(p) for p in UI_PARTS)

for blob_name, blob in (('core', core), ('ui', ui)):
    if '</script' in blob.lower():
        raise SystemExit(f'{blob_name} 里出现 </script，会截断页面')

html = tpl.replace('<!--INLINE_CORE-->', core).replace('<!--INLINE_UI-->', ui)

out = os.path.join(base, 'index.html')
with open(out, 'w', encoding='utf-8') as f:
    f.write(html)

print(f'已生成 index.html  {len(html) / 1024:.1f} KB（含 SL 与 RW 双引擎）')
