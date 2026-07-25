-- Version aligned with the migration recorded by the remote Supabase project.
-- Platform-managed test data for the constrained AI product-design workflow.
-- All rows are explicitly labelled as test data and must not be interpreted as
-- merchant capability claims, production quotations, or standards certification.

insert into public.stores (
  owner_id,
  name,
  slug,
  store_type,
  description,
  status,
  application,
  submitted_at,
  reviewed_at
)
values (
  null,
  '平台 AI 设计测试店',
  'platform-ai-design-test-store',
  'merchant',
  '仅用于验证产品模板、制造约束、AI 设计、购物车与订单闭环的测试店铺；不接受真实生产委托。',
  'active',
  '{
    "is_test_data": true,
    "managed_by": "platform",
    "purpose": "AI 产品设计与交易闭环测试",
    "production_notice": "测试能力不代表真实工厂产能；实际生产前必须完成商家确认、打样、报价和质检。",
    "reference_standards": [
      "ISO 8559-2:2025",
      "ISO 6330:2021",
      "ISO 811:2018",
      "ISO 13688:2013",
      "ISO 9202:2026"
    ]
  }'::jsonb,
  now(),
  now()
)
on conflict (slug) do update
set
  owner_id = null,
  name = excluded.name,
  store_type = excluded.store_type,
  description = excluded.description,
  status = excluded.status,
  application = excluded.application,
  submitted_at = coalesce(public.stores.submitted_at, excluded.submitted_at),
  reviewed_at = coalesce(public.stores.reviewed_at, excluded.reviewed_at),
  updated_at = now();

with test_store as (
  select id
  from public.stores
  where slug = 'platform-ai-design-test-store'
)
insert into public.products (
  store_id,
  sku,
  name,
  category,
  resource_type,
  description,
  cover_url,
  gallery,
  base_price,
  currency,
  customizable,
  customization_schema,
  status,
  metadata,
  submitted_at,
  reviewed_at,
  review_reason
)
select
  test_store.id,
  seed.sku,
  seed.name,
  seed.category,
  'product',
  seed.description,
  seed.cover_url,
  jsonb_build_array(seed.cover_url),
  seed.base_price,
  'CNY',
  true,
  seed.customization_schema,
  'active',
  seed.metadata,
  now(),
  now(),
  '平台测试数据：仅用于验证 AI 设计与交易流程'
from test_store
cross join (
  values
    (
      'TEST-AI-TEE-001',
      '标准短袖 T 恤（测试）',
      'T恤',
      '180g 精梳棉基础短袖测试商品，支持颜色、定位图案、LOGO 与局部视觉设计；测试价格不构成生产报价。',
      '/product-assets/fashion-collection/tee-arc-white.png',
      399.00::numeric,
      '{
        "test_only": true,
        "fields": ["颜色", "图案", "LOGO", "局部视觉", "尺码"],
        "workflow": "AI 设计 → 方案选择 → 效果展示 → 测试下单",
        "production_notice": "正式生产前需确认色卡、面料克重、尺码表、印花文件和样衣。"
      }'::jsonb,
      '{
        "is_test_data": true,
        "label": "测试商品",
        "source": "平台 AI 设计测试店",
        "source_type": "test",
        "material": "180g 精梳棉针织面料",
        "size": "S-XL",
        "price_notice": "测试价，不构成报价",
        "standard_references": ["ISO 8559-2:2025", "ISO 6330:2021"]
      }'::jsonb
    ),
    (
      'TEST-AI-SKI-001',
      '三层防水滑雪服（测试）',
      '滑雪服',
      '三层防水复合面料与轻量保暖棉构成的滑雪服测试商品，保留版型、防水和安全结构，仅开放表面视觉定制。',
      '/product-assets/fashion-collection/ski-polar-glacier.png',
      2499.00::numeric,
      '{
        "test_only": true,
        "fields": ["颜色", "图案", "LOGO", "局部视觉", "装饰细节", "尺码"],
        "workflow": "AI 设计 → 方案选择 → 虚拟展示 → 测试下单",
        "production_notice": "正式生产前需完成面料防水、压胶、活动量、保暖与安全功能区的实物验证。"
      }'::jsonb,
      '{
        "is_test_data": true,
        "label": "测试商品",
        "source": "平台 AI 设计测试店",
        "source_type": "test",
        "material": "三层防水复合面料 / 轻量保暖棉",
        "size": "S-XL",
        "price_notice": "测试价，不构成报价",
        "standard_references": ["ISO 811:2018", "ISO 13688:2013", "ISO 8559-2:2025"]
      }'::jsonb
    ),
    (
      'TEST-AI-PENDANT-001',
      '925 银星芒吊坠（测试）',
      '项链',
      '闭合式 925 银星芒吊坠测试商品，支持局部珐琅、表面纹理和背面刻字；材料成色与皮肤接触安全需实物验证。',
      '/product-assets/fashion-accessories/fashion-accessories-2.jpg',
      699.00::numeric,
      '{
        "test_only": true,
        "fields": ["表面处理", "背面刻字", "局部颜色", "局部纹理"],
        "workflow": "AI 设计 → 方案选择 → 商品效果 → 测试下单",
        "production_notice": "正式生产前需确认银料成色、吊环承力、边缘安全、珐琅材料与刻字深度。"
      }'::jsonb,
      '{
        "is_test_data": true,
        "label": "测试商品",
        "source": "平台 AI 设计测试店",
        "source_type": "test",
        "material": "925 银",
        "size": "吊坠约 18-22 mm（测试范围）",
        "price_notice": "测试价，不构成报价",
        "standard_references": ["ISO 9202:2026"]
      }'::jsonb
    )
) as seed (
  sku,
  name,
  category,
  description,
  cover_url,
  base_price,
  customization_schema,
  metadata
)
on conflict (sku) do update
set
  store_id = excluded.store_id,
  name = excluded.name,
  category = excluded.category,
  resource_type = excluded.resource_type,
  description = excluded.description,
  cover_url = excluded.cover_url,
  gallery = excluded.gallery,
  base_price = excluded.base_price,
  currency = excluded.currency,
  customizable = excluded.customizable,
  customization_schema = excluded.customization_schema,
  status = excluded.status,
  metadata = excluded.metadata,
  submitted_at = coalesce(public.products.submitted_at, excluded.submitted_at),
  reviewed_at = coalesce(public.products.reviewed_at, excluded.reviewed_at),
  review_reason = excluded.review_reason,
  updated_at = now();

