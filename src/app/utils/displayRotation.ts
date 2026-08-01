export type DisplayViewAngle = "front" | "side" | "back";

export const DISPLAY_VIEW_ANGLES: Array<{
  id: DisplayViewAngle;
  label: string;
  cameraDirection: string;
}> = [
  { id:"front", label:"正面", cameraDirection:"展示主体正对镜头，完整展示产品正面结构" },
  { id:"side", label:"侧面", cameraDirection:"展示主体向左自然旋转约 90 度，完整展示同一产品的侧面轮廓" },
  { id:"back", label:"背面", cameraDirection:"展示主体背对镜头，完整展示同一产品的背面结构" },
];

export function getDisplayAngleLabel(angle: DisplayViewAngle): string {
  return DISPLAY_VIEW_ANGLES.find(item => item.id === angle)?.label || "正面";
}

export function getNextDisplayAngle(angle: DisplayViewAngle): DisplayViewAngle {
  const currentIndex = DISPLAY_VIEW_ANGLES.findIndex(item => item.id === angle);
  return DISPLAY_VIEW_ANGLES[(currentIndex + 1) % DISPLAY_VIEW_ANGLES.length].id;
}

export function shouldShowDisplayRefreshScan(
  generatingAngles: DisplayViewAngle[],
): boolean {
  return generatingAngles.includes("front");
}

export function buildDisplayAnglePrompt({
  basePrompt,
  angle,
}: {
  basePrompt: string;
  angle: DisplayViewAngle;
}): string {
  const definition = DISPLAY_VIEW_ANGLES.find(item => item.id === angle) || DISPLAY_VIEW_ANGLES[0];
  return `${basePrompt} 这是同一展示主体、同一产品和同一套搭配的三视图系列。${definition.cameraDirection}；严格保持正面参考图中的主体身份与外观，以及产品版型、接缝、配色、材质、图案和配饰完全一致，只改变主体朝向与相机观察角度。使用相同背景、光线、焦段和构图比例，不添加或删除任何产品。`;
}
