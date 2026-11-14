"""Render two fixed systemd units for review. Never install, enable or start them."""
import importlib.util
import json
from pathlib import Path
import sys

SPEC = importlib.util.spec_from_file_location("ido_service_runtime", Path(__file__).with_name("linux-runtime.py"))
RUNTIME = importlib.util.module_from_spec(SPEC); SPEC.loader.exec_module(RUNTIME)
MAIN = "ido-mobile-candidate-v1.service"
RECOVERY = "ido-mobile-candidate-v1-recovery.service"
RUNNER = "/usr/bin/python3 -I -B /srv/ido-mobile-candidate-v1/creation-display-20261111-v1/runtime/linux-runner.py"


def render(identifier, pin):
    RUNTIME.identifier(identifier); RUNTIME.digest(pin)
    # No StateDirectory= auto-chown. Provision and verify the fixed 0700 directory
    # separately so ownership drift cannot be silently repaired before our checks.
    common = """User=ecs-user
UMask=0077
WorkingDirectory=/
Environment=PATH=/usr/sbin:/usr/bin:/sbin:/bin LANG=C LC_ALL=C
NoNewPrivileges=yes
ProtectSystem=strict
ProtectHome=yes
PrivateTmp=yes
PrivateMounts=yes
ReadWritePaths=/var/lib/ido-mobile-candidate-v1
RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6
LimitCORE=0
StandardOutput=journal
StandardError=null
"""
    recover_command = RUNNER + " --recover " + identifier + " " + pin
    # Recovery has no Restart= loop; each invocation is locked and time bounded.
    # Do not let the manager's default burst limit suppress required cleanup.
    recovery = "[Unit]\nDescription=IDO candidate recorded-resource recovery\nStartLimitIntervalSec=0\nAfter=docker.service\nRequires=docker.service\nBefore=" + MAIN + "\n\n[Service]\nType=oneshot\n" + common + \
        "ExecStart=" + recover_command + "\nTimeoutStartSec=240\nTimeoutStopSec=30\n"
    main = "[Unit]\nDescription=IDO candidate supervised runtime\nAfter=docker.service " + RECOVERY + \
        "\nRequires=docker.service " + RECOVERY + "\nOnFailure=" + RECOVERY + \
        "\nStartLimitIntervalSec=300\nStartLimitBurst=3\n\n[Service]\nType=notify\nNotifyAccess=main\n" + common + \
        "LoadCredentialEncrypted=runtime:/etc/ido-mobile-candidate-v1/runtime.cred\n" + \
        "LoadCredentialEncrypted=tls:/etc/ido-mobile-candidate-v1/tls.cred\n" + \
        "LoadCredentialEncrypted=ai:/etc/ido-mobile-candidate-v1/ai.cred\n" + \
        "ExecStart=" + RUNNER + " --run " + identifier + " " + pin + "\nExecStopPost=" + recover_command + \
        "\nRestart=on-failure\nRestartSec=5\nTimeoutStartSec=600\nTimeoutStopSec=240\nWatchdogSec=300\n" + \
        "KillMode=mixed\nKillSignal=SIGTERM\nSendSIGKILL=yes\n\n[Install]\nWantedBy=multi-user.target\n"
    return {MAIN: main, RECOVERY: recovery}


def main(args=None):
    args = sys.argv[1:] if args is None else args
    if not args:
        print(json.dumps({"status": "preview", "unitsInstalled": False, "servicesStarted": False, "deploymentReady": False}))
        return 0
    if len(args) != 3 or args[0] != "--render": raise ValueError("SERVICE_INVOCATION_INVALID")
    print(json.dumps({"status": "unit-review-only", "units": render(args[1], args[2]), "deploymentReady": False}))
    return 0


if __name__ == "__main__":
    try: sys.exit(main())
    except Exception:
        print(json.dumps({"status": "unit-render-failed", "code": "SERVICE_INVOCATION_FAILED", "deploymentReady": False}))
        sys.exit(1)
