# 协议事实核对记录

核对日期：2026-10-30。代码基线为 `claude/mainline-unification` 的 `46d0ca074`；保留原有未提交微信支付改动。文件摘要另存 `source-evidence.json`。以下“代码存在”不等于已做线上、真机或供应商合同验收。

## 事实与证据

| 结论 | 直接依据 | 不能推导出的结论 |
| --- | --- | --- |
| review18短信服务端已部署；现用隐私链接仍是官网说明 | `ops/creation-review18-release-20261029/observed-switch-live.json`；公开 availability | 短信报备完成、真实手机收码成功、新 APP 已打包 |
| 官网隐私200、用户协议404 | 本轮独立 HTTPS GET | 404已修复、协议已生效 |
| OTP5分钟及消耗/失效删除，手机号/网络HMAC限流 | `server/auth/mobileSmsChallenge.ts`、`server/storage/postgres/mobile-sms-challenge-store.ts`、`mobile-native-quota.ts` | 过期5分钟后所有数据库记录已物理删除 |
| 当前已发布review18维护只清推荐会话30天、浏览历史90天 | `ops/creation-review18-release-20261029/database.py`、`retention.py` | mobile_auth已有定时清理、备份也按同一期限删除 |
| 手机短信由API调用阿里云SendSms | `server/integrations/aliyun-registration-sms.ts`、`native-auth-config.py` | 使用手机端号码认证SDK、读取短信收件箱 |
| APP配置声明照片选择，关闭相机/麦克风；无Expo OTA | `apps/mobile/app.config.mjs` | 最终二进制的全部权限或SDK行为已经实机确认 |
| 账号偏好有个性化推荐/统计开关 | `apps/mobile/src/features/account/AccountWriteSections.tsx` | 开关变化已逐项真机验收、统计绝对匿名 |
| 手机号登录名可能成为公开昵称 | `keycloak-native-accounts.ts` 使用手机号username；`identity-provider.ts` 原逻辑回退到preferred_username；多个repository将displayName写入profiles | 已证实有用户被他人看到手机号、修复已上线或已有数据已清理 |
| APP权利区域是状态读取，缺新建导出/注销申请入口 | `apps/mobile/src/features/account/AccountRightsSection.tsx` | 已实现完整一键注销；客服邮箱已测试收件 |
| 本人照片保存了用途、单独授权版本、过期/撤回状态 | `server/context/try-on-person-media.ts`、`server/orchestration/try-on-person-media-service.ts`、`server/storage/postgres/try-on-person-media-repository.ts` | 使用失效即全部副本删除、本人照片无敏感信息 |
| 本人照片使用期限配置为24小时 | `server/candidates/try-on-configuration.ts` 的 `personalRetentionMs:86400000` | 审核临时副本、备份和生成作品也在24小时物理删除 |
| 保存作品与临时内容不同 | `server/storage/postgres/saved-work-retention-schema.ts` | 所有作品7天后消失 |
| 线上继承模板Direct Ark已启用、Aliyun Green深圳审核 | `.claude-tmp/live-runtime-review17/template.json` 中仅读取非秘密白名单；review18派生代码未改变该组配置 | 通用支持代码中的OpenAI/Tencent也是当前已启用；供应商无额外数据授权 |
| 微信支付未启用，支付宝仅内部候选 | 用户指示、`config/mobile-sdk-registry.json`、`apps/mobile/app.config.mjs` | 正式支付已验收、隐私文案等于支付开通 |

## 正文起草的法律依据

这是基于现有实现的审阅材料，不是对平台全业务法律合规的保证。重要权利没有使用“全部免责”“最终解释权”“定制一律不退”等条款替代实际义务。

