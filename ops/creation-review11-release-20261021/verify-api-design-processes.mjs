/** Synthetic measured-zone contracts only: no image generation, network or production acceptance. */
const requireValue = (value, code) => { if (!value) throw Error(code); };
const OLD = ['数码直喷', '热转印', '电脑刺绣', '贴片刺绣', '反光贴膜'];
const NEW = ['UV 打印', '热升华', '丝网印刷', '烫金', '激光雕刻图案'];
const PHOTO = { url: 'https://staging.fcztcx.com/api/store-product-photos/00000000-0000-4000-8000-000000000001/' + 'a'.repeat(64) + '.png', sha256: 'a'.repeat(64) };
const area = (processes, option = '实测单区域') => ({ kind: 'area', option, view: 'front', center_x: 200, center_y: 180,
  max_width_cm: 3, max_height_cm: 2, px_per_cm: 40, max_colors: 3, processes, photo: PHOTO });

export function verifyDesignProcesses(zones, styles) {
  const decide = (process, { raw = area([process]), brief = { designElements: ['图案：连贯山峰线条'], colors: ['墨蓝'] },
    attributes = {}, allowed = [process], product = '手机壳' } = {}) => zones.chooseComposition({
    zones: zones.designZones([raw]), allowedProcesses: allowed,
    editableAttributes: [{ label: '图案位置', options: ['实测单区域', '尚未量尺的位置'] }],
    attributes: { '定制·图案位置': '实测单区域', '定制·工艺': process, ...attributes },
    brief, generationPrompt: '', productType: product,
  });
  for (const process of [...OLD, ...NEW]) {
    const raw = area([process]);
    requireValue(zones.zoneGeometryIssue(raw) === null && zones.designZones([raw]).length === 1,
      'REVIEW11_PROCESS_PARSE');
    const decision = decide(process);
    requireValue(decision.command?.process === process && decision.command.artwork && !decision.fallback,
      'REVIEW11_PROCESS_COMMAND');
  }
  const all = area([...OLD, ...NEW]);
  requireValue(zones.zoneGeometryIssue(all) === null && zones.designZones([all])[0]?.processes.length === 10,
    'REVIEW11_AREA_PROCESS_COUNT');
  for (const processes of [['UV打印'], ['激光雕刻'], ['未知工艺'], ['UV 打印', 'UV 打印'], ['UV 打印', '激光刻字']]) {
    const raw = area(processes);
    requireValue(zones.zoneGeometryIssue(raw) === 'processes' && zones.designZones([raw]).length === 0,
      'REVIEW11_UNKNOWN_OR_DUPLICATE_PROCESS');
  }
  for (const product of ['手机壳', '单颗键帽', '耳机壳']) for (const process of NEW) {
    const raw = area([process]);
    const decision = decide(process, { product, raw });
    requireValue(decision.command?.process === process && decision.command.zone.option === raw.option
      && decision.command.zone.px_per_cm === 40 && decision.command.zone.max_width_cm === 3
      && decision.command.zone.max_height_cm === 2 && decision.command.photo.sha256 === PHOTO.sha256,
    'REVIEW11_MEASURED_GEOMETRY');
    requireValue(decision.command.render?.prompt.includes(product), 'REVIEW11_PRODUCT_MATERIAL_PROMPT');
  }
  const unmeasured = { ...area(['UV 打印']), px_per_cm: 0 };
  requireValue(zones.zoneGeometryIssue(unmeasured) === 'px_per_cm' && zones.designZones([unmeasured]).length === 0,
    'REVIEW11_SCALE_REQUIRED');
  requireValue(decide('UV 打印', { attributes: { '定制·图案位置': '尚未量尺的位置' } }).fallback === 'POSITION_NOT_MEASURED',
    'REVIEW11_UNMEASURED_POSITION');
  for (const requested of ['热升华', '未知工艺']) {
    requireValue(decide(requested, { raw: area(['UV 打印']), allowed: ['UV 打印'] }).fallback === 'PROCESS_NOT_ALLOWED',
      'REVIEW11_EXPLICIT_PROCESS_SUBSTITUTED');
  }
  const plate = { kind: 'plate', option: '实测单区域', view: 'front', center_x: 200, center_y: 180,
    width_px: 100, height_px: 60, letter_height_mm: 1, max_characters: 12, processes: ['激光刻字'], photo: PHOTO };
  const band = { kind: 'band', option: '实测单区域', side: 'outer', center_x: 200, center_y: 180,
    radius_x: 80, radius_y: 30, letter_height_px: 10, letter_height_mm: 1, max_arc_degrees: 90,
    max_characters: 12, processes: ['激光刻字'], photo: PHOTO };
  for (const raw of [plate, band]) {
    requireValue(zones.zoneGeometryIssue(raw) === null
      && decide('激光刻字', { raw, brief: { personalization: ['刻字：AB'] } }).command?.lettering?.text === 'AB',
    'REVIEW11_LETTERING_PRESERVED');
    requireValue(zones.zoneGeometryIssue({ ...raw, processes: ['激光雕刻图案'] }) === 'processes',
      'REVIEW11_LETTERING_AREA_SEPARATION');
  }
  for (const process of ['丝网印刷', '烫金', '激光雕刻图案']) {
    const colors = process === '丝网印刷' ? ['红', '橙', '黄', '绿'] : ['红', '蓝'];
    requireValue(decide(process, { brief: { designElements: ['图案：山峰'], colors } }).fallback === 'COLORS_EXCEED_PROCESS_LIMIT',
      'REVIEW11_PROCESS_COLOR_LIMIT');
    requireValue(decide(process, { brief: { designElements: ['图案：山峰', '风格：水彩晕染'], colors: ['墨蓝'] } }).fallback === 'STYLE_NOT_SUPPORTED_BY_PROCESS',
      'REVIEW11_PROCESS_STYLE_LIMIT');
    const options = styles.designStyleOptions({ allowedProcesses: [process], designZones: zones.designZones([area([process])]) });
    requireValue(options.length === (process === '丝网印刷' ? 8 : 2)
      && options.every(option => option.processes.length === 1 && option.processes[0] === process)
      && !options.some(option => option.name === '水彩晕染')
      && (process === '丝网印刷' || options.every(option => option.maxColors === 1)), 'REVIEW11_STYLE_OPTIONS');
  }
  for (const process of ['UV 打印', '热升华']) {
    const colors = ['红', '橙', '黄', '绿', '蓝', '靛', '紫'];
    const decision = decide(process, { brief: { designElements: ['图案：复杂重复的彩虹渐变星群', '风格：水彩晕染'], colors } });
    requireValue(decision.command?.artwork?.prompt.includes('复杂重复的彩虹渐变星群')
      && decision.command.artwork.prompt.includes('配色：' + colors.join('、') + '。')
      && decision.command.artwork.prompt.includes(styles.DESIGN_QUALITY_LINE)
      && !decision.command.artwork.negative_prompt.includes('彩虹渐变'), 'REVIEW11_EXPLICIT_COMPLEX_REQUEST');
    const options = styles.designStyleOptions({ allowedProcesses: [process], designZones: zones.designZones([area([process])]) });
    requireValue(options.length === 11 && options.every(option => option.processes.join() === process), 'REVIEW11_FULL_COLOR_STYLE_OPTIONS');
  }
  for (const [effect, commandEffect] of [['错位重影，浅灰', 'offset'], ['描边，浅灰', 'outline']]) {
    const brief = { designElements: ['文字：77', '字体：现代无衬线', '文字颜色：深灰', '文字效果：' + effect] };
    const text = decide('UV 打印', { brief }).command?.text;
    requireValue(JSON.stringify(text) === JSON.stringify({ text: '77', font: 'inter', color: [62, 62, 66],
      effect: commandEffect, effect_color: [192, 192, 197] }), 'REVIEW11_TEXT_EFFECT');
    for (const process of ['烫金', '激光雕刻图案']) {
      requireValue(decide(process, { brief }).fallback === 'TEXT_PROCESS_REQUIRES_SINGLE_COLOR',
        'REVIEW11_MONO_TEXT_EFFECT');
    }
  }
  return Object.freeze({ scope: 'synthetic-pure-module-contracts', legacyAreaProcesses: 5, addedAreaProcesses: 5,
    measuredCategoryProcessCases: 15, letteringPreserved: true, measuredGeometryPreserved: true,
    unknownAndDuplicateProcessesRefused: true, explicitProcessMismatchRefused: true,
    colorAndStyleConflictsRefused: true, explicitSevenColorGradientPreserved: true, textEffectsPreserved: true,
    databaseWrites: 0, networkCalls: 0, modelCalls: 0, aestheticAcceptance: false, productionAcceptance: false });
}
