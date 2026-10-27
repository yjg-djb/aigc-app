/** Curated IDs identify immutable system assets. A card is offered only after server listing. */
export const studioModelPresets = [
  {
    "id": "77c6d66d-04e6-4739-9376-36d96e02ce4f",
    "title": "自然直发",
    "gender": "female",
    "key": "woman-natural"
  },
  {
    "id": "7a5466b8-31bd-4dc3-b175-d9c019a6bbc3",
    "title": "利落短发",
    "gender": "female",
    "key": "woman-bob"
  },
  {
    "id": "2081d03a-1c8c-47d5-9728-03ac162cde5b",
    "title": "清爽短发",
    "gender": "male",
    "key": "man-city"
  },
  {
    "id": "9b3196c4-8523-4b13-ac13-7ec1ddf15c3b",
    "title": "自然卷发",
    "gender": "male",
    "key": "man-curly"
  },
  {
    "id": "041ac550-aac7-41de-a7ab-749637d4193a",
    "title": "数字人模特 · 灰衣正面",
    "gender": "female",
    "key": "digital-model-gray"
  }
] as const;
export const studioModelThumbnails = {
  "77c6d66d-04e6-4739-9376-36d96e02ce4f": require("../../../assets/studio-presets/woman-natural.webp"),
  "7a5466b8-31bd-4dc3-b175-d9c019a6bbc3": require("../../../assets/studio-presets/woman-bob.webp"),
  "2081d03a-1c8c-47d5-9728-03ac162cde5b": require("../../../assets/studio-presets/man-city.webp"),
  "9b3196c4-8523-4b13-ac13-7ec1ddf15c3b": require("../../../assets/studio-presets/man-curly.webp"),
  // The default managed model (1.84 MB original); bundled like the others so its card never waits on the network.
  "041ac550-aac7-41de-a7ab-749637d4193a": require("../../../assets/studio-presets/digital-model-gray.webp"),
} as const;
export function systemModelGender(id: string): "female" | "male" | null {
  return studioModelPresets.find(item => item.id === id)?.gender ?? null;
}
export const studioScenePresets = [
 { id: "studio", title: "极简影棚", prompt: "自然光照下的极简灰色摄影棚", source: require("../../../assets/studio-presets/scene-studio.webp") },
 { id: "city", title: "城市街道", prompt: "柔和日光下的现代城市街道，浅色石材建筑与整洁人行道，人物全身入镜", source: require("../../../assets/studio-presets/scene-city.webp") },
 { id: "nature", title: "自然花园", prompt: "清晨自然光下的花园石径，远处草地与绿树，人物全身入镜", source: require("../../../assets/studio-presets/scene-nature.webp") },
] as const;
