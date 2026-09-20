# 健康检查与入口文件组件

新增session-review-health.py的RuntimeHealth和session-review-admission.py的Admission，分别实现Host的健康/停稳检查与入口读写接口。两者没有CLI，不自动获取授权；生产加载器仍须验真模块、manifest、状态读取、配置绑定和guard。

健康检查使用已验真linux-state.validate、固定模板/发布提交/schema、实际生效单元、主服务active以及6容器的精确ID/镜像/deployment和role标签、Running/OOM状态。HTTPS仅允许固定7条路径，连接本机127.0.0.1:443但使用staging.fcztcx.com的TLS证书校验和Host，不跟随重定向、不带凭据，15秒超时、64KiB读取上限。检查API/agent健康、consumer/store/platform的OIDC issuer、管理HTML及account在入口开放/关闭时分别为401/503。完成后重读状态与入口避免变化未察觉。

停稳检查要求状态stopped、pending为空、container/network资源为空且两数据库卷名称精确保持；主/恢复服务均inactive/failed、入口关闭。还查询该deployment标签的所有容器和网络，存在日志之外遗留资源也拒绝。仅检查现状，不删除任何资源。

入口组件只操作固定旧/新admission目录，使用已验真linux-admission.verify核对root目录、唯一open.json、444权限、精确内容、单硬链接及文件身份。读取当前入口时要求另一目录关闭；关闭操作可清理两个合法开放记录，但不删除未知/损坏文件。打开时要求另一目录关闭、guard再次通过且选定运行版本不变。444记录先在父目录独占写入/fsync，再以不覆盖目标的hardlink发布，移除本次暂存名后核对单链接并fsync目录。

hardlink发布后、移除暂存名前若进程中断，会留下nlink=2；验证器拒绝该状态，需要持锁核对后人工处理。不能将本次测试视为所有中断均可自动恢复，也不能据此断言应用读取入口的全部实现都以同样方式拒绝nlink=2。打开动作必须在已有健康/授权检查之后；源码没有模拟进程被杀的该时间点。无法确认的文件/链接不自动删除。

## 隔离验证

scripts/rehearse-session-health-admission.py 共17项Linux测试通过。使用当前公开清单验真的原始状态/入口验证代码，真实root文件、权限、hardlink、fsync与删除；HTTPS、Docker、systemctl和guard是合成实现，不是线上健康验收。

9项入口测试覆盖：开关/重复调用、只开新入口、旧入口仍开时拒绝新开但允许关闭两者、guard拒绝、未知文件保留、残缺记录、符号链接、发布前guard失效清理暂存名、额外硬链接拒绝。8项健康测试覆盖：开放/关闭就绪、错误发布版本、错镜像、OOM、错误登录域、重定向、日志已清但有遗留容器拒绝、入口HTTP状态不符。

固定Python镜像与既有无网络、无宿主挂载、只读根、无capabilities、内存/进程/tmpfs限制内运行。5份公开输入置于/work/src，执行python -I -B /work/src/rehearse-session-health-admission.py；容器已按ID和标签核对后清理。

后续须将两个组件接入真实Host，补齐主机状态的安全读取及跨用户执行协议，并与统一入口组合验证。当前没有将这两份源码传到服务器，没有修改线上入口、停服、调用审核或构建安装包；30/90天未上线。
