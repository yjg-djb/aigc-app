"""Prepare the user-authorized, additive staging catalog. Never connects to a server."""
from pathlib import Path
import hashlib, html, json, uuid, struct, zipfile

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
ASSETS = ROOT / 'public/experience-catalog-v1'
VERSION = 'experience-20260916-v1'
BASE = 'https://staging.fcztcx.com/mobile-candidate/static/experience-catalog-v1/'
NAMESPACE = uuid.UUID('9345e8a4-8cd3-4e5e-a081-96adfd011f74')
def uid(key): return str(uuid.uuid5(NAMESPACE, VERSION + ':' + key))
def q(value):
    if value is None: return 'NULL'
    if isinstance(value, bool): return 'true' if value else 'false'
    if isinstance(value, (int, float)): return str(value)
    if isinstance(value, (dict, list)): return q(json.dumps(value, ensure_ascii=False)) + '::jsonb'
    return "'" + value.replace("'", "''") + "'"
def insert(table, row): return 'INSERT INTO '+table+'('+','.join(row)+') VALUES('+','.join(q(v) for v in row.values())+');'

source = json.loads((HERE/'products-source.json').read_text('utf-8'))
assert len(source['products']) == 30
shops = [dict(key='daily',name='日常衣橱 · 体验店',description='从纯色 T 恤到日常长裤，探索你的穿搭灵感。AI 生成的测试商品，不作真实材质或履约承诺。',cover='tshirt-01'),dict(key='snow',name='雪线户外 · 体验店',description='用五种配色探索滑雪服设计。AI 生成的测试商品，未进行防水、保暖或安全性能认证。',cover='ski-01'),dict(key='jewelry',name='微光首饰 · 体验店',description='戒指、项链与手环，探索简洁线条与金属光泽。AI 生成的测试商品，图片不代表真实贵金属或宝石鉴定。',cover='ring-01')]
for s in shops: s.update(id=uid('store:'+s['key']),slug=VERSION+'-'+s['key'],logo_url=BASE+s['cover']+'.png')
categories = []
reuse={'pants':('cf4e7545-3114-5149-8c7a-04be1ba83816','长裤'),'ski':('697e3135-78e8-59b7-9e13-9f3a4269952a','滑雪服')}
for p in source['products']:
    if not any(c['key']==p['group'] for c in categories):
        old=reuse.get(p['group'])
        categories.append(dict(key=p['group'],id=old[0] if old else uid('category:'+p['group']),name=old[1] if old else p['category'],existing=bool(old)))
