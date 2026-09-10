export const createStudioOverlays = {
  dismissKeyboard: "收起键盘，返回创作",
  angles: { front: "正面", back: "背面", left: "左侧", right: "右侧" },
  angleOptions: "产品视角",
  angleToggle: (angle: string) => `切换产品视角，当前${angle}`,
  closeAngles: "收起产品视角",
  missingAngle: (angle: string) => `${angle}素材待补，当前为正面参考`,
  designer: {
    title: "修改设计师备注", field: "名称或备注", hint: "仅修改本次创作中的显示名称",
    cancel: "取消", save: "保存", input: "设计师名称或备注",
  },
  privacy: {
    pickerDescription: "选择人物与展示环境",
    title: "使用本人照片", description: "照片上传暂未开放，可先使用系统模特。",
    guardTitle: "明确同意后才可继续", guardBody: "选择照片后可随时删除，未确认前不会上传。",
    consent: "我已阅读并同意", choose: "选择照片", remove: "删除已选照片", useSystem: "使用系统模特",
    close: "关闭本人照片说明", unavailable: "照片选择暂未开放", noPhoto: "尚未选择照片",
  },
  products: { close: "关闭展示商品浮卡", view: (title: string) => `查看${title}的商品操作`, unavailable: "尚未选择展示商品" },
} as const;
