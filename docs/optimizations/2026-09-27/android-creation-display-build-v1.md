# 创作/展示修复后的安卓验收包

用户在已明确说明范围的请求后回复“允许”：本次仅构建一个最新安卓测试包，覆盖安装现有雷电模拟器并保留 App 数据，用于新服务上线后的 5–10 轮创作与展示流程测试。不包括 iOS，不自动创建失败重试云任务。

- 应用源码：`8b4cbee5a2d26c857f93b6a7360f417f3f8f3a0d`，与准备时 HEAD 的 `apps/mobile` 和共享客户端代码一致。
- 准备基线：`6a0f48f4084af07230c861c5a2e3302eded6674a`。
- 检查点：`checkpoint/android-creation-display-before-20260927-6a0f48f40`。
- 独立目录：`.tmp/android-creation-display-20260927-v1`。
- 上传清单：[android-creation-display-v1-upload-manifest.json](android-creation-display-v1-upload-manifest.json)，729 文件，12,527,032 字节，SHA-256 `317b85c978bda8664aa03cb9ada1270bed72473d5bb389dcf959769b682e4109`。
- 上传内容直接从固定 Git 对象提取，仅重定位既有共享手机号注册客户端导入；不上传后端、环境文件、凭据、spikes、隔离支付宝模块或编译日志。
- 沿用 EAS 21.5.0、Android `internal-release`、包名 `com.fcztcx.mobile`、现有远端签名和固定 staging API/OIDC 绑定；OTA disabled。
- 创建前保存独立 attempt，返回后保存 receipt；结果不明时只查询原任务，不再创建。

本地检查：移动架构和 staging 绑定通过；移动端 TypeScript 通过；创作/展示 4 个测试文件共 101 项通过；Expo introspection 与 Apple/Android autolinking 通过；Android Metro/Hermes 编译通过；实际 EAS 复制树与封存文件集合一致；最终离线 launcher check 通过。既有 OIDC adapter 526 行职责审查提醒保留。

环境问题已处理：PATH 中 pnpm 11.19.0 与仓库要求的 11.9.0 不匹配，未升级项目依赖，改为直接调用现有 Node 和依赖执行 package scripts 对应检查。导出生成的 `.expo/dev/logs/export.log` 已移至本次目录的 `export-expo-cache`，未加入上传清单。上述检查不代表新包原生验收完成。

云构建、产物摘要、签名核验、安装结果和逐轮测试待补充。雷电 Android 9 测试不替代 Android 10+ 真机或 iPhone 验收。保留旧包，覆盖安装不清空数据；Git 不恢复设备本地数据或服务器数据库。
