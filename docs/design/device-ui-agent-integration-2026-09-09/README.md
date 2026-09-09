# 双 Agent 集成后的布局复核

延续[裸图标与弹层修复](../device-ui-round3-2026-09-09/README.md)，检查实际移动 TSX，网络边界仅返回本地合成数据并拒绝所有写入。下方图片中的积分、计价版本和空记录均为布局测试数据，不代表真实账号余额或服务开通。

63 个场景覆盖原六页与 AI 创作、AI 展示、服务关闭，包含 375–430 宽度、双倍字体及横屏。[检查结果](layout-matrix.json)。DOM 适配截图不能替代 Android / iOS 真机、系统键盘或原生动画验证。

![保留展示画布](after-studio.png)
![AI 创作工作区](after-agent-creative.png)
![服务未开放](after-agent-disabled.png)
![双倍字体](large-agent-disabled.png)