products=[]; variants=[]; files=[]
description={'tshirt':'简洁圆领与自然廓形，正面留白适合探索图案设计。','pants':'完整裤型与清晰细节，适合体验规格选择和穿搭设计。','ski':'连帽轮廓与拼接细节，适合探索户外配色。','ring':'以简洁线条呈现指间细节，体验不同色泽与圈号。','necklace':'细链与单一吊坠组合，体验不同配色和链长。','bracelet':'用线条、表面质感与开口结构，探索腕间搭配。'}
for p in source['products']:
    key=p['key']; image=ASSETS/(key+'.png'); raw=image.read_bytes()
    assert raw[:8]==b'\x89PNG\r\n\x1a\n'
    width,height=struct.unpack('>II',raw[16:24]); assert width>=1024 and height>=1024
    files.append(dict(name=image.name,bytes=len(raw),sha256=hashlib.sha256(raw).hexdigest(),width=width,height=height))
    shop=next(s for s in shops if s['key']==p['shop']); cat=next(c for c in categories if c['key']==p['group'])
    sizes=['S','M','L','XL'] if p['group'] in ('tshirt','pants','ski') else (['可调开口'] if key=='ring-05' else ['12号','14号','16号']) if p['group']=='ring' else ['40cm','45cm'] if p['group']=='necklace' else ['S','M']
    row=dict(id=uid('product:'+key),store_id=shop['id'],category_id=cat['id'],sku='IDO-EXP-'+key.upper(),name=p['name'],category=cat['name'],description=description[p['group']]+'【体验商品】图片由 AI 生成；价格、规格和库存为流程测试数据，不提供真实发货。',cover_url=BASE+image.name,gallery=[BASE+image.name],base_price=p['price'],currency='CNY',price_version=uid('price:'+key),status='active',shipping_fee=0,customizable=True,customization_schema={'commerce_rules':{'version':1,'mode':'included','fee_minor':0,'scope':'商品支持范围内的基础定制，附加费为 0 元'}},catalog_attributes={'color':p['color']},metadata={'source':VERSION,'testOnly':True,'imageOrigin':'built-in-image-gen','physicalFulfillment':False},delivery_min_days=0,delivery_max_days=0,shipping_method='体验商品，不实际配送',after_sales_summary='仅用于测试流程，无真实商品或发货。')
    # These five source prompts explicitly describe a single ski jacket, not a suit/set.
    if p['group'] == 'ski':
        assert 'ski jacket' in p['subject']
        row['catalog_attributes']['try_on_slot'] = 'outerwear'
    products.append(row)
    for index,size in enumerate(sizes):
        variants.append(dict(id=uid('variant:'+key+':'+size),product_id=row['id'],name=p['color']+' · '+size,sku=row['sku']+'-'+str(index+1),image_url=row['cover_url'],attributes={'color':p['color'],'size':size},price=p['price'],price_version=row['price_version'],stock=50,low_stock_threshold=5))
assert len({p['id'] for p in products})==30
sql=["SET LOCAL lock_timeout='8s'; SET LOCAL statement_timeout='45s';", "SELECT pg_advisory_xact_lock(hashtextextended('"+VERSION+"',0));", "DO $check$ BEGIN IF current_database()<>'ido_mobile_candidate_34bcd68236c945dcaa6c181b1d505867' THEN RAISE EXCEPTION 'CATALOG_WRONG_DATABASE'; END IF; IF (SELECT id FROM app_schema_migrations ORDER BY id DESC LIMIT 1)<>'0123_management_account_domains' THEN RAISE EXCEPTION 'CATALOG_SCHEMA_CHANGED'; END IF; END $check$;"]
for table,rows in [('stores',shops),('product_categories',[c for c in categories if not c['existing']]),('products',products),('product_variants',variants)]:
    ids=','.join(q(r['id'])+'::uuid' for r in rows)
    sql.append(f"DO $check$ BEGIN IF EXISTS(SELECT 1 FROM {table} WHERE id IN ({ids})) THEN RAISE EXCEPTION 'CATALOG_ALREADY_PRESENT_{table}'; END IF; END $check$;")
for c in categories:
    if c['existing']: sql.append('DO $check$ BEGIN IF NOT EXISTS(SELECT 1 FROM product_categories WHERE id='+q(c['id'])+'::uuid AND name='+q(c['name'])+" AND status='active') THEN RAISE EXCEPTION 'CATEGORY_CHANGED'; END IF; END $check$;")
    else: sql.append(insert('product_categories',dict(id=c['id'],name=c['name'],slug=VERSION+'-'+c['key'],status='active',allows_products=True)))
for s in shops:
    sql.append(insert('stores',dict(id=s['id'],owner_id=None,name=s['name'],slug=s['slug'],store_type='merchant',description=s['description'],logo_url=s['logo_url'],status='active',qualification_type='internal_test_catalog',qualification_expires_at='2027-09-16T00:00:00Z',application={'source':VERSION,'testOnly':True,'physicalFulfillment':False})))
