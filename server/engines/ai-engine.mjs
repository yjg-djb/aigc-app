export function createAiEngine({ generateAsset, guideProductDesign }) {
  return {
    guide(input) {
      return guideProductDesign(input);
    },
    generateProduct(input, userId) {
      return generateAsset(input, "product", userId);
    },
    generateScene(input, userId) {
      return generateAsset(input, "scene", userId);
    },
  };
}
