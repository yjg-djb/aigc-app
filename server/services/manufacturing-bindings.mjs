const LIST_LIMIT = 30;

const invalid = message => Object.assign(new Error(message), { statusCode:400 });

function normalizeList(value, label, limit = LIST_LIMIT) {
  const source = Array.isArray(value) ? value : String(value || "").split(/[\n,，、]/);
  const items = Array.from(new Set(source.map(item => String(item || "").trim()).filter(Boolean)));
  if (items.length > limit) throw invalid(`${label}最多填写 ${limit} 项`);
  if (items.some(item => item.length > 80)) throw invalid(`${label}单项不能超过 80 个字符`);
  return items;
}

export function normalizeManufacturingRequirements(value = {}) {
  const source = value && typeof value === "object" && !Array.isArray(value) ? value : {};
  return {
    allowed_materials:normalizeList(source.allowed_materials, "类目允许材料"),
    allowed_processes:normalizeList(source.allowed_processes, "类目允许工艺"),
    required_limitations:normalizeList(source.required_limitations, "类目生产限制"),
    required_quality_checks:normalizeList(source.required_quality_checks, "类目质检要求"),
  };
}

export function normalizeVariantManufacturingSpec(value = {}) {
  const source = value && typeof value === "object" && !Array.isArray(value) ? value : {};
  return {
    materials:normalizeList(source.materials, "SKU 材料"),
    processes:normalizeList(source.processes, "SKU 工艺"),
    limitations:normalizeList(source.limitations, "SKU 生产限制"),
    quality_checks:normalizeList(source.quality_checks, "SKU 质检要求"),
  };
}

function list(value) {
  return Array.isArray(value) ? value.map(item => String(item || "").trim()).filter(Boolean) : [];
}

function catalogValues(value) {
  if (Array.isArray(value)) return value.flatMap(catalogValues);
  return String(value || "").split(/[\n,，、]/).map(item => item.trim()).filter(Boolean);
}

function unique(values) {
  return Array.from(new Set(values.flatMap(list)));
}

function missing(required, available) {
  const supported = new Set(available);
  return required.filter(item => !supported.has(item));
}

