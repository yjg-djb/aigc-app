# 独立 API 证书申请

1. 上传 `ido-api-certificate-20261111-v1.py` 到服务器 `/home/ecs-user/`。
2. 在现有服务器终端执行 `01-issue.txt` 全文。执行入口先校验文件长度与 SHA256。
3. 回传结尾输出。成功标志为 `IDO_API_CERTIFICATE_ISSUED_HTTPS_PENDING`；随后启用 HTTPS 并验证续期。

仅为 `api.fcztcx.com` 申请独立证书，复用现有 ACME 账户和专属 webroot。源码已通过 14 项 Linux 权限及 Certbot 2.9 参数解析检查；本地测试不代表实际签发成功。

脚本不调用旧证书续期、Nginx 安装器或服务重载。遇到 STOP 或签发失败，保留输出，不重复申请；先核对失败原因和是否已产生新证书。不要传递私钥。域名已解析不代表 HTTPS 或正式业务已验收。
