# 发布工具包（release-kit）v1

目的：每次服务器发布不再手写运行时推导（`derive-runtime.py`）。一次发布 = 一份参数文件 `release-spec.json`，由同一份通用推导代码生成该次的 `derive-runtime.py`。

## 用法

```
python ops/release-kit/make_derive.py ops/<发布目录>/release-spec.json ops/<发布目录>/derive-runtime.py
```

参数文件字段见 `make_derive.py` 开头；示例见 `reproductions/`（review29、30、31）。

- 换 API 镜像：`image` 与 `oldImage` 不同。
- 换管理后台网页：`webChange: true`；构建好的网页由导出脚本照旧封存，并设置 WEB / WEB_SOURCE / WEB_FILES / SOURCE。
- 增加 API 环境变量：`envAdd`；必须保持的现有值放在 `envRequire`。
- 上线记录里的说明字段放在 `recordFlags`；镜像、网页这些基础字段由工具自动填写。
- 什么都不变时，推导会拒绝（`REVIEW_NOTHING_CHANGES`）。

生成的文件对外提供的名字与以前手写的完全相同，所以切换脚本、运行模板、导出脚本和测试都不用改。

## 已验证

`test_kit.py`：用通用工具分别生成 review29（网页）、review30（网页）、review31（镜像），对同一份线上副本推导，产出的每个文件都与当时手写版本逐字节一致，清单哈希等于线上记录（8a44aa0f、84282148、172e56a4）。另外测试了拒绝情况和新增环境变量。

## 还没做（v2）

切换脚本（switch.py）、运行模板（run-template.py）、导出（prepare-switch.py）和测试，目前仍然从上一次发布复制后改名、按清单精确替换（见各发布目录的 `derivation/make_reviewNN.py`）。下一次需要服务器发布时，把这几份也改成读取同一份参数，并用 review30、31 的复现来验证。