- [个人信息保护法](https://www.cac.gov.cn/2021-08/20/c_1631050028355286.htm)：具体目的、必要范围、告知与同意、保存期限、受托处理/向独立处理者提供、敏感与儿童信息、用户权利等。
- [民法典](https://www.beijing.gov.cn/zhengce/zhengcefagui/202006/t20200602_1913330.html)：格式条款提示说明与合同责任。
- [消费者权益保护法](https://www.samr.gov.cn/zw/zfxxgk/fdzdgknr/fgs/art/2023/art_0a323e046fba43f0b6e9e977f1e8d5fc.html)及[实施条例](https://www.samr.gov.cn/zw/zfxxgk/fdzdgknr/bgt/art/2024/art_0aea188276a44f0baf940ab95ee00e0a.html)：退换货、定制作例外的告知确认、不排除法定售后。
- [电子商务法](https://www.mofcom.gov.cn/zhrmghgdzswf/fg/art/2018/art_cc9187dd95cd40158552d78a610e8c29.html)：经营者信息、订单、规则变更和法定交易信息保存。
- [生成式人工智能服务管理暂行办法](https://www.cac.gov.cn/2023-07/13/c_1690898327029107.htm)、[人工智能生成合成内容标识办法](https://www.cac.gov.cn/2025-03/14/c_1743654684782215.htm)：用户输入及使用记录、未成年人保护和生成内容标识；仍需按具体服务适用性核查。

## 供应商资料和未确认部分

- [豆包大模型服务协议](https://docs.volcengine.com/docs/ark/doubao-model-service-agreement?lang=zh)，页面载明2026-09-23生效。第四条说明默认不将客户输入输出用于基础模型训练，但另行数据授权或参与协作奖励计划存在例外。**不能由这份公开协议推定本平台账号从未选过例外，也不能拿Codex/Claude编程工具的数据条款替代APP实际AI接口条款。**
- [火山引擎隐私政策](https://docs.volcengine.com/docs/legal-agreements/volcano-engines-privacy-policy?lang=zh)与模型服务协议一起核对；平台客户数据与访问供应商官网的个人信息不是同一范围。
- [阿里云隐私承诺](https://security.aliyun.com/trust-center/privacy)、[阿里云产品服务协议](https://terms.aliyun.com/legal-agreement/terms/suit_bu1_ali_cloud/suit_bu1_ali_cloud201802281451_77479.html)仅作通用背景，仍须实际账号合同、短信/内容安全产品条款；不能将阿里云自己APP的隐私政策称为本APP短信SDK政策。
- [支付宝SDK隐私说明](https://opendocs.alipay.com/common/02kiq3)为现有代码引用；本轮网页读取器不能提取其正文。未据此编造IMEI、OAID、MAC等实际采集字段，待最终SDK版本核验。

## 用户已给出的资料与决定

- 客服/投诉/隐私邮箱：`17570010408@163.com`（用户明确提供）。没有授权本轮向此邮箱发送邮件。
- 素材训练：用户明确选择“暂不确定，先保留这项发布确认”。没有将这项答复当成允许训练或批准“不训练”的决定。
- V1.0与2026-10-30是本轮提出的拟定版本、日期；实际发布若延后必须调整，不将拟定日冒充真实上线日。

## 继续开发后的证据补充

- 清理补丁 `ff682ca1c0861235b458be28259d156006143722`：`server/storage/postgres/mobile-auth-retention.ts`、`server/orchestration/mobile-auth-retention-worker.ts`，由API启动/关闭流程管理。11项本机真实PostgreSQL测试、4项调度单元测试、15项既有短信登录测试通过。**不是线上已清理的证据。**
- [阿里云短信发送记录说明](https://help.aliyun.com/zh/sms/user-guide/query-messaging-records-1)及[发送常见问题](https://help.aliyun.com/zh/sms/user-guide/message-delivery-faq)，2026-10-30核对：发送明细保存3年；API查询窗口30天不能当成保留期限。不能将本地验证码删除等同供应商发送明细删除。
- [阿里云内容安全产品功能FAQ](https://help.aliyun.com/zh/document_detail/274492.html)提到部分审核数据保留7天，并支持将证据转存OSS。此页面不能单独证明本项目使用的增强版接口、临时上传对象和自有OSS副本全部按7天删除；仍须核实具体版本、账号和转存设置。正文没有据此添加“所有图片7天内删除”的承诺。
- 火山公开模型协议的默认规则已核对；实际账号是否另行同意数据授权或参与协作奖励计划没有证据，用户的素材训练规则仍待确认。
