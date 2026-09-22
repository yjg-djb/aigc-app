# 现有测试店铺接入管理账号

2026-09-22用户确认新入驻页面已显示，随后明确要求“先把那几个测试店铺接过来”。这是新的现有测试店铺接管指示，覆盖此前“不要擅自接管已有店铺”的默认边界；不是创建真实资质或无差别开放管理权限的授权。

当前store身份手机号19926587929（登录规范形式+8619926587929），Keycloak subject=077d967a-2aa1-4a5b-bc60-2f40357db25a；实际启用、首次改密动作0、OTP凭据1。未读密码、动态码种子或用户令牌。

在已部署onboarding-web-v2的实际健康检查后，只读核对现有五店：

| 店铺 | ID | 商品数 | 当前归属 | 管理账号数 |
|---|---|---:|---|---:|
| IDO device-test store - no fulfilment | 5ded09f5-226d-562c-b77d-de658aede406 | 1 | 既有consumer展示/测试身份 | 0 |
| IDO衣橱 | 2d8e1cdc-fec7-5e39-9a6e-73d3844a2de4 | 7 | 既有consumer展示/测试身份 | 0 |
| 雪线户外 · 体验店 | 2ac59846-e789-51cd-bbae-6a472829aacf | 5 | 无owner | 0 |
| 日常衣橱 · 体验店 | 2efaff24-4cd4-58a4-8401-06f2099347ff | 10 | 无owner | 0 |
| 微光首饰 · 体验店 | ef9c7b24-8ad4-5daf-8c13-2caa2333686a | 15 | 无owner | 0 |

五店均active。三家体验店的ID、商品分布和测试来源与scripts/experience-catalog/catalog-manifest.json及README一致（明确测试数据/不承诺真实发货）。三个已有account_domain=store的profile均无issuer/subject，是旧分享展示资料，不能改成用户登录身份。

当前schema0138的management_accounts每个独立身份唯一且只有一个store_id；management_store_can_access、店铺概览和入驻API均按该单店绑定检查。不能只批量改stores.owner_id就声称用户可以管理多店，也不能删除唯一约束、给店铺账号授予平台权限或擅自生成多个登录账号绕过。

已向用户提出一次范围/能力选择：先用当前账号接入日常衣橱推进交易闭环；或明确补同一账号管理三家体验店；或管理全部五家。等待该决定，不擅自选择绑定对象；尚无业务数据/权限修改。用户可以先不提交新入驻申请。

单店路径可使用现有正式管理账号登记能力（新建独立profile+management_accounts+审计），无需改店铺owner、商品或库存；需核对目标identity无冲突、目标店active和平台授权，并保留数据变更前备份/可审回执。多店路径需完整多店授权数据、服务端租户范围和必要店铺切换入口，不能仅改UI或数据库单项就称完成；是否进行该扩展以用户选择为准。无安装包构建授权。
