# 第11轮父基线核验 v2（维护修复后）

来源提交：`631f201c90eafcd9560931a756e0b5f4a7f4556c`。本包只准备检查，当前宿主结果尚未返回，`rolloutReady=false`。

## 执行方法

1. 将本目录 [creation-review11-host-baseline-v2.py](creation-review11-host-baseline-v2.py) 上传到服务器当前登录用户的主目录：`~/creation-review11-host-baseline-v2.py`。保持文件名与内容不变。该文件不含凭据、用户数据或私有运行配置。
2. 在当前 `ecs-user@ido-staging-app-01` Linux 终端，完整复制粘贴 [01只读核对线上基线.txt](01只读核对线上基线.txt) 中的命令。命令的 `$HOME` 由当前登录shell在sudo前展开；无需切换Windows PowerShell。
3. 返回最终JSON结果。不要再次运行已经成功的清理验收命令。

脚本33459字节，SHA-256：`869794f72ed545e39810392cbaefaebd99dbfde748bc82e1d5a408c3b56d0385`。短命令只读取上传文件一次，检查文件类型、单链接、大小、读取前后身份和固定摘要，然后执行同一份内存内容。缺文件返回`REVIEW11_UPLOADED_FILE_MISSING`；大小或摘要不符则停止，不执行不完整内容。旧v1压缩命令保留为历史产物，后续使用本包。

## 检查范围与结果

保留第10轮API、第9轮引擎、公开运行文件、静态网页与service/timer的原固定基线；另外核验修复后维护脚本的固定路径、root0400、单链接、父目录、127444字节及c13bd118…摘要。代码基线来自固定提交的公开候选产物，不从用户截图拼造。

命令会使用已有精确镜像启动3个一次性离线证明容器（禁止拉取、禁网、只读及受限权限），读取限定systemctl字段和本次boot的限定journal。它不执行维护入口、清理SQL、服务切换、镜像构建或付费调用，不输出环境配置或原始日志。

- `creation-review11-parent-baseline-confirmed`：代码/运行指纹匹配，并观察到当前清理执行的完整修复日志和成功退出状态。
- `creation-review11-parent-baseline-partial`：代码/运行指纹匹配，但当前执行日志或状态不足，不能称当前清理执行已观察确认；回传结果后继续分析。此状态退出码仍为0，表示收集完成，不能据退出码认定基线全部通过。
- `creation-review11-parent-baseline-refused`：固定条件不符或检查失败；输出限定错误码，先处理差异。

以上均不是第11轮完整发布准入。此前用户已通过一次手动清理验收，删除会话0条、观看历史0条；本命令不再次触发该动作，也不把日志观察当作新的手动验收或未来自然定时可靠性证明。

`expected-parent.json`固定期望值；`source-inventory.json`只统计提交源码；`preparation-handoff.json`记录本包实际文件摘要与来源。已独立验证同提交重复导出字节一致、旧父pins不变、封装常量与manifest一致，以及命令/Python语法；这些本地证据不替代服务器实际结果。
