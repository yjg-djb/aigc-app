BEGIN READ ONLY;
SET LOCAL statement_timeout='8s';
SET LOCAL lock_timeout='2s';
SELECT jsonb_build_object('ido',upper(left(g.user_id::text,8)),'taskRef',left(md5(g.id::text),12),
 'product',g.snapshot->'template'->>'title','sessionVersion',g.session_version,'turnExpectedVersion',turn.expected_version,
 'attributes',g.snapshot->'attributes','guidedAttributes',turn.input->'attributes','guideManufacturing',turn.input->'manufacturing',
 'taggedLettering',EXISTS(SELECT 1 FROM jsonb_array_elements_text(coalesce(g.snapshot->'design'->'brief'->'personalization','[]'::jsonb)) x WHERE x ~ '^\s*刻字\s*[:：]'),
 'admittedComposition',g.snapshot->'command'->'input'->'creative_agent'->'image'->'composition' IS NOT NULL,
 'live',jsonb_build_object('productStatus',p.status,'customizable',p.customizable,'storeStatus',s.status,
 'templateStatus',t.status,'fixedAttributes',t.fixed_attributes,'editableAttributes',t.editable_attributes,'templateRules',t.manufacturing_rules,
 'profileStatus',m.status,'profileMaterials',m.materials,'profileProcesses',m.process,'profileLimitations',m.limitations,
 'categoryRequirements',c.manufacturing_requirements))
FROM public.ai_designer_generations g
JOIN public.profiles a ON a.id=g.user_id AND a.account_domain='consumer'
LEFT JOIN LATERAL (SELECT r.input,r.expected_version FROM public.ai_designer_turns r WHERE r.session_id=g.session_id AND r.user_id=g.user_id
 AND r.expected_version=g.session_version-1 AND r.state='completed' ORDER BY r.created_at DESC,r.id DESC LIMIT 1) turn ON true
LEFT JOIN public.products p ON p.id=(g.snapshot->'template'->>'productId')::uuid
LEFT JOIN public.stores s ON s.id=p.store_id
LEFT JOIN public.product_templates t ON t.product_id=p.id AND t.store_id=p.store_id AND t.status='active'
LEFT JOIN public.manufacturing_profiles m ON m.store_id=p.store_id AND m.status='active'
LEFT JOIN public.product_categories c ON c.id=p.category_id AND c.status='active'
WHERE upper(left(g.user_id::text,8)) IN ('1862094C','2E95F483') AND left(md5(g.id::text),12) IN ('88d4099b15c3','fd5abf3a8e93');
ROLLBACK;
