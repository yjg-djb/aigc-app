# 6.3-EA 公网证书核验与启动凭据加密交接

2026-09-08，北京时间。接续 DZ `070fc0e`，用户指示继续下一步。本阶段取得当前公网TLS证据，补齐“可信输入→systemd密文”的交接工具；没有安装服务器凭据、创建主机密钥、启动候选或应用nginx配置。定时自动化仍暂停。

## 目前推进到哪一步

| 候选部署小阶段 | 当前状态 |
| --- | --- |
| 现有路由/配置与候选入口方案 | DZ已完成只读回执和本机nginx43项验证 |
| 当前公网证书 | EA实际握手通过，见下方日期/摘要 |
| 启动凭据加密交接 | EA代码完成，21项隔离Linux检查通过 |
| 目标凭据接收、候选CA安装与加密服务启动 | 下一项；目标255及真实材料尚未验收 |
| 远端主App联调和双平台安装 | 仍待完成 |

大规划仍在“本人双平台主App工程候选准备”，不是完成远端部署或真实商业闭环。不能用测试数量换算产品完成百分比。

## 已实际取得的公网证书

北京时间**09:42:24**，对固定域名443执行一次受验证TLS握手，没有HTTP业务请求：

- 域名与SAN均为 `staging.fcztcx.com`，连接IP `47.115.73.81`。
- TLS1.3 / TLS_AES_256_GCM_SHA384，通过本机系统信任库和域名校验。
- 颁发者 Let's Encrypt / YE2；有效期北京时间2026-08-24 14:16:56至**2026-11-22 14:16:55**，采集时约剩75.19天。
- 叶证书DER SHA256：`f272bb6dececa94db63064ff6b3cdb38d0783f988f8aafeaba8fb7d0305066cd`。

[实际握手回执](../../.tmp/verification-6.3-EA/public-tls.json)及公开叶证书保留于该证据目录。此结果证明采集时公网证书有效，不证明Certbot最近续期成功、下一次续期责任已确认，也不能把这张公网叶证书当成独立候选edge的CA。

## 新增加密交接工具

[linux-seal.py](../../ops/mobile-candidate/linux-seal.py)默认无访问预览。显式`--seal <executionId> <authorityPin>`只接受目标Linux主机`ido-staging-app-01`上的root，并拒绝终端直接输入；私密材料必须由可信进程通过管道提供，不应粘贴到聊天、Workbench命令、环境变量或仓库文件。

输入严格为`{format,executionId,runtime,tls}`，format为`ido-linux-seal-input-v1`。runtime沿用DN的四个独立密码schema，tls沿用DO的私钥/证书链/公开CA schema；执行ID必须一致，CA摘要通过独立公开参数绑定。工具复用现有密码检查及实际内存TLS握手，拒绝错key、错SAN、错pin和不足7天的叶证书；不会自己选择CA、生成密码或替换旧数据库身份。

处理顺序：

1. 校验参数/目标，进入独立mount和net命名空间；将固定`/var/lib/systemd`绑定为只读，禁止工具隐式初始化或替换主机密钥。
2. 逐级目录fd和nofollow检查已有root拥有、精确0400、单链接的`credential.secret`，保持句柄并在操作前后复核；工具本身不读取或输出其内容，加解密子进程使用它。
3. 非TTY输入至多49152字节，15秒内必须EOF；验证全部私密材料后，分别按`runtime`和`tls`名称执行固定`systemd-creds encrypt --with-key=host`。
4. 每份密文立即按相同名称回解到内存，逐字节核对原输入。只有两份全部成功且host-key复核通过才一次性输出密文包。

输出format为`ido-linux-sealed-bundle-v1`，包含两份密文、公开CA、独立pin和TLS公共报告，`deploymentReady=false`。密文的名字必须保持`runtime`/`tls`，分别对应已有unit中的`runtime.cred`/`tls.cred`。目前没有落盘安装器，工具不会写`/etc`、覆盖文件、安装unit、重载nginx或启动Docker。

systemd v255的host key必须为0400；读取到其他机器绑定时，它可能尝试删除原key，加密还可能创建新key，因此只检查stat后直接调用不足以保证不变。本工具用只读挂载使这种操作失败，并保留前后检查。[systemd v255实现](https://raw.githubusercontent.com/systemd/systemd/v255/src/shared/creds-util.c)

命令仅使用固定程序与最小环境，stdin/stdout是匿名memfd，stderr丢弃；每条命令10秒、父封装60秒，超时清理自有进程组。输出受内核文件大小限制且必须**小于65536字节**，恰好达到上限也拒绝，避免短写后正常退出被当成完整结果。没有shell拼接、明文临时文件或失败时交付半包。[凭据stdin/stdout与名称约束](https://raw.githubusercontent.com/systemd/systemd/v255/man/systemd-creds.xml)

在读取输入前禁用当前Python的dumpable、设置core limit为0和进程coredump_filter为0；实际exec已验证继承过滤值与大小限制。普通exec会重置dumpable，过滤不能保证抵御特权宿主转储、寄存器记录、交换区或内存取证。Python不可变对象也无法保证彻底擦除。本工具保证的是正常及受控异常输出/文件路径；真实材料执行仍要求受控主机及转储/交换策略，未更改任何全局内核配置。[Linux core语义](https://man7.org/linux/man-pages/man5/core.5.html)

## 已完成验证

[专项测试](../../tests/ops/test_mobile_candidate_linux_seal.py)在私有mount/net/uts及tmpfs中完成：**21项通过、无跳过**，实际systemd版本259.5。包含完整CLI、两种密文回解、错名称、篡改、错机器绑定不删key、缺key不生成、权限/硬链接/符号链接/替换拒绝、错TLS、输入边界、超时/输出上限、环境清理、第二份失败无半包、进程保护继承。全部材料为合成，未访问云主机；主机名改动仅发生在私有uts命名空间。

首次17项中输出满上限用例失败，修复短写判定后20项通过；独立审查补充进程保护后最终21项通过。各轮证据保留在`.tmp/verification-6.3-EA/`。Windows只验证入口前置检查，其余Linux专项跳过。三项仓库检查（架构、移动规约、网关运行锁）通过；未修改移动配置、原有运行模块或DW公开包。

## 下一项的具体输入与顺序

需要确定的公开输入是正式执行ID、独立候选CA的DER摘要和有效期、可信材料提供进程；主机已有密钥仅核对存在/权限/恢复责任，**不索取密钥内容**。这张公网证书的有效期无需再次截图。

下一项实现密文接收校验及无覆盖安装：将两份密文和公开CA分别绑定到现有unit/nginx拟定路径，再在目标systemd255验证实际`LoadCredentialEncrypted`、权限交接与服务启动。此前必须收口既有主机key的独立恢复安排、公共证书续期、错误日志策略、四镜像接收及候选运行目录。host-key密文不等于异地恢复备份，工具也不替代CA签发/轮换。

原50项WIP、固定分支、干净候选源码与旧镜像/运行包均保持原样。
