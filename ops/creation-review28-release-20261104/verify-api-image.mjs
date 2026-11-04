/** Read-only inventory + isolated module checks for the creation-review-28 release API overlay. No schema, upload, payment or network. */
import { createHash } from 'node:crypto';
import { readFileSync, lstatSync, readdirSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { verifyAuthHardening } from './verify-review28-auth-hardening.mjs';
import { verifyCheckoutBootstrap } from './verify-checkout-bootstrap.mjs';
const requireValue = (value, code) => { if (!value) throw Error(code); };
const sha = raw => createHash('sha256').update(raw).digest('hex');
// The live ledger: this release must stay byte-compatible (no schema change).
const BASE_HEAD = '0093_ai_generation_job_state_authority', BASE_COUNT = 93, CHAIN_HEAD = '0138_designer_order_intents';
// The live creation-review-19 API image's own source manifest (its verify-review19-release-image.mjs pin).
const PARENT_SOURCE = '8c3b532ae4a6ac1da212019ce3ea18ec67a333564d4238e5b5c3e361c407300f';
try {
  const root = fileURLToPath(new URL('.', import.meta.url));
  const raw = readFileSync(join(root, 'review28-release-source.json'));
  requireValue(process.argv.length === 3 && sha(raw) === process.argv[2], 'MAINLINE_AI_MANIFEST_CHANGED');
  const source = JSON.parse(raw);
  requireValue(source.format === 'ido-review28-release-overlay-v1' && source.schemaChanges === 0 && source.nativeChanges === 0 && source.paymentProviderChanges === 0
    && source.parentSourceManifestSha256 === PARENT_SOURCE, 'MAINLINE_AI_MANIFEST_SCOPE');
  const found = new Set();
  function walk(name) {
    const info = lstatSync(join(root, name));
    requireValue(!info.isSymbolicLink(), 'MAINLINE_AI_SOURCE_LINK');
    if (info.isDirectory()) for (const child of readdirSync(join(root, name))) walk(name + '/' + child);
    else { requireValue(info.isFile(), 'MAINLINE_AI_SOURCE_TYPE'); found.add(name); }
  }
  walk('server');
  for (const name of Object.keys(source.files)) {
    requireValue(name.startsWith('server/') && !name.includes('..') && !name.includes('\\') && !name.includes(':'), 'MAINLINE_AI_SOURCE_PATH');
    const location = join(root, name), expected = source.files[name], stat = lstatSync(location);
    requireValue(stat.isFile() && !stat.isSymbolicLink(), 'MAINLINE_AI_SOURCE_TYPE');
    const bytes = readFileSync(location);
    requireValue(bytes.length === expected.bytes && sha(bytes) === expected.sha256, 'MAINLINE_AI_SOURCE_CHANGED');
    found.delete(name);
  }
  // The image's whole server tree is exactly the release commit's server tree.
  requireValue(found.size === 0 && Object.keys(source.files).length === source.serverFiles, 'MAINLINE_AI_SOURCE_MEMBERSHIP');
  const load = name => import(pathToFileURL(resolve(root, name)).href);
  // Live capabilities unchanged (same regression gates as the mainline v2 image).
  const commerce = await load('server/context/commerce.ts');
  requireValue(commerce.COMMERCE_CHECKOUT_CAPABILITIES.contract === 'commerce-checkout-v2', 'MAINLINE_AI_CHECKOUT_REGRESSION');
  const material = await load('server/context/creative-material.ts');
  requireValue(material.IMAGE_LIMIT === 8388608 && material.VIDEO_LIMIT === 52428800, 'MAINLINE_AI_MATERIAL_REGRESSION');
  const recommendation = await load('server/context/content-recommendation.ts');
  requireValue(recommendation.RECOMMENDATION_VERSION === 'rules-v1', 'MAINLINE_AI_RECOMMENDATION_REGRESSION');
  const identity = await load('server/engines/management-identity.ts');
  const domain = identity.managementRequestDomain, denied = (...args) => { try { domain(...args); return false; } catch { return true; } };
  requireValue(domain('/api/product-categories?limit=1', undefined, 'GET') === null && domain('/api/products', undefined, 'POST') === 'store'
    && domain('/api/admin/product-categories', undefined, 'POST') === 'platform' && domain('/api/orders', undefined, 'GET') === null
    && denied('/api/products', 'platform', 'POST') && denied('/api/admin/users', 'store', 'GET'), 'MAINLINE_AI_DOMAIN_RULES');
  const { postgresSchemaMigrations } = await load('server/storage/postgres/schema-migrations.ts');
  requireValue(postgresSchemaMigrations.length === BASE_COUNT && postgresSchemaMigrations.at(-1).id === BASE_HEAD, 'MAINLINE_AI_SCHEMA_CHANGED');
  const { designerOrderIntentsMigrations } = await load('server/candidates/designer-order-intents-migrations.ts');
  requireValue(designerOrderIntentsMigrations.at(-1).id === CHAIN_HEAD, 'MAINLINE_AI_CANDIDATE_CHAIN_CHANGED');
  let storeCompletionRefused = false; try { commerce.assertMerchantAction('shipped', 'complete'); } catch (error) { storeCompletionRefused = error.code === 'ORDER_COMPLETION_BY_BUYER'; }
  requireValue(storeCompletionRefused && commerce.ORDER_AUTO_RECEIPT_DAYS === 7, 'MAINLINE_AI_RECEIPT_RULES');
  const entry = await load('server/candidates/agent-app-experience-entry.mjs');
  requireValue(typeof entry.startAgentAppExperience === 'function', 'MAINLINE_AI_CANDIDATE_ENTRY');
  const resourcesSource = readFileSync(join(root, 'server/candidates/agent-app-resources.ts'), 'utf8');
  requireValue(resourcesSource.includes('AGENT_APP_PERSON_PHOTO_IMAGE_VALIDATION ?? "disabled"'), 'MAINLINE_AI_IMAGE_VALIDATION_GATE');
  await load('server/candidates/agent-app-resources.ts');
  // What this release ships: the manufacturing boundary reaches the designer, generation and product detail.
  const constraints = await load('server/context/manufacturing-constraints.ts');
  const tee = constraints.resolveManufacturingConstraints({
    template: { status: 'active', fixed_attributes: [], editable_attributes: [{ label: '印花位置', options: ['左胸'] }], manufacturing_rules: { allowed_processes: ['数码直喷'], required_materials: [] } },
    profile: { status: 'active', materials: [], process: ['数码直喷'], limitations: [] }, category: null });
  requireValue(tee.source === 'product_template' && constraints.manufacturingConstraintLines(tee).length === 2
    && constraints.publicCustomizationView(tee)?.options?.[0]?.label === '印花位置', 'MAINLINE_AI_MANUFACTURING_BOUNDARY');
  const catalogSource = readFileSync(join(root, 'server/storage/postgres/catalog-read-repository.ts'), 'utf8');
  const designerSource = readFileSync(join(root, 'server/storage/postgres/designer-session-repository.ts'), 'utf8');
  const prompt = await load('server/engines/designer-guide-prompt.ts');
  requireValue(catalogSource.includes('customization_source as (') && designerSource.includes('readManufacturingConstraints(tx,row.template.productId)')
    && designerSource.includes('restoreManufacturingConstraints(materialTurn?.input.manufacturing)') && prompt.DESIGNER_GUIDE_INSTRUCTIONS.includes('manufacturing'), 'MAINLINE_AI_MANUFACTURING_WIRING');
  // The SMS alert channel ships disabled: without its provider code the existing channel is selected.
  const alerts = readFileSync(join(root, 'server/engines/alert-delivery-engine.ts'), 'utf8');
  requireValue(alerts.includes('aliyun-sms'), 'MAINLINE_AI_ALERT_CHANNEL');
  await load('server/engines/alert-sms-delivery.ts');
  // What this release ships: store design zones compile into a composition command, never from model output.
  const zones = await load('server/context/design-zones.ts');
  const photo = { url: 'https://staging.fcztcx.com/mobile-candidate/static/experience-catalog-v1/tshirt-01.png', sha256: 'a'.repeat(64) };
  const chest = { kind: 'area', option: '左胸', view: 'front', center_x: 812, center_y: 391, max_width_cm: 10, max_height_cm: 10, px_per_cm: 16.24, processes: ['数码直喷'], photo };
  const parsed = zones.designZones([chest, { ...chest, option: '后背', colour: 'red' }]);
  requireValue(parsed.length === 1 && zones.zoneGeometryIssue({ ...chest, max_width_cm: 80 }) === 'max_width_cm', 'COMPOSITION_ZONE_CONTRACT');
  const decision = zones.chooseComposition({ zones: parsed, allowedProcesses: ['数码直喷'], editableAttributes: [{ label: '图案位置', options: ['左胸'] }],
    attributes: { '定制·图案位置': '左胸' }, brief: { designElements: ['图案：山峰线条'], colors: ['墨蓝'] }, generationPrompt: '左胸印山峰', productType: 'T恤' });
  requireValue(decision.command?.zone?.option === '左胸' && decision.command.photo.sha256 === photo.sha256 && decision.command.artwork?.background === 'white'
    && zones.chooseComposition({ zones: [], allowedProcesses: [], editableAttributes: [], attributes: {}, brief: {}, generationPrompt: '', productType: 'T恤' }).fallback === 'NO_DESIGN_ZONES', 'COMPOSITION_DECISION');
  const catalog = readFileSync(join(root, 'server/context/merchant-catalog.ts'), 'utf8');
  const repository = readFileSync(join(root, 'server/storage/postgres/merchant-catalog-repository.ts'), 'utf8');
  const adapter = readFileSync(join(root, 'server/integrations/creative-agent-artifact-adapter.ts'), 'utf8');
  requireValue(catalog.includes('zoneGeometryIssue(source)') && repository.includes("excluded.manufacturing_rules ? 'design_zones'")
    && designerSource.includes('chooseComposition(') && adapter.includes('ido-composition-v1'), 'COMPOSITION_WIRING');
  await load('server/integrations/creative-agent-artifact-adapter.ts');
  await load('server/storage/postgres/designer-session-repository.ts');
  // What this release ships: platform-hosted store product photos (content-addressed, served only while in use).
  const assets = await load('server/context/product-assets.ts');
  const hash = 'a'.repeat(64), store = '2efaff24-4cd4-58a4-8401-06f2099347ff';
  requireValue(assets.productPhotoKey(store, hash, 'jpg') === `creation-materials/store-product-photos/${store}/${hash}.jpg`
    && assets.parseProductPhotoPath(`/api/store-product-photos/${store}/${hash}.png`)?.contentType === 'image/png'
    && assets.parseProductPhotoPath(`/api/store-product-photos/${store}/../${hash}.png`) === null, 'PHOTOS_ADDRESSING');
  const storageSource = readFileSync(join(root, 'server/engines/product-photo-oss-storage.ts'), 'utf8');
  const routesSource = readFileSync(join(root, 'server/api/routes/product-governance-routes.ts'), 'utf8');
  const serviceSource = readFileSync(join(root, 'server/orchestration/product-asset-service.ts'), 'utf8');
  requireValue(storageSource.includes('"x-oss-forbid-overwrite": "true"') && storageSource.includes('"x-oss-object-acl": "private"') && storageSource.includes('await privacy(signal)')
    && routesSource.includes('/api/store-product-photos/') && serviceSource.includes('isProductPhotoInUse'), 'PHOTOS_WIRING');
  await load('server/engines/product-asset-storage.ts');
  await load('server/storage/postgres/product-governance-repository.ts');
  // What this release ships: the artwork style follows the process (a print may be realistic; embroidery stays flat).
  const zonesWith = [{ ...chest, processes: ['数码直喷', '电脑刺绣'] }];
  const print = zones.chooseComposition({ zones: zones.designZones(zonesWith), allowedProcesses: ['数码直喷', '电脑刺绣'], editableAttributes: [{ label: '图案位置', options: ['左胸'] }],
    attributes: { '定制·图案位置': '左胸', '定制·工艺': '数码直喷' }, brief: { designElements: ['图案：大猩猩脸部，写实高清'], style: '写实' }, generationPrompt: '', productType: 'T恤' });
  const stitch = zones.chooseComposition({ zones: zones.designZones(zonesWith), allowedProcesses: ['数码直喷', '电脑刺绣'], editableAttributes: [{ label: '图案位置', options: ['左胸'] }],
    attributes: { '定制·图案位置': '左胸', '定制·工艺': '电脑刺绣' }, brief: { designElements: ['图案：草原牛羊'] }, generationPrompt: '', productType: 'T恤' });
  requireValue(print.command?.artwork?.prompt.includes('可以写实') && !print.command.artwork.prompt.includes('扁平')
    && stitch.command?.artwork?.prompt.includes('最多 6 种颜色'), 'REVIEW_ARTWORK_STYLE');
  // What this release ships: a dark motif with light accents is drawn on white (a black ground cut the face away).
  const gorilla = zones.chooseComposition({ zones: zones.designZones(zonesWith), allowedProcesses: ['数码直喷'], editableAttributes: [{ label: '图案位置', options: ['左胸'] }],
    attributes: { '定制·图案位置': '左胸' }, brief: { designElements: ['图案：大猩猩脸部，牙齿米白提亮'], colors: ['黑色', '深棕色'] }, generationPrompt: '', productType: 'T恤' });
  const star = zones.chooseComposition({ zones: zones.designZones(zonesWith), allowedProcesses: ['数码直喷'], editableAttributes: [{ label: '图案位置', options: ['左胸'] }],
    attributes: { '定制·图案位置': '左胸' }, brief: { designElements: ['图案：白色五角星'], colors: ['白色'] }, generationPrompt: '', productType: 'T恤' });
  requireValue(gorilla.command?.artwork?.background === 'white' && star.command?.artwork?.background === 'black', 'REVIEW_DARK_MOTIF_GROUND');
  // What this release ships: the AI worker never decides App API readiness (a failing AI pass stopped the whole
  // stack on 2026-10-19), and a failed pass logs the failing lanes' error codes.
  const bootSource = readFileSync(join(root, 'server/bootstrap.mjs'), 'utf8');
  const readyAt = bootSource.indexOf('readiness: async () => {');
  const readinessBlock = bootSource.slice(readyAt, bootSource.indexOf('details: {', readyAt));
  const okAt = readinessBlock.indexOf('const ok =');
  const okExpression = readinessBlock.slice(okAt, readinessBlock.indexOf(';', okAt));
  requireValue(readyAt > 0 && okAt > 0 && readinessBlock.includes('const agentReadiness =') && okExpression.includes('orderReadiness')
    && !okExpression.includes('agentReadiness') && !readinessBlock.includes('agent_app_unavailable')
    && bootSource.includes('...(agentReadiness ? { agentApp: { ...agentApp.snapshot(), ...agentReadiness } } : {})'), 'REVIEW_AI_READINESS_GATES');
  const hostSource = readFileSync(join(root, 'server/candidates/agent-app-host.ts'), 'utf8');
  requireValue(hostSource.includes('causes: passCauses(error).map(cause => serializeError(cause))') && hostSource.includes('function passCauses('), 'REVIEW_AI_PASS_CAUSES');
  await load('server/candidates/agent-app-host.ts');
  // What this release ships: the print goes where the designer agreed with the user (its "位置：" line), not a stale
  // customization choice; choices the designer did not see keep the old order.
  const twoZones = zones.designZones([{ ...chest, processes: ['数码直喷'] }, { ...chest, option: '后背', view: 'back' }]);
  const placed = seen => zones.chooseComposition({ zones: twoZones, allowedProcesses: ['数码直喷'], editableAttributes: [{ label: '图案位置', options: ['左胸', '后背'] }],
    attributes: { '定制·图案位置': '左胸' }, brief: { designElements: ['图案：九尾狐人物', '位置：后背'] }, generationPrompt: '', productType: 'T恤', briefSawAttributes: seen });
  requireValue(placed(true).command?.zone?.option === '后背' && placed(false).command?.zone?.option === '左胸'
    && !placed(true).command.artwork.prompt.includes('后背') && prompt.DESIGNER_GUIDE_INSTRUCTIONS.includes('“位置：”')
    && designerSource.includes('briefSawAttributes:canonicalJson(materialTurn?.input.attributes??null)===canonicalJson(current.attributes)'), 'REVIEW_DESIGNER_POSITION');
  // What this release ships: the designer knows each position's size limit (outside the compared boundary) and declines
  // unlicensed famous characters; model cards are the same authorized read, thumbnailed by the engine.
  const resolved = constraints.resolveManufacturingConstraints({
    template: { status: 'active', fixed_attributes: [], editable_attributes: [{ label: '图案位置', options: ['左胸'] }],
      manufacturing_rules: { allowed_processes: ['数码直喷'], required_materials: [], design_zones: [chest] } },
    profile: { status: 'active', materials: [], process: ['数码直喷'], limitations: [] }, category: null });
  const limits = constraints.compositionLimitsView(resolved);
  requireValue(JSON.stringify(limits) === JSON.stringify([{ position: '左胸', maxWidthCm: 10, maxHeightCm: 10 }])
    && !('compositionLimits' in (constraints.manufacturingGuideView(resolved) ?? {}))
    && prompt.DESIGNER_GUIDE_INSTRUCTIONS.includes('compositionLimits') && prompt.DESIGNER_GUIDE_INSTRUCTIONS.includes('licensedCharacters')
    && designerSource.includes('...(compositionLimits.length?{compositionLimits}:{})'), 'REVIEW_DESIGNER_LIMITS');
  const mediaRoutes = readFileSync(join(root, 'server/api/routes/agent-app-media-routes.ts'), 'utf8');
  const mediaService = readFileSync(join(root, 'server/orchestration/agent-app-media-service.ts'), 'utf8');
  const resources = readFileSync(join(root, 'server/candidates/agent-app-resources.ts'), 'utf8');
  requireValue(mediaRoutes.includes('/(content|card)$/u') && mediaService.includes('async readModelCard(') && mediaService.includes('cards.set(key, card)')
    && resources.includes('createCreativeAgentImageThumbnailer({ ...input.creative'), 'REVIEW_MODEL_CARDS');
  const thumbnailer = await load('server/integrations/creative-agent-image-thumbnailer.ts');
  requireValue(thumbnailer.CARD_THUMBNAIL_EDGE === 640
    && readFileSync(join(root, 'server/integrations/creative-agent-image-thumbnailer.ts'), 'utf8').includes('request("/tasks/card-thumbnail",'), 'REVIEW_MODEL_CARD_EDGE');
  await load('server/orchestration/agent-app-media-service.ts');
  // What this release ships: the design style library. Zone products offer the designer the styles their processes can
  // make (outside the compared boundary); a chosen library style becomes its tested recipe, colour bound and quality rules.
  const styles = await load('server/context/design-styles.ts');
  const styleOptions = styles.designStyleOptions(resolved);
  const styled = zones.chooseComposition({ zones: parsed, allowedProcesses: ['数码直喷'], editableAttributes: [{ label: '图案位置', options: ['左胸'] }],
    attributes: { '定制·图案位置': '左胸' }, brief: { designElements: ['图案：山峰线条', '风格：极简线描'], colors: ['墨蓝', '朱红', '金色'] }, generationPrompt: '', productType: 'T恤' });
  const own = zones.chooseComposition({ zones: parsed, allowedProcesses: ['数码直喷'], editableAttributes: [{ label: '图案位置', options: ['左胸'] }],
    attributes: { '定制·图案位置': '左胸' }, brief: { designElements: ['图案：霓虹猫'], style: '赛博朋克' }, generationPrompt: '', productType: 'T恤' });
  requireValue(styles.DESIGN_STYLES.length === 11 && styleOptions.length === 11 && styleOptions.every(option => option.processes.join() === '数码直喷')
    && styled.command?.artwork?.prompt.includes(styles.designStyle('极简线描').recipe) && styled.command.artwork.prompt.includes('配色：墨蓝、朱红、金色。')
    && styled.command.artwork.prompt.includes(styles.DESIGN_QUALITY_LINE) && styled.command.artwork.negative_prompt.includes('剪贴画')
    && own.command?.artwork?.prompt.includes('风格：赛博朋克。') && !('styleOptions' in (constraints.manufacturingGuideView(resolved) ?? {}))
    && prompt.DESIGNER_GUIDE_INSTRUCTIONS.includes('styleOptions') && prompt.DESIGNER_GUIDE_INSTRUCTIONS.includes('不要把用户的风格改成库里的')
    && designerSource.includes('...(styleOptions.length?{styleOptions}:{})'), 'REVIEW_DESIGN_STYLES');
  // What this release ships: a style never caps the user's colours (a rainbow lost blue and yellow, 2026-10-20), and a
  // placed design accepted with deviations is delivered and confirmable while everything that must block is re-checked.
  const rainbow = zones.chooseComposition({ zones: parsed, allowedProcesses: ['数码直喷'], editableAttributes: [{ label: '图案位置', options: ['左胸'] }],
    attributes: { '定制·图案位置': '左胸' }, brief: { designElements: ['图案：彩虹大蝴蝶', '风格：几何拼色'], colors: ['曜黑', '彩虹色（红/橙/黄/绿/蓝/紫）'] }, generationPrompt: '', productType: 'T恤' });
  requireValue(rainbow.command?.artwork?.prompt.includes('彩虹色（红/橙/黄/绿/蓝/紫）') && !/最多 \d 种颜色/u.test(rainbow.command.artwork.prompt)
    && prompt.DESIGNER_GUIDE_INSTRUCTIONS.includes('不能和用户明确要的颜色'), 'REVIEW_STYLE_COLOURS');
  const delivery = await load('server/context/agent-review-delivery.ts');
  const near = { delivery: 'accepted_with_deviations', deviations: ['翅膀缺少蓝色'], quality: { passed: true }, visual_review: { reviewed: true, passed: false,
    product_structure_valid: true, manufacturing_plausible: true, user_intent_score: 0.75, missing_requirements: ['翅膀缺少蓝色'], violations: [] } };
  const placedOutput = { quality: { passed: true }, composition: { format: 'ido-composition-v1' } };
  const reviewedSource = readFileSync(join(root, 'server/context/creative-agent-reviewed-design.ts'), 'utf8');
  const artifactSource = readFileSync(join(root, 'server/integrations/creative-agent-artifact-adapter.ts'), 'utf8');
  requireValue(delivery.agentReviewDeliverable(near, placedOutput) && !delivery.agentReviewDeliverable(near, { quality: { passed: true } })
    && !delivery.agentReviewDeliverable({ ...near, visual_review: { ...near.visual_review, product_structure_valid: false } }, placedOutput)
    && !delivery.agentReviewDeliverable({ ...near, visual_review: { ...near.visual_review, violations: ['刻字顺序错误'] } }, placedOutput)
    && reviewedSource.includes('agentReviewDeliverable(review,image)') && artifactSource.includes('agentReviewDeliverable(review,output)'), 'REVIEW_DEVIATION_DELIVERY');
  await load('server/context/creative-agent-reviewed-design.ts');
  await load('server/integrations/creative-agent-artifact-adapter.ts');
  // What this release ships: a text-only design ("文字：…") goes to the engine as typeset text in a face that has every
  // character (Chinese always smiley-sans); a picture with text stays drawn with its exact words spelled out.
  const design = await load('server/context/design-text.ts');
  const typed = zones.chooseComposition({ zones: parsed, allowedProcesses: ['数码直喷'], editableAttributes: [{ label: '图案位置', options: ['左胸'] }],
    attributes: { '定制·图案位置': '左胸' }, brief: { designElements: ['文字：77', '字体：现代无衬线', '文字颜色：深灰', '文字效果：错位重影，浅灰'] }, generationPrompt: '', productType: 'T恤' });
  const chinese = design.textCommand({ text: '一生一世', font: '运动窄体', color: '朱红', effect: '描边' });
  requireValue(JSON.stringify(typed.command?.text) === JSON.stringify({ text: '77', font: 'inter', color: [62, 62, 66], effect: 'offset', effect_color: [192, 192, 197] })
    && !('artwork' in (typed.command ?? {})) && chinese.font === 'smiley-sans' && chinese.effect === 'outline'
    && design.textCommand({ text: 'A'.repeat(25), font: null, color: null, effect: null }).fallback === 'TEXT_TOO_LONG'
    && prompt.DESIGNER_GUIDE_INSTRUCTIONS.includes('“文字：”'), 'REVIEW_TEXT_TYPESET');
  // What this release ships: a vague request offers 2-3 directions in different library styles and waits for the user's
  // pick, only for an APP that says it shows direction cards; the picked direction's style draws the artwork.
  const sessionSource = readFileSync(join(root, 'server/context/designer-session.ts'), 'utf8');
  const picked = zones.conceptBrief({ brief: { designElements: ['图案：山峰线条', '风格：极简线描'], colors: ['墨蓝'] },
    concepts: [{ id: 'direction-1', designMoves: ['风格：极简线描'] }, { id: 'direction-2', designMoves: ['风格：复古徽章'] }] }, 'direction-2');
  const unpicked = zones.conceptBrief({ brief: { designElements: ['图案：山峰线条'] }, concepts: [] }, undefined);
  requireValue(JSON.stringify(picked.designElements) === JSON.stringify(['图案：山峰线条', '风格：复古徽章']) && picked.style === '复古徽章'
    && JSON.stringify(unpicked.designElements) === JSON.stringify(['图案：山峰线条'])
    && designerSource.includes('turn.input?.directionChoice===true') && designerSource.includes('brief:conceptBrief(current.design,input.conceptId)')
    && designerSource.includes('...(input.generation?.directions?{directionChoice:true}:{})')
    && sessionSource.includes('agentAppObject(body.generation, ["expectedPriceVersion", "directions"])'), 'REVIEW_DESIGN_DIRECTIONS');
  // What this release ships: account viewing history, served only when VIEWING_HISTORY_ENABLED=true and its side table
  // (installed by the switch, outside the migration ledger) is verified at startup.
  const history = await load('server/context/viewing-history.ts');
  const historySchema = await load('server/storage/postgres/viewing-history-schema.ts');
  const historyService = await load('server/orchestration/viewing-history-service.ts');
  const historyRoutes = await load('server/api/routes/viewing-history-routes.ts');
  await load('server/storage/postgres/viewing-history-repository.ts');
  const viewer = '00000000-0000-4000-8000-000000000001';
  const historyCursor = history.encodeViewingHistoryCursor({ at: '2026-10-20T01:02:03.123456Z', type: 'product', id: viewer }, viewer, null);
  let foreignCursorRefused = false;
  try { history.decodeViewingHistoryCursor(historyCursor, '00000000-0000-4000-8000-000000000002', null); } catch (error) { foreignCursorRefused = error.code === 'VIEWING_HISTORY_CURSOR_INVALID'; }
  requireValue(foreignCursorRefused && history.decodeViewingHistoryCursor(historyCursor, viewer, null).id === viewer
    && historySchema.VIEWING_HISTORY_RETENTION_DAYS === 90 && historySchema.VIEWING_HISTORY_MAX_ROWS === 200
    && historySchema.viewingHistorySchema.includes('alter table public.viewing_history enable row level security;')
    && typeof historyService.createViewingHistoryService === 'function' && typeof historyRoutes.createViewingHistoryRoutes === 'function'
    && bootSource.includes('const viewingHistoryEnabled = process.env.VIEWING_HISTORY_ENABLED === "true";')
    && bootSource.includes('if (viewingHistoryEnabled) await verifyViewingHistorySchema(postgresRuntime.database);'), 'REVIEW_VIEWING_HISTORY');
  // What this release ships (stage 2): five more area processes. A process names its own finish, one-colour processes
  // allow one colour, a process the store no longer offers never becomes another one, and an unknown process is refused.
  const surface = { ...chest, processes: ['UV 打印', '烫金', '丝网印刷'] };
  const place = (process, brief) => zones.chooseComposition({ zones: zones.designZones([surface]), allowedProcesses: ['UV 打印', '烫金', '丝网印刷'],
    editableAttributes: [{ label: '图案位置', options: ['左胸'] }], attributes: { '定制·图案位置': '左胸', '定制·工艺': process }, brief, generationPrompt: '', productType: '手机壳' });
  const uv = place('UV 打印', { designElements: ['图案：山峰线条'] });
  const foil = place('烫金', { designElements: ['图案：山峰线条'], colors: ['金色'] });
  const foilTwo = place('烫金', { designElements: ['图案：山峰线条'], colors: ['金色', '红色'] });
  requireValue(uv.command?.process === 'UV 打印' && uv.command.artwork?.prompt.includes('UV') !== undefined && foil.command?.process === '烫金'
    && foilTwo.fallback === 'COLORS_EXCEED_PROCESS_LIMIT' && place('电脑刺绣', { designElements: ['图案：山峰线条'] }).fallback === 'PROCESS_NOT_ALLOWED'
    && zones.zoneGeometryIssue({ ...chest, processes: ['不存在的工艺'] }) === 'processes' && zones.zoneGeometryIssue(surface) === null
    && !styles.DESIGN_QUALITY_NEGATIVE.includes('彩虹渐变'), 'REVIEW_MULTICATEGORY_PROCESSES');
  // What this release ships: a store presentation identity's store comes only from the exact system-authored import
  // binding (never the editable creation payload); feed, detail and recommendations name it; search lists it once.
  const presenter = await load('server/storage/postgres/presentation-store-sql.ts');
  const authorStore = await load('server/context/content-author-store.ts');
  const communitySource = readFileSync(join(root, 'server/storage/postgres/content-community-repository.ts'), 'utf8');
  const recommendationSource = readFileSync(join(root, 'server/storage/postgres/content-recommendation-repository.ts'), 'utf8');
  const bound = presenter.presentationStoreSql('p');
  let aliasRefused = false;
  try { presenter.presentationStoreSql('p;drop'); } catch (error) { aliasRefused = error.message === 'PRESENTATION_STORE_ALIAS_INVALID'; }
  const storeId = '2ac59846-e789-51cd-bbae-6a472829aacf';
  requireValue(aliasRefused && !bound.includes('payload') && bound.includes("to_jsonb(p)->>'account_domain'='store'") && bound.includes('p.identity_issuer is null')
    && bound.includes("event.actor_role='system' and event.actor_id is null") && bound.includes('bound_store.owner_id is null')
    && authorStore.authorStore(storeId) === storeId && authorStore.authorStore('store-A') === null && authorStore.authorStore(null) === null
    && communitySource.includes('store_id:authorStore(row.author_store_id)') && !communitySource.includes('publisherStore(')
    && communitySource.split('${presentationStoreSql("p")} author_store_id').length === 3
    && recommendationSource.includes('${presentationStoreSql("p")} author_store_id')
    && catalogSource.includes('and ${presentationStoreSql("profile")} is null'), 'REVIEW_PRESENTATION_STORES');
  // What this release ships: cart and order lines name their variant; the buyer order list filters by bucket and keyword
  // (plain strpos, never a LIKE wildcard) with account-wide counts; an image material is public while it is its owner's avatar.
  const commerceContext = await load('server/context/commerce.ts');
  const commerceRepoSource = readFileSync(join(root, 'server/storage/postgres/commerce-repository.ts'), 'utf8');
  const materialRepoSource = readFileSync(join(root, 'server/storage/postgres/creative-material-repository.ts'), 'utf8');
  let bucketRefused = false, queryRefused = false;
  try { commerceContext.normalizeOrderListFilter({ status: 'shipped' }); } catch (error) { bucketRefused = error.code === 'ORDER_FILTER_INVALID'; }
  try { commerceContext.normalizeOrderListFilter({ q: 'x'.repeat(81) }); } catch (error) { queryRefused = error.code === 'ORDER_QUERY_INVALID'; }
  const orderFilter = commerceContext.normalizeOrderListFilter({ status: 'pending_shipment', q: '  ＯＤ ' });
  requireValue(bucketRefused && queryRefused && orderFilter.bucket === 'pending_shipment' && orderFilter.query === 'od'
    && JSON.stringify(commerceContext.ORDER_BUCKET_STATUSES.pending_shipment) === JSON.stringify(['paid', 'processing'])
    && commerceRepoSource.includes("'variant_name',v.name") && commerceRepoSource.includes('select i.*,v.name variant_name from order_items i')
    && commerceRepoSource.includes('strpos(lower(o.order_no),') && !commerceRepoSource.includes("like '%'||$")
    && commerceRepoSource.includes("count(*) filter(where status in('paid','processing'))")
    && materialRepoSource.includes("m.content_type like 'image/%' and exists(select 1 from profiles owner where owner.id=m.owner_id and owner.avatar_url=$2"), 'REVIEW_ORDER_LISTS_AND_AVATARS');
  // What this release ships (store back office): merchant order lines name their variant; the dashboard counts its to-dos
  // and today's sales; the product list searches name/SKU (plain strpos) with per-status counts and stock; a store logo
  // counts as an in-use product photo; the after-sale queue narrows by the buyer's reason code.
  const governance = await load('server/context/product-governance.ts');
  const afterSales = await load('server/context/after-sales.ts');
  const governanceRepoSource = readFileSync(join(root, 'server/storage/postgres/product-governance-repository.ts'), 'utf8');
  const dashboardRepoSource = readFileSync(join(root, 'server/storage/postgres/management-dashboard-repository.ts'), 'utf8');
  const afterSalesRepoSource = readFileSync(join(root, 'server/storage/postgres/after-sales-repository.ts'), 'utf8');
  const storeActor = '00000000-0000-4000-8000-000000000001', storeScope = '00000000-0000-4000-8000-000000000002';
  let productQueryRefused = false, reasonRefused = false;
  try { governance.normalizeMerchantProductListQuery({ status: 'all', cursor: null, limit: null, q: 'x'.repeat(81) }, storeActor, storeScope); } catch (error) { productQueryRefused = error.code === 'MERCHANT_PRODUCT_QUERY_INVALID'; }
  try { afterSales.normalizeAfterSaleListQuery({ status: null, orderId: null, reasonCode: 'Size', cursor: null, limit: null }, storeActor, 'merchant'); } catch (error) { reasonRefused = error.code === 'AFTER_SALE_REASON_FILTER_INVALID'; }
  const productQuery = governance.normalizeMerchantProductListQuery({ status: 'all', cursor: null, limit: null, q: '  ＳＫＵ ' }, storeActor, storeScope);
  const reasonQuery = afterSales.normalizeAfterSaleListQuery({ status: null, orderId: null, reasonCode: 'size_mismatch', cursor: null, limit: null }, storeActor, 'merchant');
  requireValue(productQueryRefused && reasonRefused && productQuery.query === 'sku' && reasonQuery.reasonCode === 'size_mismatch'
    && commerceRepoSource.includes('select i.*,v.name variant_name from order_items i left join product_variants v on v.id=i.variant_id where i.fulfillment_id')
    && governanceRepoSource.includes('stock_total') && governanceRepoSource.includes("right(coalesce(s.logo_url,''),length($2))=$2")
    && dashboardRepoSource.includes('awaiting_shipment') && dashboardRepoSource.includes('today_sales')
    && afterSalesRepoSource.includes('r.reason_code=$${params.length}'), 'REVIEW_STORE_BACK_OFFICE');
  // What this release ships (platform back office): users are found by the APP's IDO number (a hex prefix of the id) and
  // list their month's AI use; platform orders search the order number with per-status counts; generation rows name the
  // user and product; the overview reports today and pending publications; the review queue searches and filters by store.
  const supervisionRepoSource = readFileSync(join(root, 'server/storage/postgres/platform-supervision-repository.ts'), 'utf8');
  const overviewRepoSource = readFileSync(join(root, 'server/storage/postgres/platform-governance-repository.ts'), 'utf8');
  const generationRepoSource = readFileSync(join(root, 'server/storage/postgres/ai-generation-repository.ts'), 'utf8');
  const storeQueueSource = readFileSync(join(root, 'server/storage/postgres/merchant-catalog-repository.ts'), 'utf8');
  let adminOrderQueryRefused = false, reviewQueryRefused = false;
  try { commerceContext.normalizeAdminOrderQueueQuery({ status: 'all', q: 'x'.repeat(81) }, storeActor); } catch (error) { adminOrderQueryRefused = error.code === 'ADMIN_ORDER_QUERY_INVALID'; }
  try { governance.normalizeProductReviewQueueQuery({ status: 'pending_review', cursor: null, limit: null, q: 'x'.repeat(81) }, storeActor); } catch (error) { reviewQueryRefused = error.code === 'PRODUCT_REVIEW_QUERY_INVALID'; }
  const adminOrderQuery = commerceContext.normalizeAdminOrderQueueQuery({ status: 'all', q: '  OD2026 ' }, storeActor);
  const reviewQuery = governance.normalizeProductReviewQueueQuery({ status: 'pending_review', cursor: null, limit: null, q: ' ＳＫＵ ', storeId: storeScope }, storeActor);
  requireValue(adminOrderQueryRefused && reviewQueryRefused && adminOrderQuery.query === 'od2026' && reviewQuery.query === 'sku' && reviewQuery.storeId === storeScope
    && supervisionRepoSource.includes("strpos(replace(id::text,'-',''),lower(replace($1,'-','')))=1") && supervisionRepoSource.includes(') ai_month,')
    && overviewRepoSource.includes('as pending_publications') && overviewRepoSource.includes('as today_generation_failures')
    && generationRepoSource.includes("input->>'title' subject_title") && commerceRepoSource.includes(') first_item_name,')
    && commerceRepoSource.includes('strpos(lower(o.order_no),$${parameters.length})>0') && storeQueueSource.includes(')::integer active_products'), 'REVIEW_PLATFORM_BACK_OFFICE');
  // What this release ships: store accounts sign in with phone and password (no aal2 for onboarding or designer delivery,
  // no one-time-code app at registration); money-moving store after-sale decisions need a password entered within 10 min.
  const accountContext = await load('server/context/account.ts');
  const onboardingContext = await load('server/context/store-onboarding.ts');
  const managementAccount = await load('server/context/management-account.ts');
  const identitySource = readFileSync(join(root, 'server/engines/identity-provider.ts'), 'utf8');
  const registrationSource = readFileSync(join(root, 'server/integrations/keycloak-phone-registration.ts'), 'utf8');
  const afterSalesServiceSource = readFileSync(join(root, 'server/orchestration/after-sales-service.ts'), 'utf8');
  const deliverySource = readFileSync(join(root, 'server/candidates/designer-merchant-delivery-service.ts'), 'utf8');
  const storeIssuer = 'https://issuer.invalid/realms/ido-store', storeSubject = '11111111-1111-4111-8111-111111111111';
  const storePrincipal = { accountDomain: 'store', accountId: managementAccount.managementAccountId('store', storeIssuer, storeSubject), subject: storeSubject, issuer: storeIssuer,
    email: null, displayName: 'store', avatarUrl: null, role: 'merchant', assuranceLevel: 'aal1', authenticationMethods: [] };
  let applicantAccepted = true, staleRefused = false;
  try { onboardingContext.assertStoreApplicant(storePrincipal); } catch { applicantAccepted = false; }
  try { accountContext.assertRecentStoreAuthentication({ ...storePrincipal, authenticatedAt: 1000 }, 1000 + 601); } catch (error) { staleRefused = error.code === 'STORE_RECENT_AUTH_REQUIRED'; }
  accountContext.assertRecentStoreAuthentication({ ...storePrincipal, authenticatedAt: 1000 }, 1000 + 600);
  requireValue(applicantAccepted && staleRefused && accountContext.STORE_RECENT_AUTH_SECONDS === 600
    && identitySource.includes('authenticatedAt:claims.auth_time') && !registrationSource.includes('CONFIGURE_TOTP')
    && afterSalesServiceSource.includes('["accept", "approve_inspection"]') && afterSalesServiceSource.includes('assertRecentStoreAuthentication(principal)')
    && !deliverySource.includes('assuranceLevel!=="aal2"'), 'REVIEW_STORE_PASSWORD_SIGN_IN');
  // What this release ships: the in-app sign-in gateway, off unless configured; it refuses to start without the real
  // client address and is mounted at /api/mobile-auth; the consumer password rule is 8-64 with a letter and a digit.
  const nativeRuntime = await load('server/candidates/mobile-native-auth-runtime.ts');
  const nativeGateway = await load('server/auth/mobileNativeGateway.ts');
  const bootstrapSource = readFileSync(join(root, 'server/bootstrap.mjs'), 'utf8');
  let addressRefused = false;
  try {
    await nativeRuntime.createMobileNativeAuthRuntime({ configuration: { sms: null }, database: { query: async () => ({ rows: [] }) },
      issuer: 'https://issuer.invalid/realms/ido-candidate-x', trustedProxyHops: 0, send: () => undefined });
  } catch (error) { addressRefused = error.code === 'MOBILE_NATIVE_AUTH_CLIENT_ADDRESS_REQUIRED'; }
  requireValue(nativeRuntime.loadMobileNativeAuthConfiguration({}) === null && addressRefused && nativeRuntime.MOBILE_AUTH_BASE === '/api/mobile-auth'
    && nativeGateway.consumerPasswordAcceptable('newpass2026') && !nativeGateway.consumerPasswordAcceptable('onlyletters') && !nativeGateway.consumerPasswordAcceptable('short1')
    && bootstrapSource.includes('loadMobileNativeAuthConfiguration(process.env)') && bootstrapSource.includes('if (mobileNativeAuthReady) mobileNativeAuth = await mobileNativeAuthReady;')
    && !bootstrapSource.includes('wechatpay'), 'REVIEW_MOBILE_NATIVE_AUTH');
  // What this release ships: account deletion after the cooling-off period, and revoked-file cleanups that settle.
  const deletion = await load('server/storage/postgres/account-deletion-execution.ts');
  const deletionWorker = await load('server/orchestration/account-deletion-worker.ts');
  const accounts = await load('server/integrations/keycloak-native-accounts.ts');
  const nativeRuntimeSource = readFileSync(join(root, 'server/candidates/mobile-native-auth-runtime.ts'), 'utf8');
  const settles = ['server/storage/postgres/agent-company-asset-repository.ts', 'server/storage/postgres/try-on-person-media-repository.ts']
    .every(name => readFileSync(join(root, name), 'utf8').includes("then 'infinity'::timestamptz"));
  requireValue(deletion.ACCOUNT_DELETION_TABLES.length === 19 && deletion.ACCOUNT_DELETION_EXECUTION.anonymousName === '已注销用户'
    && typeof deletion.claimDueAccountDeletion === 'function' && typeof deletion.eraseAccountData === 'function'
    && typeof deletionWorker.createAccountDeletionWorker === 'function' && typeof accounts.createKeycloakAccountRemoval === 'function'
    && nativeRuntimeSource.includes('deletion.start()') && bootstrapSource.includes('reportDeletion:') && settles, 'REVIEW_ACCOUNT_DELETION');
  // Kept from review22: an SMS-verified phone binds the 2026-09 phone-as-username account, and a phone that cannot be
  // bound answers account_conflict instead of a generic outage.
  const accountsSource = readFileSync(join(root, 'server/integrations/keycloak-native-accounts.ts'), 'utf8');
  const gatewaySource = readFileSync(join(root, 'server/auth/mobileNativeGateway.ts'), 'utf8');
  requireValue(accountsSource.includes('async function bindLegacy(') && accountsSource.includes('q: `phone_number:${phone}`')
    && gatewaySource.includes('response(409, "account_conflict")'), 'REVIEW_LEGACY_PHONE_BINDING');
  // Kept from review23: the account clients reach the identity admin API on the internal service, set by the runtime.
  const runtimeSource = readFileSync(join(root, 'server/candidates/mobile-native-auth-runtime.ts'), 'utf8');
  const accountsClient = readFileSync(join(root, 'server/integrations/keycloak-native-accounts.ts'), 'utf8');
  requireValue(bootstrapSource.includes('process.env.MOBILE_NATIVE_ACCOUNTS_URL ? { accountsBaseUrl: process.env.MOBILE_NATIVE_ACCOUNTS_URL }')
    && runtimeSource.includes('const accountsBase = options.accountsBaseUrl ??') && accountsClient.includes('function accountsBaseAllowed('), 'REVIEW_INTERNAL_ACCOUNTS_URL');
  // Kept from review24: the account center reports whether the deletion executor accepts requests, and refuses otherwise.
  const accountService = readFileSync(join(root, 'server/orchestration/account-service.ts'), 'utf8');
  const workerSource = readFileSync(join(root, 'server/orchestration/account-deletion-worker.ts'), 'utf8');
  requireValue(accountService.includes('capabilities: { deletion_request_available: deletionAvailable() }')
    && accountService.includes('"ACCOUNT_DELETION_UNAVAILABLE"') && workerSource.includes('available: () => started && !stopped && lastResult !== "failed"')
    && runtimeSource.includes('deletionAvailable: () => deletion.available()') && bootstrapSource.includes('deletionAvailable: () => mobileNativeAuth?.deletionAvailable() === true'), 'REVIEW_DELETION_AVAILABILITY');
  // Kept from review25: a timely auth_time (the App's own sign-in carries no amr) counts as a recent sign-in.
  const recentSignInSource = readFileSync(join(root, 'server/context/account.ts'), 'utf8');
  requireValue(recentSignInSource.includes('|| timely(principal.authenticatedAt));') && recentSignInSource.includes('&& timestamp <= nowSeconds && nowSeconds-timestamp <= 600;'), 'REVIEW_RECENT_SIGN_IN');
  // Kept from review26: history items carry price/author and one entry can be deleted; posts link up to six on-sale products.
  const historySource = readFileSync(join(root, 'server/storage/postgres/viewing-history-repository.ts'), 'utf8');
  const linkSource = readFileSync(join(root, 'server/storage/postgres/content-community-repository.ts'), 'utf8');
  requireValue(historySource.includes('async remove(userId, type, resourceId)') && historySource.includes('content.author_name author_name')
    && linkSource.includes('export const MAX_RELATED_PRODUCTS = 6;') && linkSource.includes('listLinkableProducts(userId,source,limit)')
    && linkSource.includes('export async function withOnSaleRelatedProducts'), 'REVIEW_HISTORY_AND_LINKS');
  // Kept from review27: store product order (综合/上新/价格) and in-store search; the market following stores and products.
  const entityContext = await load('server/context/public-content-entity.ts');
  const followingContext = await load('server/context/market-following.ts');
  await load('server/storage/postgres/market-following-repository.ts');
  const orderTarget = '00000000-0000-4000-8000-000000000003';
  const orderedQuery = entityContext.normalizePublicContentEntityQuery({ tab: 'product', sort: 'price_asc', q: ' 戒指 ' }, null, 'store', orderTarget);
  const followingQuery = followingContext.normalizeMarketFollowingQuery({ source: 'favorites' }, orderTarget);
  const followingRoutesSource = readFileSync(join(root, 'server/api/routes/content-community-routes.ts'), 'utf8');
  requireValue(orderedQuery.sort === 'price_asc' && orderedQuery.q === '戒指' && orderedQuery.offset === 0 && followingQuery.source === 'favorites'
    && followingRoutesSource.includes('url.pathname==="/api/market/following/stores"') && followingRoutesSource.includes('url.pathname==="/api/market/following/products"'), 'REVIEW_FOLLOWING_AND_STORE_ORDER');
  // What review28 adds: reservation-style crowdfunding and the community settings, served only with CROWDFUNDING_ENABLED=true
  // after the five side tables (installed by the switch, outside the migration ledger) are verified at startup.
  const cfSettings = await load('server/context/community-settings.ts');
  const cfContext = await load('server/context/crowdfunding.ts');
  const cfSchema = await load('server/storage/postgres/crowdfunding-schema.ts');
  await load('server/storage/postgres/crowdfunding-repository.ts');
  const cfService = await load('server/orchestration/crowdfunding-service.ts');
  const cfRoutes = await load('server/api/routes/crowdfunding-routes.ts');
  const cfDraft = cfContext.normalizeCampaignDraft({ title: '珊瑚橙滑雪服', description: '小批量染色需要至少一百件才能开缸。', category: '滑雪服', cover_url: '/api/store-product-photos/s/a.webp',
    image_urls: [], target_quantity: 100, price_min: 1099, price_max: 1299, duration_days: 14, ship_days: 45, per_user_limit: 5, options: [] });
  let cfRangesRefused = false;
  try { cfContext.checkAgainstRules({ ...cfDraft, duration_days: 31 }, cfSettings.DEFAULT_COMMUNITY_SETTINGS.crowdfunding); } catch (error) { cfRangesRefused = error.code === 'CROWDFUNDING_RULES_UNMET'; }
  requireValue(JSON.stringify(cfSettings.normalizeCommunitySettings(cfSettings.DEFAULT_COMMUNITY_SETTINGS)) === JSON.stringify(cfSettings.DEFAULT_COMMUNITY_SETTINGS) && cfRangesRefused
    && cfSchema.crowdfundingSchema.includes('create table if not exists public.crowdfunding_campaigns (') && typeof cfSchema.verifyCrowdfundingSchema === 'function'
    && typeof cfService.createCrowdfundingService === 'function' && typeof cfRoutes.createCrowdfundingRoutes === 'function'
    && bootSource.includes('const crowdfundingEnabled = process.env.CROWDFUNDING_ENABLED === "true";')
    && bootSource.includes('if (crowdfundingEnabled) await verifyCrowdfundingSchema(postgresRuntime.database);'), 'REVIEW_CROWDFUNDING');
  await verifyAuthHardening(root);
  const bootstrap = verifyCheckoutBootstrap(new URL('.', import.meta.url));
  console.log(JSON.stringify({ status: 'review28-api-source-verified', sourceCommit: source.sourceCommit, contract: commerce.COMMERCE_CHECKOUT_CAPABILITIES.contract,
    bootstrap, serverFiles: source.serverFiles, changedServerFiles: source.changedServerFiles, addedServerFiles: source.addedServerFiles,
    schemaHead: CHAIN_HEAD, manufacturingBoundary: true, designZones: true, storePhotos: true, artworkStyleByProcess: true, darkMotifOnWhite: true, aiWorkerNotGating: true, passCausesLogged: true, designerPosition: true, designerSizeLimits: true, unlicensedCharactersDeclined: true, modelCards: true, accountDeletion: true, cleanupSettles: true, legacyPhoneBinding: true, internalAccountsUrl: true, deletionAvailability: true, recentSignIn: true, historyAndLinks: true, followingAndStoreOrder: true, crowdfunding: true, designStyles: true, deviationDelivery: true, userColoursKept: true, typesetText: true, designDirections: true, viewingHistory: true, multiCategoryProcesses: true, presentationStores: true, orderListBuckets: true, variantNames: true, avatarMaterials: true, merchantOrderVariants: true, storeDashboardTodos: true, merchantProductSearch: true, storeLogoUploads: true, afterSaleReasonFilter: true, platformBackOffice: true, storePasswordSignIn: true, mobileNativeAuth: true, phoneDisplayProtected: true, authRetentionLifecycle: true, smsAlertsEnabled: false, agentImageValidation: 'disabled', schemaChanges: 0, databaseWrites: 0, paymentCalled: false }));
} catch (error) {
  console.error(/^(MAINLINE_AI|COMPOSITION|PHOTOS|REVIEW)_[A-Z_]+$/u.test(error?.message ?? '') ? error.message : 'REVIEW_API_VERIFY_FAILED');
  process.exitCode = 1;
}
