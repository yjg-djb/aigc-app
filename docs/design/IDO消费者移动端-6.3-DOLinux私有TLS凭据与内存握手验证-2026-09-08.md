# 6.3-DO Linux私有TLS凭据与内存握手验证

日期：2026-09-08，北京时间。承接[DN密码读取](./IDO消费者移动端-6.3-DNLinux启动凭据输入与文件边界-2026-09-08.md)，本次完成监督器所需的另一类启动输入：私有TLS密钥和证书链。

**TLS材料校验已通过真实密码学握手；新增18项和DN回归18项在本地Linux全部通过。没有部署远端、开放端口或配置nginx信任，也不代表systemd解密和服务重启已通过。**

## 已实现的边界

`linux-credentials.py`的目录描述符读取逻辑扩展为两个固定文件：`runtime`最多4096字节，`tls`最多32768字节，位于同一受限systemd credential目录。路径不可从CLI/环境覆盖；目录权限、文件所有者、单硬链接、普通文件、无符号链接、读取前后身份及有界读取规则复用。原密码schema与角色帧保持一致，18项DN回归通过。

`linux-tls.py`只接受`ido-linux-tls-credentials-v1`、精确executionId、PKCS#8 `keyPem`、最多4张`certificatePem`证书链及单张`authorityPem`。未知字段、重复JSON键、重复证书、额外PEM内容、加密私钥容器和越限均拒绝。私钥由systemd credential解密后提供，模块不弹出口令输入，也不读取其他密钥来源。

**信任CA的DER SHA256必须从另行审定的公开配置传入。** 不能用同一TLS credential自己声明的CA作为无条件信任来源，不能自动以当前读到的CA摘要作为预期值。当前真实远端的私有CA、叶证书与相应nginx配置尚未选定/安装。

读取后的私钥与证书通过Linux匿名memfd交给标准库SSLContext；设置不继承、只读权限及禁止写入/增长/缩小的seals。路径仅为本进程的`/proc/self/fd/<fd>`，结束关闭描述符，不创建持久私钥文件。Python可变缓冲区在结束时擦除；不可变字符串、OpenSSL内部内存、交换区及宿主管理员仍属于信任边界，不宣称完全物理零残留。

真实客户端和服务端SSL对象用MemoryBIO交换握手数据，无socket或子进程。客户端只加载指定CA，开启链验证、严格X.509和主机名验证，关闭CN回退；还要求SAN中明确出现`staging.fcztcx.com`，不接受只有通配符的SAN。TLS最低1.2，握手轮数与交换字节有界。私钥不匹配、链/签名/用途/当前有效期或主机名错误均失败。[Python SSLContext与MemoryBIO](https://docs.python.org/3.12/library/ssl.html)、[Linux匿名文件接口](https://docs.python.org/3.12/library/os.html)。

叶证书至少剩余7天；该提前量是本次私有候选的启动规则，不表示整条证书链未来7天均不会过期。握手只验证当前链有效性，未做OCSP/CRL或实际公开证书续期。有效校验最多复用15分钟，生成stdin帧时再次检查叶证书时间；返回的报告是副本，修改它不能延长有效期。

默认CLI预览不读凭据。`--check <执行ID> <另行审定CA摘要>`先匹配目标Linux主机与实际ecs-user，再读固定tls文件；只打印公开摘要、协议和状态，不输出私钥。所有报告保持`deploymentReady=false`、`remoteVerified=false`、`nginxTrustConfigured=false`、`revocationChecked=false`。

## 本地真实验证

使用既有Windows Python/cryptography生成临时合成CA和证书，直接经stdin送入已有Ubuntu/Python3.14.4的独立挂载及网络命名空间。合成私钥不保存到工作区或日志；文件权限测试只在私有`/run` tmpfs中进行，结束前确认测试目录清理，命名空间结束后内存挂载释放。没有安装依赖、下载镜像或修改系统信任库。

新增18项TLS测试包括：

- RSA、ECDSA与中间证书链真实握手通过；错误私钥、错误SAN、仅CN、仅通配符、过期/未来/不足7天证书、仅客户端用途、弱密钥和不可信签发方被拒绝。
- 外置CA摘要先验拒绝，schema/执行ID/重复键/PEM边界，超时旧校验不能生成私钥帧。
- 禁止socket和SSLKEYLOGFILE写入、成功/失败后描述符无泄漏、memfd seal实际拒绝写入。
- 固定systemd凭据路径实际读取成功，公开可读权限被拒绝；预览、错误主机、错误绑定或替代文件名均不读凭据。

最终运行36项（TLS18＋DN18），无跳过。证据位于`.tmp/verification-6.3-DO/linux-verification.json`及stdout/stderr日志。TLS握手是实际SSL密码学处理，传输在本进程MemoryBIO中；没有实际网络端点或阿里云TLS验收。最终源码SHA逐文件记录，未重跑或累计此前根/移动/PG全量历史证据。

## 下一项与大规划

| 运行准备小阶段 | 当前结果 |
| --- | --- |
| 启动密码读取/角色stdin帧 | DN已完成，DO回归通过 |
| 私有TLS材料读取/验证 | DO已完成，本地18项新增通过 |
| 固定远端域名代理适配 | 待完成；现有`private-edge.ts`沿用仅回环`candidateTlsOrigin`，不能直接消费本次固定staging来源的帧。下一步显式增加受限远端适配，保留本地模式边界 |
| systemd凭据与进程监督 | 255版本已从用户回执确认；实际解密、启动次序、容器归属、健康等待及重启尚待实现/验收 |
| nginx入口 | 配置文件已定位；正文/include顺序、监听归属、候选路径和信任配置仍待核对 |
| 独立远端/双平台主App | 尚未部署、构建安装或设备验收 |

`edge_frame()`只生成给后续受限远端入口使用的stdin数据，不自行启动服务。当前没有把它当作现有本地代理已接通的证据；不会通过放开任意域名来复用本地验证工具。

本次不修改主程序TypeScript、依赖、移动配置、DF干净源码或DL固定镜像包。原50WIP和固定分支继续按字节/Git状态保护；旧staging、CB03、真实AI/交易/发布门禁不变。大规划仍在工程候选准备，9/12与9/18/9/21–25继续是条件检查点。自动接续到北京时间8:00汇总并暂停，等待用户指示。
