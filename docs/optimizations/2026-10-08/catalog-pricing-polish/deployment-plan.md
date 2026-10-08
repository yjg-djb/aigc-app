# 体验商品零附加费：准备文件与执行边界

状态：候选文件已准备，尚未在线执行。真实 PostgreSQL 回归因本机测试数据库无法启动而未完成；当前可先只读核对，写入步骤须在该回归完成后执行。新 summary 接口部署另行准备，本文件不会替换服务代码或构建 APP。

## 文件

将仓库 `scripts/experience-catalog/initialize-customization-fee.py` **作为文件**上传至服务器 `/home/ecs-user/initialize-customization-fee.py`；不要把 Python 正文直接粘贴进 Bash。

- 源码提交 `2447507a99e7a52736e8c251ae1a5df4b1f486c7`
- 文件字节数 9707
- SHA-256 `26b62d63a67fbb5383e8699a9b48cfa1d0383101a60ada7970cdd40eb387c7c7`

在 `ido-staging-app-01` 终端整段执行只读核对：

```bash
cd /home/ecs-user &&
printf '%s  %s\n' '26b62d63a67fbb5383e8699a9b48cfa1d0383101a60ada7970cdd40eb387c7c7' 'initialize-customization-fee.py' | sha256sum --check - &&
sudo -n python3 -I -B /home/ecs-user/initialize-customization-fee.py
```

预期 `status=zero-fee-inspected`，`testProducts=30`，并显示缺规则及保留现有规则的数量。没有 `--apply` 时不写数据。

## 写入候选（数据库回归完成后）

```bash
cd /home/ecs-user &&
printf '%s  %s\n' '26b62d63a67fbb5383e8699a9b48cfa1d0383101a60ada7970cdd40eb387c7c7' 'initialize-customization-fee.py' | sha256sum --check - &&
sudo -n python3 -I -B /home/ecs-user/initialize-customization-fee.py --apply
```

仅处理固定 30 个体验商品 ID/store/SKU，核对内部测试目录标识、无商家绑定/审核记录、CNY、可售可定制。已有任何 commerce_rules（含关闭/未知规则）都不覆盖。先保存 before 备份，再以锁定快照一致性检查和单事务写入缺失规则，并更新报价版本；商品/规格原价、运费、订单、库存均不修改。不会因为未付款订单阻断此独立商品规则操作，也不会关闭或处理订单。

完成应看到 `zero-fee-initialized`，`basePricesChanged=0`、`paymentCalls=0`。备份目录 `/var/backups/ido-zero-customization-20261008-v1` 为 root 私有，文件 `before.json`、`after.json`、`receipt.json` 不需要贴到聊天。保存最终简短回执即可。

若报错或响应中断，先核对状态，勿删除备份后盲目重跑；脚本会拒绝重用已存在的备份目录。若全部规则已写入，再次只读核对会显示 missingRules=0。回退原则见同目录 README；不能用 Git 回退数据库。
