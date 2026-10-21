# 第11轮核验模板最小修复

工具来源提交：`4df62dc8bbf54b39ca21e5f4351a747ce0344080`。此次修复核验器本身的Docker模板字段`.Id`为`.ID`；上传位置不影响这项缺陷，不需要清理、移动或重新上传文件。

在当前Linux服务器终端，完整复制[01内存修正并只读核对](01内存修正并只读核对.txt)的内容执行。命令固定读取`/home/ecs-user/display-repair-20260923-v1/creation-review11-host-baseline-v2.py`，先校验原始33459字节及SHA，再在内存进行唯一一字符替换，校验修后全文SHA后执行同一份内存字节。原上传文件保持原样；同包的修正后Python文件只供审查，无需上传。

- 原SHA：`869794f72ed545e39810392cbaefaebd99dbfde748bc82e1d5a408c3b56d0385`。
- 修后SHA：`5f36e10b5fce2b677f9e3812d1bb89d9de9711af8effcac5ef6315a1cedbd5e5`，仍33459字节，仅偏移16182的d改为D。
- 原父probe/业务candidate提交仍为`631f201c90eafcd9560931a756e0b5f4a7f4556c`，ENGINE_PROBE及所有父pins保持；修复工具来源是本页开头的新提交，二者不可混称。完整产物清单见inspect-fix-manifest.json。

此命令继续完整基线核验，可能启动原流程的3个临时离线证明容器（精确已有镜像、禁拉取、禁网络、只读）。不更换服务、不改上传文件、不启动retention或重复清理、不部署第11轮。rolloutReady保持false。回传最后完整JSON；confirmed表示本包定义的当前父基线条件通过，partial仍有缺失证据，refused须按具体错误继续处理，均不等于允许发布。

本地验证：新工具13项聚焦Linux测试、既有基线40项回归通过；真实Docker无Health及有Health两类合成容器验证通过，均回收，精确报告见ops/creation-review11-release-20261021/local-inspect-format-regression.json。导出可重复且逐字节一致，原/修后AST只有INSPECT_FORMAT赋值不同；命令Python编译通过。Bash语法检查单独记录在接续文档。助手未连接服务器，线上效果待用户回传。

完整命令已通过Bash语法检查和独立审查。manifest中的serverFileWrites=0仅限定为本次内存修正不写回上传脚本或服务配置，不表示Docker临时证明容器不会产生宿主元数据。
