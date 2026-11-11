# API HTTPS 入口激活

1. 上传 `ido-api-https-20261111-v1.py` 到 `/home/ecs-user/`。
2. 在原服务器终端粘贴 `01-install.txt` 全文，长度与SHA校验通过后执行同一文件内容。
3. 回传最后输出。成功为 `https-entry-installed`，执行一次Nginx平滑重载并验证新旧入口。

此步骤保留已安装HTTP验证入口和所有旧站配置，新增HTTPS站点及尚未绑定的专属续期脚本。它不重新签发证书，不修改数据库，不构建APP。13项真实Linux/Nginx隔离测试通过，真实业务验收仍待进行。

成功后再通过官方Certbot reconfigure配置、演练本证书的续期加载。本次状态中的renewalConfigured=false为明确待办，不是完成续期。若失败，请回传输出；不要重跑历史部署或签发命令。

记录在服务器 `/var/lib/ido-api-https-20261111-v1/`。重载前失败只撤销本次新增文件；重载后失败保留现场并拒绝自动重跑，依据failure.json与原始before快照制定后续处理。
