# API 专属证书续期配置与演练

1. 上传 `ido-api-renewal-20261111-v1.py` 到服务器 `/home/ecs-user/`。保留同目录此前已上传的 `ido-api-certificate-20261111-v1.py` 和 `ido-api-https-20261111-v1.py`，本脚本校验其摘要后仅复用检查函数，不重复申请/安装。
2. 完整粘贴 `01-configure.txt`。开始显示IDO_API_RENEWAL_TEST_STARTING；实际Certbot演练最多等待300秒。
3. 回传结尾输出。成功为 `api-renewal-configured-and-tested`。它仅代表指定证书模拟续期、hook重载和自动定时配置验收，业务验收仍另行进行。

本步骤使用测试CA模拟续期，保持生产证书及旧域续期配置不变；专属hook会平滑重载Nginx一次。结果、原配置和日志保存在root私有目录 `/var/lib/ido-api-renewal-20261111-v1/`。失败或超时不要重跑，应先检查日志及实际状态。没有数据库改动或APP构建。

本地9项验证通过，外部Certbot/systemd/HTTPS主流程使用明确测试替身；真实模拟续期需以上服务器执行结果。
