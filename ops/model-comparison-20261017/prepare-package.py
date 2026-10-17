"""Seal the model comparison into one upload file plus operator commands. Local only; never connects anywhere.

  python ops/model-comparison-20261017/prepare-package.py deliverables/model-comparison-20261017-v1
"""
import base64
import gzip
import hashlib
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
NAME = "model-comparison-20261017-v2.py"


def sha(data): return hashlib.sha256(data).hexdigest()


def build() -> bytes:
    harness, cases = (HERE / "harness.py").read_bytes(), (HERE / "cases.json").read_bytes()
    assert b"\r" not in harness and b"TRANSPORT = None" in harness
    text = (HERE / "host-template.py").read_bytes().decode()
    for key, value in {"@@HARNESS_SHA@@": sha(harness), "@@CASES_SHA@@": sha(cases),
                       "@@HARNESS@@": base64.b64encode(gzip.compress(harness, mtime=0)).decode(),
                       "@@CASES@@": base64.b64encode(gzip.compress(cases, mtime=0)).decode()}.items():
        assert text.count(key) == 1, key
        text = text.replace(key, value)
    compile(text, NAME, "exec")
    return text.encode()


def command(digest: str, action: str, note: str) -> str:
    return (note + "\n"
        "sudo -n python3 -I -B -c \"import hashlib,sys;raw=open('/home/ecs-user/" + NAME + "','rb').read();"
        "assert hashlib.sha256(raw).hexdigest()=='" + digest + "','STOP: upload changed';"
        "sys.argv=['" + NAME + "','" + action + "'];exec(compile(raw,'" + NAME + "','exec'),{'__name__':'__main__','SOURCE':raw})\"\n")


def main() -> None:
    destination = Path(sys.argv[1])
    destination.mkdir(parents=True, exist_ok=False)
    raw = build(); digest = sha(raw)
    (destination / NAME).write_bytes(raw)
    files = {
        "01零成本自检.txt": command(digest, "check", "# 上传 " + NAME + " 到 /home/ecs-user/ 后执行。\n"
            "# 零费用：核对服务器、运行目录、引擎镜像，并在断网容器里自检测试程序；确认密钥可读后立即清除，不发送、不调用任何模型。\n"
            "# 期望输出 status=model-comparison-check-passed。"),
        "02启动付费测试.txt": command(digest, "launch", "# 只在 01 通过后执行一次。会在后台开始补测（B、C 两组模型 × 6 件商品的创作 + 展示）。\n"
            "# 每组上限：出图 24 次、检查 30 次；任何调用失败都不重试。不改线上服务、数据库和配置，不构建 APP。\n"
            "# 期望输出 status=model-comparison-launched；预计 30–60 分钟。"),
        "03查看进度.txt": command(digest, "status", "# 随时可执行，只读。完成时最后一行是 status=model-comparison-finished，\n"
            "# 结果文件在 /home/ecs-user/model-comparison-20261017-v2-results.tar.gz（只含图片和结果数据，不含密钥）。"),
    }
    for name, text in files.items():
        (destination / name).write_bytes(text.encode())
    print({"file": NAME, "sha256": digest, "bytes": len(raw)})


if __name__ == "__main__":
    main()