export function evaluateManufacturingBinding({ product, variants = [], profile, category, template }) {
  const requirements = normalizeManufacturingRequirements(category?.manufacturing_requirements);
  const rules = template?.manufacturing_rules || {};
  const templateMaterials = list(rules.required_materials);
  const templateProcesses = list(rules.allowed_processes);
  const templateLimitations = list(rules.forbidden_changes);
  const templateQualityChecks = list(rules.quality_checks);
  const productMaterials = catalogValues(product?.catalog_attributes?.material);
  const productProcesses = catalogValues(product?.catalog_attributes?.production_process);
  const issues = [];
  const variantResults = [];
  const addIssue = (code, scope, message, variant = null) => issues.push({
    code,
    scope,
    message,
    ...(variant ? { variant_id:variant.id, variant_name:variant.name } : {}),
  });

  if (!category) addIssue("CATEGORY_MISSING", "category", "商品尚未绑定可用的平台类目制造要求");

  const variantSpecs = variants.map(variant => ({ variant, spec:normalizeVariantManufacturingSpec(variant.manufacturing_spec) }));
  if (!variantSpecs.length) addIssue("VARIANT_MISSING", "variant", "商品至少需要一个已绑定制造规格的 SKU");
  for (const { variant, spec } of variantSpecs) {
    const variantIssues = [];
    for (const [field, label] of [["materials", "材料"], ["processes", "工艺"], ["limitations", "生产限制"], ["quality_checks", "质检要求"]]) {
      if (!spec[field].length) variantIssues.push(`未绑定${label}`);
    }
    const disallowedMaterials = requirements.allowed_materials.length ? missing(spec.materials, requirements.allowed_materials) : [];
    const disallowedProcesses = requirements.allowed_processes.length ? missing(spec.processes, requirements.allowed_processes) : [];
    if (disallowedMaterials.length) variantIssues.push(`材料不在类目范围：${disallowedMaterials.join("、")}`);
    if (disallowedProcesses.length) variantIssues.push(`工艺不在类目范围：${disallowedProcesses.join("、")}`);
    for (const message of variantIssues) addIssue("VARIANT_BINDING", "variant", `${variant.name}：${message}`, variant);
    variantResults.push({ variant_id:variant.id, variant_name:variant.name, status:variantIssues.length ? "blocked" : "ready", issues:variantIssues, spec });
  }

  const allMaterials = unique([productMaterials, templateMaterials, ...variantSpecs.map(item => item.spec.materials)]);
  const allProcesses = unique([productProcesses, templateProcesses, ...variantSpecs.map(item => item.spec.processes)]);
  const requiredLimitations = unique([requirements.required_limitations, ...variantSpecs.map(item => item.spec.limitations)]);
  const requiredQualityChecks = unique([requirements.required_quality_checks, ...variantSpecs.map(item => item.spec.quality_checks)]);

  const categoryMaterials = requirements.allowed_materials.length ? missing(allMaterials, requirements.allowed_materials) : [];
  const categoryProcesses = requirements.allowed_processes.length ? missing(allProcesses, requirements.allowed_processes) : [];
  if (categoryMaterials.length) addIssue("CATEGORY_MATERIAL", "category", `类目不允许这些材料：${categoryMaterials.join("、")}`);
  if (categoryProcesses.length) addIssue("CATEGORY_PROCESS", "category", `类目不允许这些工艺：${categoryProcesses.join("、")}`);

  if (!profile || profile.status !== "active") {
    addIssue("PROFILE_INACTIVE", "profile", "店铺制造能力档案尚未启用");
  } else {
    const unsupportedMaterials = missing(allMaterials, list(profile.materials));
    const unsupportedProcesses = missing(allProcesses, list(profile.process));
    const unsupportedLimitations = missing(requiredLimitations, list(profile.limitations));
    const unsupportedQuality = missing(requiredQualityChecks, list(profile.quality_checks));
    if (unsupportedMaterials.length) addIssue("PROFILE_MATERIAL", "profile", `制造档案不支持材料：${unsupportedMaterials.join("、")}`);
    if (unsupportedProcesses.length) addIssue("PROFILE_PROCESS", "profile", `制造档案不支持工艺：${unsupportedProcesses.join("、")}`);
    if (unsupportedLimitations.length) addIssue("PROFILE_LIMITATION", "profile", `制造档案未承诺这些生产限制：${unsupportedLimitations.join("、")}`);
    if (unsupportedQuality.length) addIssue("PROFILE_QUALITY", "profile", `制造档案不支持这些质检要求：${unsupportedQuality.join("、")}`);
  }

  if (!template) {
    addIssue("TEMPLATE_MISSING", "template", "商品尚未建立 AI 制造模板");
  } else {
    const uncoveredMaterials = missing(unique([productMaterials, ...variantSpecs.map(item => item.spec.materials)]), templateMaterials);
    const uncoveredProcesses = missing(unique([productProcesses, ...variantSpecs.map(item => item.spec.processes)]), templateProcesses);
    const uncoveredLimitations = missing(requiredLimitations, templateLimitations);
    const uncoveredQuality = missing(requiredQualityChecks, templateQualityChecks);
    if (uncoveredMaterials.length) addIssue("TEMPLATE_MATERIAL", "template", `模板未覆盖 SKU/商品材料：${uncoveredMaterials.join("、")}`);
    if (uncoveredProcesses.length) addIssue("TEMPLATE_PROCESS", "template", `模板未覆盖 SKU/商品工艺：${uncoveredProcesses.join("、")}`);
    if (uncoveredLimitations.length) addIssue("TEMPLATE_LIMITATION", "template", `模板未写入必要限制：${uncoveredLimitations.join("、")}`);
    if (uncoveredQuality.length) addIssue("TEMPLATE_QUALITY", "template", `模板未写入必要质检：${uncoveredQuality.join("、")}`);
  }

  return {
    status:issues.length ? "blocked" : "ready",
    issues,
    category_requirements:requirements,
    required:{
      materials:allMaterials,
      processes:allProcesses,
      limitations:requiredLimitations,
      quality_checks:requiredQualityChecks,
    },
    variants:variantResults,
  };
}
