# 来源与采用边界（2026-11-01）

以下为本次实际检索的官方原文。对条款作归纳，不复制其他平台的无限商业授权，不把供应商公开规则当成当前账号已核验的设置。

| 来源 | 对本稿的具体影响 |
| --- | --- |
| [个人信息保护法](https://www.cac.gov.cn/2021-08/20/c_1631050028355286.htm) 第13、17、19、21、23、24、28—31、44—50、55—56条 | 逐场景处理依据、最小范围、敏感信息及儿童规则、委托/对外提供、关闭个性化、便捷权利请求、删除及受限保留；影响评估不能由隐私政策替代 |
| [电子商务法](https://www.mofcom.gov.cn/zhrmghgdzswf/fg/art/2018/art_cc9187dd95cd40158552d78a610e8c29.html) 第24、31—34、38、49条 | 注销不得设不合理条件；商品服务与交易信息完成后至少3年；平台规则、消费者保护和合同成立；交易留存不能扩大为保留所有私人素材 |
| [消费者权益保护法](https://www.samr.gov.cn/zw/zfxxgk/fdzdgknr/fgs/art/2023/art_0a323e046fba43f0b6e9e977f1e8d5fc.html) 第24—26、29条及[实施条例](https://www.samr.gov.cn/zw/zfxxgk/fdzdgknr/bgt/art/2024/art_0aea188276a44f0baf940ab95ee00e0a.html) | 区分消费者定作与标准商品；无理由退货例外不排除质量责任；显著提醒重大条款；不扩大免责、不强制无关信息 |
| [网络交易平台规则监督管理办法](https://www.samr.gov.cn/zw/zfxxgk/fdzdgknr/fgs/art/2026/art_85b474fc5a08494bb60ca6a280b98d7d.html)，2026-02-01施行，第7—15条 | 首页持续规则入口、检索、征求意见、一般至少7日/重大情形至少15日公示、合理过渡，生效前3年历史版本可阅览下载；本次不可倒填生效日 |
| [人工智能生成合成内容标识办法](https://www.cac.gov.cn/2025-03/14/c_1743654684782215.htm) 及[官方解释](https://www.cac.gov.cn/2025-03/14/c_1743654685896173.htm) | 协议说明显式/隐式标识与传播义务；下载导出应保留标识。正文提出的规范要求不是对现有客户端与文件验收完成的声明 |
| [Apple：账号删除](https://developer.apple.com/help/app-review/guideline-reference/5-1-1-account-deletion/) 及[说明](https://developer.apple.com/support/offering-account-deletion-in-your-app/) | 应用内可发起，删除账号及不必保留的关联数据；仅停用或强制邮件处理不够，允许合理再认证及透明处理时间。现有入口和候选框架尚不能消除审核卡点 |
| [豆包模型服务协议](https://docs.volcengine.com/docs/ark/doubao-model-service-agreement?lang=en)，页面标示2026-09-23生效，第4.1条 | 公开协议将不训练规则与单独同意区分；不能因此推断当前账号没有额外授权。中文页本次获取超时，英文参数页面返回中文正文，已使用其结果核对；用户规则仍未定 |
| [豆包生视频模型规则及数据授权](https://docs.volcengine.com/docs/ark/doubao-video-generation-model-rules-and-data-authorization-agreement?lang=zh) | 不同模型/测试计划可能有不同规则，不能拿一个通用模型协议覆盖所有素材和服务；不得把该试用条款直接认定为当前生产账户合同 |
| [阿里云短信发送记录](https://help.aliyun.com/zh/sms/user-guide/query-messaging-records-1) 及[保存时间FAQ](https://help.aliyun.com/zh/document_detail/2679031.html) | 区分本地5分钟挑战与服务商3年发送明细；查询窗口不等于删除时间 |
| [阿里云内容安全FAQ](https://help.aliyun.com/zh/document_detail/274492.html) | 页面列有特定审核数据7日与直播/语音切片30分钟规则，不能将30分钟切片规则套用于本地图片上传，也不能保证所有副本都已删；需核对所用增强版接口和实际账号 |
| [Keycloak Admin REST API](https://www.keycloak.org/docs-api/26.7.5/rest-api/) | 精确用户ID读取、停用、logout、DELETE、复查。账号删除并不代替各业务库、对象存储和已签发令牌在本平台的访问约束 |

## 代码依据

- `server/auth/mobileSmsChallenge.ts`、`server/storage/postgres/mobile-sms-challenge-store.ts`、`mobile-native-quota.ts`、`mobile-auth-retention.ts`：验证码、限流及清理。
- `server/engines/identity-provider.ts`、`server/integrations/keycloak-native-accounts.ts`：身份映射、原生手机号账号；不能把注册账号查询复用于按手机号删除。
- `server/context/try-on-person-media.ts`、`server/storage/postgres/try-on-person-media-repository.ts`：24小时新使用有效期，不是全副本删除证据。
- `server/storage/postgres/viewing-history-schema.ts`、`content-recommendation-schema.ts`：90日历史与30日推荐会话维护；推荐会话使用有效期另为30分钟，不能混同保存期。
- `server/storage/postgres/saved-work-retention-schema.ts`：保存作品的保留钉住，不套用临时结果7日过期；存在不可变证据触发器，注销需要专用处理。
- `server/integrations/aliyun-image-safety.ts`：深圳内容安全与临时OSS上传。文件中的30分钟注释不足以证明供应商实际图片全副本删除。
- `apps/mobile/src/features/account/AccountRightsActions.tsx`、`useAccountRightsController.ts`：当前部分导出与撤销；未开放新注销申请。
- `server/storage/postgres/platform-supervision-repository.ts`：全局身份入口对执行中/已删除消费者的拒绝；域内写入、公开内容和令牌复活仍需整体验证。
- `config/mobile-sdk-registry.json`、`apps/mobile/app.config.mjs`：客户端组件和配置；最终签名包、供应商SDK设备字段仍需实际验收。

所有结论区分“源码能力”“已部署回执”“实际运行/真机验收”。相关摘要由 `source-evidence.json` 固定；未访问生产账号设置、未读取客户资料、未执行线上删除。
