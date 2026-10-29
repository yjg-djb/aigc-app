"""Prepare the server-only configuration of the in-app sign-in (run once as root, interactively, before the switch).

Writes /etc/ido-mobile-native-auth/20261029-v1/api.json (the API's MOBILE_NATIVE_AUTH_CONFIG_PATH) and identity.json
(the login service's IDO_NATIVE_SECRETS), owned by the containers' user 1000:1000, mode 0400. The gateway and
accounts client secrets, the rate-key secret and the SMS digest pepper are generated here; the Aliyun AccessKey ID and
Secret are typed by the operator without echo. Nothing secret is printed, logged or written anywhere else. Refuses to
replace an existing directory: to redo it, move the directory away first (the switch refuses a mismatched pair).
"""
import base64
import getpass
import json
import os
import re
import secrets
import sys
from pathlib import Path

DIRECTORY = Path('/etc/ido-mobile-native-auth/20261029-v1')
OWNER = (1000, 1000)
# Not secrets: the reviewed SMS signature and template, and the consent the App shows.
SMS = dict(signName='深圳市丰创智拓科技', templateCode='SMS_339107724')
POLICY = dict(version='2026-10-29', termsUrl='https://www.fcztcx.com/terms.html', privacyUrl='https://www.fcztcx.com/privacy.html')
CLIENTS = dict(gatewayClientId='ido-native-gateway', mobileClientId='ido-mobile', accountsClientId='ido-native-accounts')


def fail(code):
    raise SystemExit(json.dumps(dict(status='native-auth-config-refused', code=code)))


def ask(prompt, pattern, reader=getpass.getpass):
    value = reader(prompt).strip()
    if not re.fullmatch(pattern, value): fail('INPUT_INVALID')
    return value


def documents(key_id, key_secret, random=secrets.token_bytes):
    gateway, accounts = base64.urlsafe_b64encode(random(32)).rstrip(b'=').decode(), base64.urlsafe_b64encode(random(32)).rstrip(b'=').decode()
    api = dict(CLIENTS, gatewaySecret=gateway, accountsSecret=accounts, quotaSecret=base64.b64encode(random(32)).decode(), policy=POLICY,
               sms=dict(SMS, keyId=key_id, secret=key_secret, pepper=base64.b64encode(random(32)).decode()))
    return api, dict(gatewaySecret=gateway, accountsSecret=accounts)


def write(path, value):
    raw = json.dumps(value, ensure_ascii=False, sort_keys=True).encode()
    descriptor = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o400)
    try: os.write(descriptor, raw); os.fsync(descriptor)
    finally: os.close(descriptor)
    os.chown(path, *OWNER)


def main(reader=getpass.getpass, directory=DIRECTORY):
    if os.geteuid() != 0: fail('ROOT_REQUIRED')
    if directory.exists() or directory.is_symlink(): fail('ALREADY_PREPARED')
    print('请输入专用于发送短信的阿里云 AccessKey（输入时不显示）。', file=sys.stderr)
    key_id = ask('AccessKey ID: ', r'[A-Za-z0-9]{8,128}', reader)
    key_secret = ask('AccessKey Secret: ', r'[\x21-\x7e]{16,256}', reader)
    api, identity = documents(key_id, key_secret)
    directory.parent.mkdir(mode=0o755, exist_ok=True)
    directory.mkdir(mode=0o700)
    try:
        write(directory / 'api.json', api); write(directory / 'identity.json', identity)
    finally:
        key_secret = None; api.clear(); identity.clear()
    os.chmod(directory, 0o755)  # Traversal only; both files stay 0400 for the containers' user.
    print(json.dumps(dict(status='native-auth-config-prepared', directory=str(directory), files=['api.json', 'identity.json'],
                          owner='1000:1000', mode='0400', smsTemplate=SMS['templateCode'], secretsPrinted=False)))


if __name__ == '__main__':
    main()