sql += [insert('products',p) for p in products]+[insert('product_variants',v) for v in variants]
sql.append("SELECT json_build_object('products',(SELECT count(*) FROM products WHERE metadata->>'source'="+q(VERSION)+"),'variants',(SELECT count(*) FROM product_variants WHERE product_id IN (SELECT id FROM products WHERE metadata->>'source'="+q(VERSION)+")));" )
sqlraw=('\n'.join(sql)+'\n').encode('utf-8'); (HERE/'catalog.sql').write_bytes(sqlraw)
manifest=dict(version=VERSION,baseUrl=BASE,stores=shops,categories=categories,products=products,variants=variants,counts={'stores':3,'products':30,'variants':len(variants),'newCategories':4},files=files,sqlSha256=hashlib.sha256(sqlraw).hexdigest(),scope='Additive internal test catalog only; no user credentials, grants, orders, payment, reviews, publications or schema changes.')
(HERE/'catalog-manifest.json').write_text(json.dumps(manifest,ensure_ascii=False,indent=2)+'\n','utf-8')
cards=''
for s in shops:
    cards+='<section id="'+s['key']+'"><h2>'+html.escape(s['name'])+'</h2><p>'+html.escape(s['description'])+'</p><div class="grid">'
    for p in products:
        if p['store_id']!=s['id']: continue
        vs=[v for v in variants if v['product_id']==p['id']]
        cards+='<article><a href="'+p['cover_url'].split('/')[-1]+'"><img loading="lazy" width="1254" height="1254" src="'+p['cover_url'].split('/')[-1]+'" alt="'+html.escape(p['name'])+'"></a><div class="body"><small>'+html.escape(p['category'])+' · AI 生成</small><h3>'+html.escape(p['name'])+'</h3><p>'+html.escape(' / '.join(v['attributes']['size'] for v in vs))+'</p><strong>¥ '+str(p['base_price'])+'</strong><span>测试价格</span></div></article>'
    cards+='</div></section>'
page='''<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>IDO · 30 款体验商品</title><style>*{box-sizing:border-box}body{margin:0;background:#f7f8fc;color:#14172b;font:15px/1.7 system-ui,"Microsoft YaHei",sans-serif}main{max-width:1180px;margin:auto;padding:38px 24px}header{padding:12px 0 26px;border-bottom:1px solid #dedfec}h1{font-size:32px;letter-spacing:-1px;margin:10px 0}p{color:#667085}nav{display:flex;gap:12px;flex-wrap:wrap}nav a{padding:10px 18px;border:1px solid #dedfec;background:white;border-radius:24px;color:#4b43b4;text-decoration:none}section{padding-top:32px}h2{font-size:23px;margin-bottom:0}.grid{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:16px;margin-top:20px}article{background:white;border:1px solid #e7e8f0;border-radius:16px;overflow:hidden}img{display:block;width:100%;height:auto;aspect-ratio:1;object-fit:contain}.body{padding:15px}h3{font-size:15px;margin:6px 0}small,.body p,.body span{font-size:12px;color:#667085}.body p{margin:4px 0 10px}strong{font-size:19px}.body span{margin-left:8px}a:focus-visible{outline:3px solid #5951c8}footer{padding:32px 0;color:#667085;font-size:13px}@media(max-width:950px){.grid{grid-template-columns:repeat(3,minmax(0,1fr))}}@media(max-width:560px){.grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}main{padding:20px 14px}h1{font-size:26px}.body{padding:12px}}</style><main><header><small>IDO · 体验商品目录</small><h1>从日常穿搭，到细节表达。</h1><p>3 家测试店铺 · 6 类商品 · 每类 5 款。图片由 AI 生成；商品价格与规格仅供流程测试，不实际配送。</p><nav><a href="#daily">日常衣橱 · 10 款</a><a href="#snow">雪线户外 · 5 款</a><a href="#jewelry">微光首饰 · 15 款</a></nav></header>'''+cards+'''<footer>在 APP 市场搜索商品名称，即可进入详情并选择规格。AI 生成、付款和发货须使用各自已经接通的真实服务；本目录不代表这些流程已验收。</footer></main></html>'''
(ASSETS/'index.html').write_text(page,'utf-8')
print(json.dumps(manifest['counts']))
