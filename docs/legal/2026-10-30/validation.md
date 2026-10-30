# 本轮验证结果

日期：2026-10-30。此记录覆盖本轮源代码及本地文档，不代表上线、短信送达或APP真机验收。

## 身份显示名称修复

问题链路：原生手机号注册把手机号作为身份服务的 username；JWT 身份映射原先可将 `preferred_username` 直接用作 `displayName`；资料、社区等存储路径会将此值写入 `profiles.display_name`。因此存在将完整手机号自动用作昵称的路径，不能在隐私政策中直接承诺该情况不存在。

本轮在自动读取显示名称候选时排除纯电话号码形式（包含常见国家码、空格、括号及短横线），继续使用有效姓名/昵称或默认“用户”。不改变账号ID、手机号登录凭据、JWT签名/时效校验和业务权限；不修改APP布局。

验证命令（在仓库根目录，使用既有Node/Vitest，不安装依赖）：

```text
node node_modules/vitest/vitest.mjs run tests/unit/identityProfileClaims.test.ts tests/unit/identityProvider.test.ts tests/unit/identityJwtValidation.test.ts tests/unit/identityJwks.test.ts tests/unit/identityVerificationKey.test.ts tests/unit/management-identity.test.ts
```

结果：**6 个文件、137 项测试通过**。新增8项场景覆盖中国/国际及格式化手机号、多个名称字段重复手机号、选择下一个合法昵称、普通用户名保持、账号ID不变和邮箱与公开名称分离。

范围限制：这是自动身份映射的防护，不是全面扫描用户自己输入的所有文字，也不会自动清理已有数据库昵称。尚未部署；后续需要新的API镜像，不能把复用review18旧API镜像称为修复已上线。已有数据应先脱敏核对，不能未经核实批量改名。

## 协议网页

`build-preview.mjs` 仅生成本地审阅页，拒绝非draft清单，无安装/发布模式。用已安装的marked渲染，不修改项目依赖。

本地浏览器检查：两页分别在360、768、1440像素宽度检查；各页仅一个主标题、目录锚点有效、邮箱链接存在、整页无横向溢出，表格在自身区域横向滚动，审阅/待确认提示存在；无脚本、表单或iframe。截图已进行人工视觉检查。自动化原始结果和截图随交付包附带。

公开检查见 `public-observation.json`：官网说明200，新用户协议与APP隐私政策地址仍404；availability返回旧政策组合。本轮没有发布网站、发送短信、改动服务器或构建安装包。

## 原有工作保护

创建检查点分支 `codex/checkpoint-legal-sms-20261030-46d0ca07`；本轮只提交列明的协议文件、预览工具和身份显示名称修复/测试。工作前记录31个既有未提交文件的字节摘要，完成时比对，确保未覆盖微信支付等原有改动。

回退本轮源代码应审阅并反向应用本轮独立提交；不得用reset/clean清除共享工作区。由于本轮未做线上变更，不存在本轮已执行的服务器回退步骤。

## 后续：后台清理（2026-10-30）

提交 `ff682ca1c0861235b458be28259d156006143722`，检查点 `codex/checkpoint-auth-retention-20261030-a506e1af`。

本轮新增清理逻辑、API生命周期接线、数据库时钟一致性及测试。短信发码预算查询与写入改用数据库时钟；验证码消费与过期清理共用数据库过期判断，避免主机时间差导致清理和验证互相矛盾。登录限流拒绝超过清理保留窗口的新规则。

验证结果：

- PostgreSQL 16 Alpine，既有本机镜像 `sha256:7a396fd264a2067788b6551122b50f162bf6136312c7fc9d74381cb92c648382`，临时容器、内存数据卷、仅127.0.0.1端口；测试后容器已删除。执行ID `a06c03cb-9618-4523-850b-b345815cef0a`。
- `tests/integration/mobile-native-auth-postgres.test.ts`：11项通过、0跳过。其中8项新增，覆盖精确过期边界、保留有效记录、每表5000条限额及后续排空、跳过正在消费的行、跨API互斥、异常事务回滚、发码失败仍计限流、主机时钟偏差、运行时自动启动与停止。
- `tests/unit/mobile-auth-retention-worker.test.ts`：4项通过，覆盖无HTTP请求时运行、避免重叠、关闭等待、失败脱敏与延迟重试、另一实例持锁时不误报删除成功。
- `node --test tests/unit/mobile-sms-challenge.test.mjs tests/unit/mobile-native-gateway.test.mjs`：15项通过。
- 修改涉及的服务端与测试文件严格TypeScript检查通过；`server/bootstrap.mjs`语法检查通过。当前编译器需要命令行文件列表搭配 `--ignoreConfig`，第一次参数拒绝后已修正并完成检查。
- 两条移动端门禁脚本通过；已有SDK候选状态和文件规模警告仍存在，不把门禁通过等同原生发行验收。
- 本轮代码提交只包含8个文件。bootstrap只暂存7行新接线；移除这3处补丁后与原文件字节一致，其余30个旧改动文件摘要不变，微信支付未提交内容没有混入。

没有访问线上数据库、发送真实短信、调用付费AI或构建新安装包。清理代码尚未运行于线上，生产部署/首次清理/积压告警验证仍是下一步。