with variant_seed as (
  select *
  from (
    values
      ('TEST-AI-TEE-001', '标准款 / S', 'TEST-AI-TEE-001-S', '{"size":"S","base_color":"矿物白"}'::jsonb, 399.00::numeric, 50),
      ('TEST-AI-TEE-001', '标准款 / M', 'TEST-AI-TEE-001-M', '{"size":"M","base_color":"矿物白"}'::jsonb, 399.00::numeric, 50),
      ('TEST-AI-TEE-001', '标准款 / L', 'TEST-AI-TEE-001-L', '{"size":"L","base_color":"矿物白"}'::jsonb, 399.00::numeric, 50),
      ('TEST-AI-SKI-001', '标准款 / S', 'TEST-AI-SKI-001-S', '{"size":"S","base_color":"珍珠白"}'::jsonb, 2499.00::numeric, 20),
      ('TEST-AI-SKI-001', '标准款 / M', 'TEST-AI-SKI-001-M', '{"size":"M","base_color":"珍珠白"}'::jsonb, 2499.00::numeric, 20),
      ('TEST-AI-SKI-001', '标准款 / L', 'TEST-AI-SKI-001-L', '{"size":"L","base_color":"珍珠白"}'::jsonb, 2499.00::numeric, 20),
      ('TEST-AI-PENDANT-001', '标准吊坠', 'TEST-AI-PENDANT-001-STD', '{"material":"925 银","finish":"镜面"}'::jsonb, 699.00::numeric, 30)
  ) as values_table (product_sku, name, sku, attributes, price, stock)
)
insert into public.product_variants (
  product_id,
  name,
  sku,
  attributes,
  price,
  stock
)
select
  product.id,
  variant_seed.name,
  variant_seed.sku,
  variant_seed.attributes,
  variant_seed.price,
  variant_seed.stock
from variant_seed
join public.products as product on product.sku = variant_seed.product_sku
on conflict (sku) do update
set
  product_id = excluded.product_id,
  name = excluded.name,
  attributes = excluded.attributes,
  price = excluded.price,
  stock = excluded.stock;

insert into public.manufacturing_profiles (
  shop_id,
  equipment,
  materials,
  process,
  limitations,
  status
)
select
  store.id,
  '[
    "DTG 数码直喷设备",
    "工业刺绣机",
    "服装热压与压胶设备",
    "小型激光刻字机",
    "首饰抛光设备"
  ]'::jsonb,
  '[
    "180g 精梳棉针织面料",
    "再生纤维针织面料",
    "三层防水复合面料",
    "轻量保暖棉",
    "925银",
    "首饰级珐琅材料"
  ]'::jsonb,
  '[
    "数码直喷",
    "丝网印花",
    "刺绣",
    "热转印",
    "服装压胶",
    "激光刻字",
    "镜面抛光",
    "表面拉丝",
    "局部珐琅"
  ]'::jsonb,
  '[
    "仅用于测试数据，不代表真实工厂产能",
    "不改变服装核心版型、承力与防水结构",
    "不加工未经确认的皮肤接触材料",
    "实际生产前必须完成商家确认、打样、报价和质检复核"
  ]'::jsonb,
  'active'
