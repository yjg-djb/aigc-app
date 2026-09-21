# 定制购买真实私有资源只读检查通过

2026-09-21 19:02:44（北京时间），探测源码提交 `cbcb7333a`。实际执行源码SHA256 `b23e8bff10821a79d03d494c791c44ca636b1bd3da9dec32ca8d74e0f71cb25d`。

复用固定API镜像与已验真公开启动器，在原服务器创建临时非root容器，根文件系统只读、cap-drop=ALL、no-new-privileges、内存/进程数受限、关闭容器日志。通过原密封凭据读取器把启动帧经stdin传入，不把密码/密钥放到命令行、容器环境或日志，不向本机传输凭据。宿主持有Progress锁，前后校验运行状态和candidate-ready，临时容器退出清理；线上服务没有修改。

探测只调用既有OSS适配器preflight与消费者JWKS加载器，并在fetch层强制GET、无body、禁止重定向、限定超时。没有启动API、Agent或业务worker。

## 实际结果

- storagePolicy=true：bucketInfo、policyStatus、versioning三项GET通过适配器原有策略检查，包括目标/owner/region、private ACL、阻止公共访问、AES256加密及版本/复制限制。
- storageIdentity=true：按真实目标参数计算的身份与已绑定AGENT_APP_STORAGE_IDENTITY一致。
- consumerJwks=true：精确消费者issuer、audience、JWKS路径匹配；公钥集合至少包含一个可用验签公钥。
- 共4次GET，0次写入，0次审核请求；objectRead=false，realUserToken=false。

语法、ESLint及差异检查通过。没有放宽存储策略、修改云权限、延长审核时效、创建订单或构建安装包。

## 主线位置和限制

真实资源前置核验已完成；前一步真实加密备份副本迁移也已通过。下一项为完整0138服务启动演练及正式迁移维护方案。此次只证明当前凭据可读取私有存储策略与消费者公钥，不证明某张私有图可读取、订单副本可写、真实用户令牌可登录或店铺可下载已付款订单生产图。仍需相应业务验收，不能据此宣称整个APP已跑通。线上仍为0123。
