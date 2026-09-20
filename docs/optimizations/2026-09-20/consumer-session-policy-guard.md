# 30/90 天登录保持：离线配置校验

已批准的策略仍是消费者连续 30 天不使用才重新登录、持续使用最长 90 天。服务器尚未应用；本轮没有连接身份数据库、读取管理凭据、停止服务、创建管理员或发送管理 API 写请求。

新增 `ops/mobile-candidate/consumer-session-policy-guard.mjs`，读取既有已批准策略 JSON，提供两个纯离线入口：

- `prepareConsumerSessionPolicy(snapshot)`：核对原 300/600 秒基线及访问令牌 60 秒、刷新轮换开启、重复使用 0；生成只含两个 SSO 期限字段的 PUT 描述及快照摘要。
- `verifyConsumerSessionPolicyChange(before, after)`：核对所提供的前后快照，只有消费者域的两个期限发生预期改变才通过，并给出只恢复这两个字段的回退描述。存在额外变化时拒绝生成回退建议，避免覆盖其他维护动作。

快照必须包含完整的 consumer、master、ido-store、ido-platform 域表示及各自全部客户端表示，结构为 `[{ realm: realmRepresentation, clients: clientRepresentations }]`。采集器必须读完所有客户端分页，包含启用的 ido-mobile；校验器无法独立证明采集完整、在线新鲜度或调用者授权，不能将其摘要当成这些事项的证明。

除域及客户端列表顺序外，其余所提供的表示严格比较，包括回调地址、客户端秘密值及被排除域；输出只返回摘要与两个字段，不返回原表示或其中秘密值。独立用户记录、角色成员关系和会话记录不在此快照范围，仍需后续维护执行器另行验证。快照可能含敏感配置，后续执行器不能将原表示写入普通日志或未加密持久文件。检测到客户端会话/访问期限覆盖值，或 realm 的 clientSessionIdleTimeout/clientSessionMaxLifespan 显式值时要求单独核对，包括 0；没有擅自推断 0 的版本语义来放行。

返回值明确带 `onlineApplied:false`、`maintenanceAuthorized:false`。这不是可执行维护入口，没有 CLI、网络、数据库、Docker 或管理员恢复调用，也没有改造、重放历史支付宝注册维护脚本。下一步仍要准备当前运行版本绑定的维护执行器、排空/备份/隔离恢复演练、临时管理员撤销及同版本恢复验证，完成这些准备后才进入需要维护窗口确认的最后一步。

验证：新增策略检查 19 项，现有安全存储/凭据串行操作/访问续期恢复/会话生命周期 70 项，共 89 项全部通过。覆盖基线漂移、配置范围、覆盖值、漏改一个期限、误改其他域或客户端、输入不变及输出不含秘密。新增测试通过既有 test:candidate-tooling 注册到日常回归，避免被 Vitest 与 Node 测试运行器重复收集。

完整 test:candidate-tooling 55 项也全部通过，其中包含上述 19 项，不重复累计；变更脚本 ESLint 通过。

没有延长客户端本地凭据的寿命、增加 offline token、修改退出/撤销规则或构建安装包；本地校验不能替代真实跨日使用和 30/90 天服务端期限验收。
