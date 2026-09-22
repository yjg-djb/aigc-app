#!/bin/sh
# Final target selection and retained model bytes only. No credential/provider access.
set -eu
sudo systemctl show ido-mobile-candidate-v1.service ido-mobile-candidate-v1-recovery.service \
  --property=ActiveState,FragmentPath,DropInPaths,ExecStart,NeedDaemonReload --no-pager
sudo sha256sum \
  /srv/ido-mobile-candidate-v1/phone-login-20260922-v1/ai-deployment-manifest.json \
  /srv/ido-mobile-candidate-v1/phone-login-20260922-v1/runtime/linux-runtime-template.json \
  /srv/ido-mobile-candidate-v1/phone-login-20260922-v1/operations/ai-digital-model-v1.png
