# 本轮服务器时长补证（尚未执行）

原生测试已完成；本文件仅用于补精确阶段和积分账本，不是重新生成或重新上线。

将同目录这两个文件上传到阿里云终端的 `/home/ecs-user`：

- `native-creation-display-v1-server-timings.sql`
- `native-creation-display-v1-server-timings.sh`

随后执行：

```bash
cd /home/ecs-user
bash native-creation-display-v1-server-timings.sh
```

脚本只执行 `BEGIN READ ONLY` 内的查询，固定北京时间 2026-09-27 09:40:40–10:41:00 窗口。不会生成图片、重启、修改数据库、支付或上线。输出只含散列任务标识、状态、时间、模型名称和积分状态；无提示词、账号、凭据或图片链接。查询超时 5 秒，报错就保留结果，不修改数据库兜底。

输出用于关联本轮提交时间，窗口内其他用户的任务不能自动计入测试。`receipt_seconds` 包含传输、提供方处理、响应接收及记录写入，不是纯模型推理。缺失记录不等于 0 秒或允许重试。

提交 SHA-256：

- `native-creation-display-v1-server-timings.sql`: `964cbe8bff401c087b2ddf3e1d73fd97c5c49faeb986709be6857df0cc0b5623`
- `native-creation-display-v1-server-timings.sh`: `e25422c4d8ea80b27dedfe0a1446d9fbc6c0fb69452c37fcb8ecbbaa97ba7f75`
