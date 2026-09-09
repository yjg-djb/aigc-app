export const copy = {
  title: "支付宝实物订单测试", lead: "登录测试账号，选择已有订单，确认金额后调起支付宝。",
  setup: "联调准备", loginMissing: "独立登录回调尚未登记，暂不能登录。", merchantMissing: "测试商户或付款授权尚未就绪，暂不能付款。",
  nativeMissing: "当前包未包含支付宝原生模块，需要重新构建。", ready: "配置已装配；仍需完成设备、钱包和服务端联调验收。",
  account: "测试账号", signIn: "登录 / 切换账号", verify: "重新验证账号", signOut: "退出账号", clear: "清除本机登录", signedOut: "尚未验证账号",
  busy: "正在处理，请稍候…", orders: "我的订单", refresh: "重新读取订单", more: "加载更多订单", empty: "当前账号没有可读取的订单。请先在 App 中创建实物订单。",
  back: "返回订单列表", check: "读取服务端结果", observe: "继续查询", pause: "暂停查询", retry: "沿用原支付意图重试",
  consent: "我已阅读支付宝支付服务隐私说明，同意本次测试调用支付宝 SDK。", privacy: "查看支付宝隐私说明", privacyError: "暂时无法打开隐私说明，请稍后重试。",
  pay: "确认金额并用支付宝付款", noConsent: "调起支付宝前请阅读并同意支付服务隐私说明。", authority: "金额与支付状态来自服务端。返回 App 后会重新查询，页面不会根据钱包回调直接显示到账。",
  unavailable: "支付入口尚未开放。可以先验证登录和订单读取。", cancelled: "订单已取消", footer: "独立测试 App · 实物商品支付 · 未完成上线验收",
};
