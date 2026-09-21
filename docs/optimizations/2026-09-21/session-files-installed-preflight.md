# 已授权文件就位与真实只读预检

用户明确允许104份公开文件传输、sudo写入三个新目录及只读预检，并要求重大优化和构建利用Git保留可追溯、可恢复版本。此长期规则已写入AGENTS.md；不改变安装包须单独批准的要求。

## Git与交付绑定

- 操作前代码基线：`b02109e8b3edb912e6c55a38dc2bd7e877fd5fa4`。
- 注解标签：`checkpoint/session-files-before-install-20260921`，固定上述基线。
- Git规则提交：`b791f7e1dd706ec9d18a5893d5dde01a7b4eb4e9`。
- 归档SHA256：`2ef97737d504d779a37d23fe2ea1ccfa59671254a6d12d48d65d3ae099dbe536`。
- 安装程序SHA256：`57503c5f87a6be283555ed234515d0db96d72f8d8fe2c24cc61968da5f6a6658`。
- 归档校验器SHA256：`3040ff7c230164f8b9a06159d1ce04f770cce0c58dbd0ee4125ff284513b433b`。

本地工作区在操作前干净。严格SSH主机密钥核验、引导源码摘要核验及逐文件读回后，服务器返回 `files-installed-not-activated`、files=104、serviceOperations=[]。三个新目录均已发布：

1. `/srv/ido-mobile-candidate-v1/management-session-review-20260920-v1`
2. `/srv/ido-mobile-candidate-v1/session-review-tools-20260920-v1`
3. `/srv/ido-mobile-candidate-v1/session-review-preflight-20260921-v1`

未运行deploy.py，未改systemd、当前入口、数据库数据、登录时效或服务配置，未调用审核或构建安装包。

## 真实预检结果

以root核对已安装预检文件的所有者、0444权限、单硬链接及固定SHA256后运行唯一`--check`。预检拒绝；在相同验真源码的只读诊断中，仅输出异常位置和8类整数聚合计数，没有输出秘密或订单详情。

文件/运行时绑定、状态和当前服务健康步骤已执行通过；在 `Database.verify_idle` 拒绝：

| 类别 | 计数 |
| --- | ---: |
| 图片任务 jobs | 0 |
| Agent任务 agent | 0 |
| 文本任务 text | 0 |
| 个人试穿 personal | 0 |
| 待处理支付 pendingPayments | 1 |
| 支付查询 queries | 0 |
| 退款 refunds | 0 |
| 退款指令 refundCommands | 0 |

这仅证明当时存在一条status=pending的支付记录，不推断其真假、是否用户正在付款或是否已经失效。完整预检未通过，后续审核快照步骤未到达，不得视为维护放行。没有取消、删除或改写该支付记录，也没有反复轮询等待。

## 恢复与下一步

Git标签恢复的是源码，不能撤销上述服务器文件写入。当前旧服务未切换，因此不需要回退运行版本。三个新目录保持未激活；若未来清理，须先核对其完整清单、无服务引用及本次归属，再按明确步骤处理，不能直接递归删除或重跑安装程序覆盖它们。数据库未迁移，无数据库回滚操作。

下一步应在受控只读诊断中确认这条pending支付的所属流程与时间，再使用原支付恢复/查询机制处理；不能将它强制标为失败来满足空闲门禁。需要真实支付服务调用或业务写入时另明确操作范围。业务空闲后再执行已验真只读预检；审核调用、停服切换、30/90天修改及0138升级仍不在本次文件就位授权内。

后续只读诊断已完成：9月12日支付宝历史记录，订单已取消、支付结果仍未确认，查单8/8次后dead_letter。具体证据与恢复限制见[pending-payment-readonly-diagnosis.md](./pending-payment-readonly-diagnosis.md)。未取消或删除支付，未重排任务，未调用渠道。
