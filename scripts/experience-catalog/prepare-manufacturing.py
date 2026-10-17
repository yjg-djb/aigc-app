"""Build manufacturing-plan.json from the user-approved draft (2026-10-17) and embed it in initialize-manufacturing.py.

Local only; never connects to a server. Draft: docs/optimizations/2026-10-17/experience-store-manufacturing-draft.md.
"""
import hashlib
import json
from pathlib import Path

HERE = Path(__file__).resolve().parent
catalog = json.loads((HERE/'catalog-manifest.json').read_bytes())
products = {p['sku']: p for p in catalog['products']}
stores = {s['slug'].rsplit('-', 1)[1]: s for s in catalog['stores']}

PROFILES = {
    'daily': dict(
        equipment=['数码直喷机', '热转印机', '电脑刺绣机'],
        materials=['纯棉', '斜纹棉', '牛仔布', '棉涤混纺'],
        process=['数码直喷', '热转印', '电脑刺绣'],
        limitations=['印花区域不超过 30×40 厘米', '刺绣最多 6 色、单处不超过 10×10 厘米', '不改变版型和裁剪'],
        quality_checks=['色牢度', '印花位置复核', '刺绣密度', '外观瑕疵']),
    'snow': dict(
        equipment=['热转印机', '电脑刺绣机', '反光膜贴合机'],
        materials=['防水涂层尼龙', '反光膜'],
        process=['热转印', '反光贴膜', '贴片刺绣'],
        limitations=['不在防水面料上直接刺绣（刺绣只做成贴片）', '印花区域不超过 25×25 厘米', '不改变拉链、帽子和口袋结构'],
        quality_checks=['色牢度', '贴合牢度', '外观瑕疵']),
    'jewelry': dict(
        equipment=['激光雕刻机', '抛光机', '电镀线'],
        materials=['925 银', '黄铜镀金'],
        process=['激光刻字', '激光雕刻图案', '电镀换色', '手工抛光'],
        limitations=['刻字最多 12 个字符（中文最多 6 字）', '最小线宽 0.3 毫米', '不新增镶石', '不改变主体结构'],
        quality_checks=['刻字清晰度', '电镀均匀度', '尺寸复核']),
}

FONT = dict(key='engraving_font', label='刻字字体', options=['衬线', '无衬线', '手写'])
KINDS = {
    'TSHIRT': dict(store='daily', processes=['数码直喷', '热转印', '电脑刺绣'],
        fixed=[('fit', '版型', '原款版型'), ('neckline', '领口', '原款圆领')],
        editable=[dict(key='pattern_position', label='图案位置', options=['左胸', '正面居中', '后背', '袖口'])],
        forbidden=['版型', '领口', '袖长', '面料']),
    'PANTS': dict(store='daily', processes=['热转印', '电脑刺绣'],
        fixed=[('fit', '版型', '原款版型'), ('length', '裤长', '原款长度')],
        editable=[dict(key='pattern_position', label='图案位置', options=['左前腿', '右后口袋上方', '裤脚'])],
        forbidden=['版型', '裤长', '腰头', '口袋结构']),
    'SKI': dict(store='snow', processes=['热转印', '反光贴膜', '贴片刺绣'],
        fixed=[('hood', '帽型', '原款连帽'), ('hardware', '拉链与口袋', '原款位置')],
        editable=[dict(key='pattern_position', label='图案位置', options=['左胸', '后背', '左袖'])],
        forbidden=['版型', '拉链与五金位置', '帽型', '口袋结构', '面料']),
    'RING': dict(store='jewelry', processes=['激光刻字', '电镀换色'],
        fixed=[('structure', '戒圈结构', '原款结构')],
        editable=[dict(key='engraving_position', label='刻字位置', options=['内侧', '外侧']), FONT],
        forbidden=['戒圈结构', '宽度', '镶石']),
    'NECKLACE': dict(store='jewelry', processes=['激光刻字', '电镀换色'],
        fixed=[('pendant', '吊坠形状', '原款形状'), ('chain', '链条款式', '原款')],
        editable=[dict(key='engraving_position', label='刻字位置', options=['吊坠背面']), FONT],
        forbidden=['吊坠形状', '链条款式']),
    'BRACELET': dict(store='jewelry', processes=['激光刻字', '激光雕刻图案', '电镀换色'],
        fixed=[('structure', '手环结构', '原款结构')],
        editable=[dict(key='engraving_position', label='刻字位置', options=['内侧', '外侧']), FONT],
        forbidden=['手环结构', '宽度']),
}
PANTS_MATERIAL = {'IDO-EXP-PANTS-01': '斜纹棉', 'IDO-EXP-PANTS-02': '牛仔布', 'IDO-EXP-PANTS-03': '斜纹棉',
                  'IDO-EXP-PANTS-04': '棉涤混纺', 'IDO-EXP-PANTS-05': '棉涤混纺'}
GOLD = {'金色', '玫瑰金', '金蓝', '哑金'}


def material(sku, product):
    kind = sku.split('-')[2]
    if kind == 'TSHIRT': return '纯棉'
    if kind == 'PANTS': return PANTS_MATERIAL[sku]
    if kind == 'SKI': return '防水涂层尼龙'
    return '黄铜镀金' if product['catalog_attributes']['color'] in GOLD else '925 银'


templates = []
for sku in sorted(products):
    product = products[sku]; kind = KINDS[sku.split('-')[2]]
    profile = PROFILES[kind['store']]
    assert product['store_id'] == stores[kind['store']]['id'] and product['customizable'] is True and product['status'] == 'active'
    required = material(sku, product)
    assert required in profile['materials'] and set(kind['processes']) <= set(profile['process'])
    templates.append(dict(
        product_id=product['id'], store_id=product['store_id'], sku=sku, category=product['category'],
        template_key='merchant-product:' + product['id'], title=product['name'] + '定制模板', base_model=product['name'] + '（原款）',
        fixed_attributes=[dict(key=k, label=l, value=v) for k, l, v in kind['fixed']],
        editable_attributes=[dict(e) for e in kind['editable']],
        manufacturing_rules=dict(allowed_processes=kind['processes'], required_materials=[required],
            forbidden_changes=kind['forbidden'], quality_checks=profile['quality_checks']),
        status='active'))
assert len(templates) == 30

plan = dict(
    format='ido-experience-manufacturing-plan-v1', approvedDraft='docs/optimizations/2026-10-17/experience-store-manufacturing-draft.md',
    catalogSource='experience-20260916-v1',
    profiles=[dict(store_id=stores[k]['id'], store_name=stores[k]['name'], **v, status='active') for k, v in PROFILES.items()],
    templates=templates)
raw = (json.dumps(plan, ensure_ascii=False, indent=2) + '\n').encode()
plan_text = raw.decode()
assert "'''" not in plan_text and '\\' not in plan_text
(HERE/'manufacturing-plan.json').write_bytes(raw)

loader = HERE/'initialize-manufacturing.py'
text = loader.read_bytes().decode()
start, end = text.index('PLAN_SHA256 = "'), text.index('PLAN = json.loads(PLAN_TEXT)')
quote = "'" * 3
text = text[:start] + 'PLAN_SHA256 = "' + hashlib.sha256(raw).hexdigest() + '"\nPLAN_TEXT = r' + quote + plan_text + quote + '\n' + text[end:]
compile(text, loader.name, 'exec')
loader.write_bytes(text.encode())
print('plan', len(raw), hashlib.sha256(raw).hexdigest())