from public.stores as store
where store.slug = 'platform-ai-design-test-store'
on conflict (shop_id) do update
set
  equipment = excluded.equipment,
  materials = excluded.materials,
  process = excluded.process,
  limitations = excluded.limitations,
  status = excluded.status,
  updated_at = now();

with template_seed as (
  select *
  from (
    values
      (
        'TEST-AI-TEE-001',
        'test-store-standard-tee-v1',
        '标准短袖 T 恤模板（测试）',
        'T恤',
        '标准套头短袖针织 T 恤基础版型',
        '[
          {"key":"silhouette","label":"基础版型","value":"套头短袖基础版型"},
          {"key":"neckline","label":"领口结构","value":"现有领口与缝制方式"},
          {"key":"seam_structure","label":"结构缝","value":"肩缝、袖窿与侧缝位置"},
          {"key":"fabric","label":"基础面料","value":"180g 精梳棉针织面料"},
          {"key":"size_system","label":"尺码体系","value":"S / M / L / XL"}
        ]'::jsonb,
        '[
          {"key":"color","label":"颜色","options":["单色","双色拼接","低饱和配色"]},
          {"key":"pattern","label":"图案","options":["胸前定位图案","后背定位图案","小面积连续纹样"]},
          {"key":"logo","label":"LOGO","options":["左胸","后领下方","袖口"]},
          {"key":"local_visual","label":"局部视觉","options":["前身","后身","袖片"]}
        ]'::jsonb,
        '{
          "allowed_processes":["数码直喷","丝网印花","刺绣","热转印"],
          "required_materials":["180g 精梳棉针织面料"],
          "forbidden_changes":["改变领口与肩线结构","改变袖窿与侧缝结构","改变现有尺码体系","图案跨越主要结构缝"],
          "quality_checks":["核对图案与裁片定位","洗涤后外观需通过实物测试","尺码标识应基于人体尺寸","装饰不得影响穿着舒适性"],
          "reference_standards":["ISO 8559-2:2025","ISO 6330:2021"],
          "evidence_note":"标准仅作为尺码标识和洗涤测试方法参考；当前为测试模板，不代表样衣已通过检测。"
        }'::jsonb
      ),
      (
        'TEST-AI-SKI-001',
        'test-store-ski-jacket-v1',
        '三层防水滑雪服模板（测试）',
        '滑雪服',
        '三层防水保暖滑雪服基础版型',
        '[
          {"key":"silhouette","label":"基础版型","value":"现有运动滑雪服版型"},
          {"key":"waterproof_structure","label":"防水结构","value":"三层面料、接缝压胶与现有开合结构"},
          {"key":"insulation","label":"保暖结构","value":"轻量保暖棉配置"},
          {"key":"functional_zones","label":"功能区","value":"透气、安全与活动量功能区"},
          {"key":"size_system","label":"尺码体系","value":"S / M / L / XL"}
        ]'::jsonb,
        '[
          {"key":"color","label":"颜色","options":["黑白灰","冰川蓝","高可视撞色"]},
          {"key":"pattern","label":"图案","options":["几何切面","低对比暗纹","动态线条"]},
          {"key":"logo","label":"LOGO","options":["胸前","上臂","后领"]},
          {"key":"local_visual","label":"局部视觉","options":["前胸裁片","后背裁片","袖片"]},
          {"key":"decoration","label":"装饰细节","options":["反光热贴","织唛","局部刺绣"]}
        ]'::jsonb,
        '{
          "allowed_processes":["热转印","刺绣","服装压胶"],
          "required_materials":["三层防水复合面料","轻量保暖棉"],
          "forbidden_changes":["改变整体版型","破坏接缝压胶与防水结构","遮挡透气与安全功能区","改变现有尺码体系"],
          "quality_checks":["防水面料需按 ISO 811 方法完成实物测试","人体工学与尺码标识需实物复核","图案应避开压胶线","装饰不得遮挡功能结构"],
          "reference_standards":["ISO 811:2018","ISO 13688:2013","ISO 8559-2:2025"],
          "evidence_note":"标准仅作为防水试验、一般人体工学和尺码标识参考；ISO 13688 需与具体用途标准结合，当前不构成认证。"
        }'::jsonb
      ),
      (
        'TEST-AI-PENDANT-001',
        'test-store-sterling-pendant-v1',
        '925 银星芒吊坠模板（测试）',
        '项链',
        '闭合式 925 银星芒吊坠基础结构',
        '[
          {"key":"base_structure","label":"基础结构","value":"闭合式星芒吊坠主体"},
          {"key":"load_path","label":"承力结构","value":"现有吊环与主体连接位置"},
          {"key":"base_material","label":"基础材料","value":"925 银"},
          {"key":"edge_safety","label":"边缘安全","value":"现有圆滑边缘与最小厚度"}
        ]'::jsonb,
        '[
          {"key":"surface_finish","label":"表面处理","options":["镜面抛光","表面拉丝","局部哑光"]},
          {"key":"engraving","label":"背面刻字","options":["姓名缩写","日期","短句"]},
          {"key":"local_color","label":"局部颜色","options":["蓝色珐琅","黑色珐琅","无珐琅"]},
          {"key":"local_texture","label":"局部纹理","options":["星轨纹","细砂纹","几何刻线"]}
        ]'::jsonb,
        '{
          "allowed_processes":["激光刻字","镜面抛光","表面拉丝","局部珐琅"],
          "required_materials":["925银"],
          "forbidden_changes":["削弱吊环或主体承力截面","改变现有主体与吊环连接结构","使用未经确认的皮肤接触材料","在关键连接面增加厚涂层"],
          "quality_checks":["材料成色需有供应商证明并实测确认","边缘应圆滑无锐角","吊环承力需完成实物测试","刻字深度不得削弱主体"],
          "reference_standards":["ISO 9202:2026"],
          "evidence_note":"标准仅用于贵金属合金成色范围参考；当前图片、材料和工艺均为测试数据，不代表成品已检验。"
        }'::jsonb
      )
  ) as values_table (
    product_sku,
    template_key,
    title,
    category,
    base_model,
    fixed_attributes,
    editable_attributes,
    manufacturing_rules
  )
)
insert into public.product_templates (
  store_id,
  product_id,
  template_key,
  title,
  category,
  base_model,
  fixed_attributes,
  editable_attributes,
  manufacturing_rules,
  version,
  status
)
select
  product.store_id,
  product.id,
  template_seed.template_key,
  template_seed.title,
  template_seed.category,
  template_seed.base_model,
  template_seed.fixed_attributes,
  template_seed.editable_attributes,
  template_seed.manufacturing_rules,
  1,
  'active'
