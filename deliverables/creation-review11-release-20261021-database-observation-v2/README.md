# 第11轮数据库观测 v2：修正状态所有权检查

v1返回DIRECTORY拒绝，源码复核发现状态目录/文件所有者判断不符原合同。v2只对固定状态目录和state.json按既有ecs-user精确UID/GID、0700/0600规则核验，其他路径仍要求root。不会对服务器执行chmod/chown。详情和截图记录在ops/creation-review11-release-20261021/observed-database-directory-refusal.json。

## 使用

1. 上传 `creation-review11-database-observation-v2.py` 到服务器 `/home/ecs-user/`，保留新文件名；大小75683字节，SHA-256 `09e65ccf5da0494da6fd800d0734ffefda665594ce2ccb4827eabd8c1739062c`。旧v1文件可以保留，无需重新上传网页包。
2. 在服务器Bash完整复制执行 `01只读核对数据库.txt`，不要在Windows PowerShell执行。
3. 返回结果。成功状态仍为 `creation-review11-database-observed`，`rolloutReady=false`仍属预期。

工具固定提交 `73a0c1212fc81812a5a0dcf4032a7886d3f3dd90`。输入、9143字节只读事务SQL、数据库身份、127条迁移、四张表catalog及26项状态计数均与v1相同。v2增加状态真实非root所有权、错误UID/GID、root持有状态、非root持有公开runtime及账户漂移等回归测试，见本轮验证报告。两个导出逐字节一致；实际封装模块已在Windows载入校验，但未执行其main或连接服务器。

本检查不改变数据库或服务。任何拒绝都应返回错误码，不通过更改线上状态权限消除。不把计数全零当作后台写入已停止或正式发布可用的证明。
