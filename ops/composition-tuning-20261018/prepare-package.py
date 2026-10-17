"""Seal the composition tuning trial into one upload file plus operator commands. Local only; never connects anywhere.

  python ops/composition-tuning-20261018/prepare-package.py deliverables/composition-tuning-20261018-v1
"""
import base64
import gzip
import hashlib
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
NAME = "composition-tuning-20261018.py"


def sha(data): return hashlib.sha256(data).hexdigest()


def build() -> bytes:
    harness, cases = (HERE / "harness.py").read_bytes(), (HERE / "bundle.json").read_bytes()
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
            "# 零费用：核对服务器、运行目录、引擎镜像，并在断网容器里自检；确认密钥可读后立即清除，不发送、不调用任何模型。\n"
            "# 期望输出 status=composition-tuning-check-passed。"),
        "02启动质感调优.txt": command(digest, "launch", "# 只在 01 通过后执行一次。复用上一轮的图案，只测 AI 质感渲染：牛仔裤每条裤腿单独放大、滑雪服两种提示词、黑色T恤白色印花。\n"
            "# 上限 5 次出图（约 1.5 元），失败不重试。只生成对比图供人工判断，不改商品目录、数据库和线上配置，不构建 APP。\n"
            "# 期望输出 status=composition-tuning-launched；预计 5–15 分钟。"),
        "03查看进度.txt": command(digest, "status", "# 随时可执行，只读。完成时最后一行是 status=composition-tuning-finished，\n"
            "# 结果文件在 /home/ecs-user/composition-tuning-20261018-results.tar.gz（只含图片和结果数据，不含密钥）。"),
    }
    for name, text in files.items():
        (destination / name).write_bytes(text.encode())
    print({"file": NAME, "sha256": digest, "bytes": len(raw)})


if __name__ == "__main__":
    main()