from template_seed
join public.products as product on product.sku = template_seed.product_sku
join public.stores as store
  on store.id = product.store_id
  and store.slug = 'platform-ai-design-test-store'
on conflict (template_key) do update
set
  store_id = excluded.store_id,
  product_id = excluded.product_id,
  title = excluded.title,
  category = excluded.category,
  base_model = excluded.base_model,
  fixed_attributes = excluded.fixed_attributes,
  editable_attributes = excluded.editable_attributes,
  manufacturing_rules = excluded.manufacturing_rules,
  version = excluded.version,
  status = excluded.status,
  updated_at = now();

do $$
declare
  v_store_id uuid;
begin
  select id into v_store_id
  from public.stores
  where slug = 'platform-ai-design-test-store';

  if v_store_id is null then
    raise exception 'Test store seed failed';
  end if;

  if (
    select count(*)
    from public.products
    where store_id = v_store_id
      and sku in ('TEST-AI-TEE-001', 'TEST-AI-SKI-001', 'TEST-AI-PENDANT-001')
      and status = 'active'
      and metadata ->> 'is_test_data' = 'true'
  ) <> 3 then
    raise exception 'Expected 3 active test products';
  end if;

  if (
    select count(*)
    from public.product_variants as variant
    join public.products as product on product.id = variant.product_id
    where product.store_id = v_store_id
      and variant.sku like 'TEST-AI-%'
  ) <> 7 then
    raise exception 'Expected 7 test product variants';
  end if;

  if not exists (
    select 1
    from public.manufacturing_profiles
    where shop_id = v_store_id
      and status = 'active'
      and limitations ? '仅用于测试数据，不代表真实工厂产能'
  ) then
    raise exception 'Expected an active, explicitly labelled test manufacturing profile';
  end if;

  if (
    select count(*)
    from public.product_templates as template
    join public.products as product on product.id = template.product_id
    where template.store_id = v_store_id
      and product.store_id = v_store_id
      and template.template_key in (
        'test-store-standard-tee-v1',
        'test-store-ski-jacket-v1',
        'test-store-sterling-pendant-v1'
      )
      and template.status = 'active'
      and jsonb_array_length(template.manufacturing_rules -> 'reference_standards') > 0
  ) <> 3 then
    raise exception 'Expected 3 active constrained product templates';
  end if;
end
$$;
