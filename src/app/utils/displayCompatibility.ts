export type DisplaySubjectKind = "person" | "vehicle" | "device" | "sport" | "scene";

const PERSON_PRODUCT_PATTERN = /服装|T恤|长袖|睡衣|帽子|滑雪服|滑雪裤|半身裙|裙子|裤子|鞋履|鞋|鞋子|箱包|服装配饰|戒指|对戒|手链|项链|吊坠|耳饰|珠宝/;

export function getDisplaySubjectKind(productType: string): DisplaySubjectKind {
  if (/汽车配饰|车载|车品/.test(productType)) return "vehicle";
  if (/电子饰品|手机壳|耳机|表带|数据线|充电底座/.test(productType)) return "device";
  if (/滑雪板|运动装备/.test(productType)) return "sport";
  if (PERSON_PRODUCT_PATTERN.test(productType)) return "person";
  return "scene";
}

export function getDisplayModeLabel(productType: string): string {
  const kind = getDisplaySubjectKind(productType);
  if (kind === "person") return "虚拟试衣";
  if (kind === "vehicle") return "汽车搭配";
  if (kind === "device") return "数码搭配";
  if (kind === "sport") return "运动装备展示";
  return "场景展示";
}

export function getDisplaySubjectLabel(kind: DisplaySubjectKind): string {
  if (kind === "person") return "数字模特";
  if (kind === "vehicle") return "汽车主体";
  if (kind === "device") return "设备主体";
  if (kind === "sport") return "运动场景";
  return "展示场景";
}

export function getDisplaySlot(productType: string): string {
  if (/睡衣/.test(productType)) return "套装";
  if (/滑雪服|服装|T恤|长袖/.test(productType)) return "上装";
  if (/滑雪裤|裤子|半身裙|裙子/.test(productType)) return "下装";
  if (/滑雪头盔|帽子/.test(productType)) return "头部";
  if (/滑雪板/.test(productType)) return "滑雪板";
  if (/戒指|对戒/.test(productType)) return "手指";
  if (/手链|表带/.test(productType)) return "手腕";
  if (/项链|吊坠/.test(productType)) return "颈部";
  if (/耳饰/.test(productType)) return "耳部";
  if (/鞋履|鞋/.test(productType)) return "鞋履";
  if (/箱包/.test(productType)) return "箱包";
  if (/手机壳/.test(productType)) return "手机";
  if (/耳机/.test(productType)) return "耳机";
  return productType;
}

export function areDisplayProductsCompatible(leftType: string, rightType: string): boolean {
  return getDisplaySubjectKind(leftType) === getDisplaySubjectKind(rightType);
}

export function getDisplayScenes(kind: DisplaySubjectKind, hasSkiProduct: boolean): string[] {
  if (kind === "person" && hasSkiProduct) return ["雪场穿搭", "滑行动态", "装备特写", "雪山合影"];
  if (kind === "person") return ["上身效果", "通勤搭配", "生活方式", "户外穿搭"];
  if (kind === "vehicle") return ["车内搭配", "城市出行", "露营场景", "细节特写"];
  if (kind === "device") return ["桌面搭配", "通勤使用", "礼物展示", "细节特写"];
  if (kind === "sport") return ["雪场动态", "装备全景", "雪山合影", "细节特写"];
  return ["生活方式", "礼物展示", "户外场景", "细节特写"];
}

export function buildDisplayGenerationPrompt({
  kind,
  titles,
  subjectName,
  scene,
}: {
  kind: DisplaySubjectKind;
  titles: string;
  subjectName: string;
  scene: string;
}): string {
  if (kind === "person") {
    return `执行专业虚拟试衣：把${titles}准确穿戴或搭配到${subjectName}身上。第一张参考图是展示人物，后续参考图是每一件用户作品；保留人物身份、脸部、体型和姿态，严格保留每件作品的廓形、结构、颜色、纹样、材质与个性化细节，按照真实人体比例处理遮挡、褶皱、垂坠、反光和接触阴影。生成${scene}的全身数字化穿搭效果，不新增未选择的服装或饰品。`;
  }
  if (kind === "vehicle") {
    return `执行汽车配饰搭配：把${titles}自然、准确地安装或放置在${subjectName}中。第一张参考图是汽车主体，后续参考图是用户选择的汽车配饰；保持车型、车身或内饰结构不变，保留配饰的造型、材质、颜色和定制细节，符合真实尺寸、安装位置、透视与光影。生成${scene}效果，不加入人物服装或无关产品。`;
  }
  if (kind === "device") {
    return `执行数码配件搭配：把${titles}准确应用到${subjectName}。第一张参考图是设备或使用主体，后续参考图是用户作品；保持设备型号和结构可信，保留配件造型、材质、颜色和个性化细节，生成${scene}效果。`;
  }
  if (kind === "sport") {
    return `把${titles}作为真实运动装备放入${subjectName}，完整保留板型、结构、颜色、图案与定制细节，生成${scene}效果，比例、固定方式、接触关系和运动环境必须真实。`;
  }
  return `为${titles}生成真实、高级、完整可见的${scene}场景。保留每件作品的造型、颜色、材质和定制细节，并确保物品之间的比例与使用关系合理。`;
}
