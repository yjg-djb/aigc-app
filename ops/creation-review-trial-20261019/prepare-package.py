"""Seal the creation-review trial into one upload file plus operator commands. Local only; never connects anywhere.

  python ops/creation-review-trial-20261019/prepare-package.py deliverables/creation-review-trial-20261019-v1
"""
import base64
import gzip
import hashlib
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
NAME = "creation-review-trial-20261019.py"


def sha(data): return hashlib.sha256(data).hexdigest()


def build() -> bytes:
    harness = (HERE / "harness.py").read_bytes()
    assert b"\r" not in harness and b"PROVIDERS = None" in harness and b"TRANSPORT = None" in harness
    text = (HERE / "host-template.py").read_bytes().decode()
    for key, value in {"@@HARNESS_SHA@@": sha(harness), "@@HARNESS@@": base64.b64encode(gzip.compress(harness, mtime=0)).decode()}.items():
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
            "# 零费用：核对服务器、运行目录和新引擎镜像，只读取两次失败创作的需求，在断网容器里自检；确认密钥可读后立即清除，不发送、不调用任何模型。\n"
            "# 期望输出 status=creation-review-trial-check-passed。"),
        "02启动试跑.txt": command(digest, "launch", "# 只在 01 通过后执行一次。用新引擎镜像完整跑两次失败的创作（大猩猩正面数码直喷、草原牛羊左胸刺绣）。\n"
            "# 硬性上限 8 次出图、4 次审核（约 2–3 元），不额外重试。线上服务照常运行，不写业务数据库、不改线上配置，不构建 APP。\n"
            "# 期望输出 status=creation-review-trial-launched；预计 5–15 分钟。"),
        "03查看进度.txt": command(digest, "status", "# 随时可执行，只读。完成时最后一行是 status=creation-review-trial-finished，\n"
            "# 结果文件在 /home/ecs-user/creation-review-trial-20261019-results.tar.gz（只含图片和审核结论，不含密钥），下载后发我。"),
    }
    for name, text in files.items():
        (destination / name).write_bytes(text.encode())
    print({"file": NAME, "sha256": digest, "bytes": len(raw)})


if __name__ == "__main__":
    main()
