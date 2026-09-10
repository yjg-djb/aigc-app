import { agentWorkspaceCopy as copy } from "../../shared/messages/agentWorkspace.ts";

export type CreativeCanvasAttributes = {
  material: string; tone: string; accent: string; size: string; engraving: string; position: string;
};

/** Text requirements only: bundled reference images are never represented as uploaded assets. */
export function creativeCanvasConstraints(attributes: CreativeCanvasAttributes, referenceTitle: string): readonly string[] {
  const constraints = (["material", "tone", "accent", "size"] as const)
    .flatMap(key => attributes[key].trim() ? [`${copy.attributeLabels[key]}：${attributes[key].trim()}`] : []);
  if (attributes.engraving.trim()) {
    constraints.push(`${copy.attributeLabels.engraving}：${attributes.engraving.trim()}`);
  }
  if (attributes.position.trim()) constraints.push(`${copy.attributeLabels.position}：${attributes.position.trim()}`);
  if (referenceTitle.trim()) constraints.push(`${copy.textReference}：${referenceTitle.trim()}`);
  return Object.freeze(constraints);
}
