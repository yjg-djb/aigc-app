# 第 11 轮商家管理网页：本地构建交付 v1

固定源码提交：`631f201c90eafcd9560931a756e0b5f4a7f4556c`。输入为已封存 sources-v1 包，未使用工作区未提交改动。

此包来自一次已成功完成的本地管理网页构建，**尚未部署、尚未进行浏览器交互验收，`rolloutReady=false`**。不是 APP 安装包，也不代表线上服务已切换或用户已批准发布。

## 构建及依赖证据

- 工具及本地构建报告已收录于提交 `56569ebb9382748cf78d496a60943493f093a402`，工具字节与实际构建版本一致。
- 实际执行工具：`ops/creation-review11-release-20261021/build-management-web.mjs`，SHA-256 `70f54b677aebf0b97e20ddb102186354fa4cfb1f9a5ee9b4813ccad5e8e24499`。
- 工具执行固定源码内的 `ops/designer-workspace/build-purchase-management.mjs`，SHA-256 `8bd01896f8b7afcee720f9736682126b0c353e01fc47dcf919d354d5a3407167`。
- Node `v24.19.0`、Vite `6.3.5`、Windows x64；实际转换 1746 个模块。
- 管理入口 10 个根包的锁定传递闭包为 **93 包、6565 文件**；安装文件与本地 pnpm CAS 文件逐一 SHA-512 核验，并核对锁定依赖关系。另 70 个可选包仅因锁中的 OS/CPU 条件不符而排除。
- 从已核验 CAS 复制至隔离依赖目录，仅建立锁定依赖链接。源码及隔离依赖均在构建前后核验。未运行 pnpm 安装或包生命周期脚本，未重新下载 registry tarball；本地缓存证据不能描述成重新联网验证。
- 51 个网页产物文件，加 `management-web-manifest.json` 共 52 文件。入口 JavaScript gzip 13241 B；首屏 JavaScript gzip 80093 B；首屏 CSS gzip 27815 B。固定源码预算检查通过。
- 构建工具 17 项合成回归测试、ESLint、Node 语法检查通过；合成测试与实际构建证据分别记录。未宣称全仓 TypeScript 检查通过。

## 文件

- `creation-review11-management-web-20261021-v1.tar.gz`：仅含 `web/` 下 52 个文件，不含 `node_modules` 或构建源码。
- `web-handoff.json`：交付文件、tar 成员、固定输入与工具的完整 bytes/SHA-256；`web-handoff.json` 自身不自引用哈希。
- `build-receipt.json`、`dependency-audit.json`、`local-management-web-build.json`、`build.log`：冻结构建的原始证据副本。

## 可复现封装与验收边界

tar 为按路径排序的 USTAR 普通文件，mode 0644、uid/gid/mtime 为 0、用户名和组名为空；gzip 文件名为空、mtime 为 0、压缩级别 9。使用标准 Python tarfile/gzip 在内存中独立生成两次并逐字节比对，再按网页 manifest 核验每个成员。封装未重新构建网页。

压缩包 SHA-256：`11dd74579cc84b0f0204a4fd9626ce8c17edcca650ab0c544b8528fa8a4f7172`；大小：272815 B。解包前需核对 `web-handoff.json` 中的完整哈希及成员清单；本目录不提供服务器切换命令。下一阶段仍需浏览器验收和独立的发布流程。

依赖隔离指本次专用目录中的文件和锁定链接；未宣称额外的操作系统级沙箱或禁止 Node 祖先目录模块查找。
