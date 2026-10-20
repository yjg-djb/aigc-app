/**
 * Typeset text for a store-measured area zone (2026-10-20): text, numbers and names are set by the engine in a licensed
 * face, never drawn by the image model (a "two staggered 7s" design came back with an 8). The designer brief names the
 * exact text ("文字：…") and optionally a face ("字体：…"), a colour ("文字颜色：…") and an effect ("文字效果：…"); code
 * maps those words to the engine's closed contract (CompositionText in app/schemas/composition.py).
 */
export const TEXT_MAX_CHARACTERS = 24;

/** Faces installed in the engine (composition/fonts), by the label the designer chooses from. */
export const TEXT_FONTS: Readonly<Record<string, { readonly id: string; readonly latinOnly: boolean }>> = Object.freeze({
  "现代无衬线": { id: "inter", latinOnly: true },
  "运动窄体": { id: "oswald", latinOnly: true },
  "海报标题体": { id: "bebas-neue", latinOnly: true },
  "潮流中文体": { id: "smiley-sans", latinOnly: false },
});

type Rgb = readonly [number, number, number];
// Longer names first so "深灰" wins over "灰" and "酒红" over "红".
const COLOURS: readonly (readonly [string, Rgb])[] = Object.freeze(([
  ["墨蓝", [24, 40, 72]], ["藏青", [24, 36, 70]], ["深蓝", [22, 44, 100]], ["天蓝", [110, 175, 230]], ["浅蓝", [150, 195, 235]],
  ["宝蓝", [20, 70, 190]], ["深灰", [62, 62, 66]], ["炭灰", [54, 54, 58]], ["浅灰", [192, 192, 197]], ["银灰", [176, 178, 184]],
  ["米白", [240, 232, 215]], ["奶油", [244, 234, 210]], ["象牙", [246, 240, 225]], ["酒红", [120, 20, 42]], ["朱红", [222, 62, 40]],
  ["大红", [210, 28, 36]], ["玫红", [215, 40, 110]], ["粉红", [242, 160, 185]], ["墨绿", [26, 70, 50]], ["军绿", [80, 92, 52]],
  ["荧光绿", [150, 240, 60]], ["荧光黄", [230, 250, 40]], ["柠檬黄", [250, 225, 50]], ["金色", [205, 165, 70]], ["银色", [196, 198, 204]],
  ["咖啡", [100, 66, 42]], ["卡其", [190, 165, 120]], ["曜黑", [22, 22, 24]],
  ["黑", [24, 24, 26]], ["白", [246, 246, 246]], ["灰", [128, 128, 132]], ["红", [205, 32, 40]], ["橙", [240, 130, 30]],
  ["黄", [245, 200, 40]], ["绿", [40, 140, 72]], ["青", [30, 160, 160]], ["蓝", [32, 92, 200]], ["紫", [118, 60, 170]],
  ["粉", [242, 160, 185]], ["棕", [110, 70, 42]], ["褐", [110, 70, 42]], ["金", [205, 165, 70]], ["银", [196, 198, 204]],
] as const).slice().sort((a, b) => b[0].length - a[0].length).map(entry => Object.freeze(entry) as readonly [string, Rgb]));

export function colourOf(words: string | null | undefined): Rgb | null {
  if (!words) return null;
  return COLOURS.find(([name]) => words.includes(name))?.[1] ?? null;
}

export interface CompositionText {
  readonly text: string;
  readonly font: string;
  readonly color: Rgb;
  readonly effect: "none" | "offset" | "outline";
  readonly effect_color?: Rgb;
}

const DEFAULT_INK: Rgb = Object.freeze([34, 34, 38] as const);
const QUOTES = /^["'“”‘’「」『』《》]+|["'“”‘’「」『』《》]+$/gu;

/** The engine's text command, or why the brief's text cannot be typeset (then generation keeps the drawn path). */
export function textCommand(lines: { readonly text: string; readonly font: string | null; readonly color: string | null; readonly effect: string | null })
  : CompositionText | { readonly fallback: string } {
  const text = lines.text.replace(QUOTES, "").trim();
  if (!text || [...text].some(ch => ch.charCodeAt(0) < 32 || ch.charCodeAt(0) === 127)) return { fallback: "TEXT_INVALID" };
  if ([...text].length > TEXT_MAX_CHARACTERS) return { fallback: "TEXT_TOO_LONG" };
  const latin = /^[\x20-\x7e]+$/u.test(text);
  const chosen = lines.font ? TEXT_FONTS[lines.font.trim()] : undefined;
  // Only smiley-sans has Chinese; a Latin-only face never gets a character it would refuse.
  const font = chosen && (latin || !chosen.latinOnly) ? chosen.id : latin ? "inter" : "smiley-sans";
  const effectWords = lines.effect ?? "";
  const effect = /重影|错位|叠影|投影/u.test(effectWords) ? "offset" : /描边|勾边|外框/u.test(effectWords) ? "outline" : "none";
  const second = effect === "none" ? null : colourOf(effectWords.replace(/重影|错位|叠影|投影|描边|勾边|外框/gu, ""));
  return Object.freeze({ text, font, color: colourOf(lines.color) ?? DEFAULT_INK, effect, ...(second ? { effect_color: second } : {}) });
}
