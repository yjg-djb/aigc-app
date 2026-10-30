"""Interactive, bounded SMS delivery probe. Phone stays in memory; no login/reset/registration calls.

Run explicitly with Python 3.10+ in a real terminal. One initial SMS request and at most one immediate
duplicate request; no retry after an ambiguous failure. The duplicate should be rejected before sending.
Only sanitized evidence is persisted. This does not prove APP behavior or complete SMS-code validity.
"""
import getpass
import json
import os
from pathlib import Path
import re
import secrets
import sys
import time
from datetime import datetime, timezone
import urllib.request
import urllib.error

BASE = 'https://staging.fcztcx.com/mobile-candidate/app-api/api/mobile-auth'
ERRORS = {'INVALID_REQUEST', 'SLOW_DOWN', 'TEMPORARILY_UNAVAILABLE', 'SMS_UNAVAILABLE'}

class ProbeError(Exception):
    pass

class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, request, fp, code, msg, headers, newurl):
        raise ProbeError('REDIRECT_REFUSED')

def normalize_phone(value):
    value = value.strip()
    if value.startswith('+86'): value = value[3:]
    if not re.fullmatch(r'1[3-9][0-9]{9}', value): raise ProbeError('INVALID_PHONE')
    return '+86' + value

def request(path, fields=None):
    # No configurable URL: a typo cannot send the entered phone to a different destination.
    if path not in ('/availability', '/sms'): raise ProbeError('ROUTE_REFUSED')
    payload = None if fields is None else json.dumps(fields, separators=(',', ':')).encode()
    headers = {'Accept':'application/json', 'Accept-Encoding':'identity', 'User-Agent':'IDO-authorized-sms-acceptance'}
    if payload is not None: headers['Content-Type'] = 'application/json'
    req = urllib.request.Request(BASE+path, data=payload, headers=headers, method='GET' if payload is None else 'POST')
    try:
        response = urllib.request.build_opener(NoRedirect()).open(req, timeout=15)
    except urllib.error.HTTPError as error:
        response = error
    except ProbeError: raise
    except Exception: raise ProbeError('TRANSPORT_OUTCOME_UNKNOWN_NO_RETRY') from None
    try:
        with response:
            raw = response.read(16385)
            if response.geturl() != BASE+path or len(raw) > 16384: raise ProbeError('RESPONSE_REFUSED_NO_RETRY')
            if not response.headers.get('Content-Type','').lower().startswith('application/json'): raise ProbeError('NON_JSON_NO_RETRY')
            if path == '/sms' and not re.search(r'(?:^|,)\s*no-store\s*(?:,|$)', response.headers.get('Cache-Control',''), re.I):
                raise ProbeError('CACHE_POLICY_REFUSED_NO_RETRY')
            body = json.loads(raw)
            if type(body) is not dict: raise ProbeError('RESPONSE_SHAPE_NO_RETRY')
            trace = response.headers.get('X-Trace-Id','')
            safe = {'status':response.code}
            if re.fullmatch(r'[A-Za-z0-9_-]{8,80}',trace): safe['requestId'] = trace
            if body.get('code') in ERRORS: safe['code'] = body['code']
            if response.headers.get('Retry-After') == '60': safe['retryAfterSeconds'] = 60
            return safe, body
    except ProbeError: raise
    except Exception: raise ProbeError('RESPONSE_OUTCOME_UNKNOWN_NO_RETRY') from None

def valid_challenge(body):
    return (set(body) == {'sms_challenge','expires_in','resend_after'}
            and isinstance(body.get('sms_challenge'),str) and re.fullmatch(r'[A-Za-z0-9_-]{43}',body['sms_challenge']) is not None
            and type(body.get('expires_in')) is int and body['expires_in'] == 300
            and type(body.get('resend_after')) is int and body['resend_after'] == 60)

def collect(phone_reader=getpass.getpass, answer_reader=input, send=request, clock=time.monotonic):
    report = dict(format='ido-sms-delivery-acceptance-v1',runId=secrets.token_hex(8),
        observedAtUtc=datetime.now(timezone.utc).isoformat(),origin=BASE,
        status='not-started',smsRequests=0,firstRequestAccepted=False,immediateRepeatRejected=None,
        deliveryConfirmed=False,signatureConfirmed=False,accountCreated=False,passwordChanged=False,
        registrationAccepted=False,appDeviceVerified=False,automaticRetries=0,carrierRegistrationVerifiedByTool=False)
    try:
        state, available = send('/availability')
        if state['status'] != 200 or available.get('password') is not True or available.get('sms') is not True:
            raise ProbeError('SMS_NOT_AVAILABLE')
        print('本步骤只检查真实收码和立即重复发送限制。正常情况下收到一条短信；异常情况下最多两条。')
        print('手机号只在终端输入，不会写入报告。不要输入验证码、密码或任何云密钥。')
        phone = normalize_phone(phone_reader('输入你本人控制、允许本次测试的手机号（输入不回显）：'))
        fields = dict(client_id='ido-mobile',login_hint=phone,sms_binding=secrets.token_urlsafe(32),purpose='login')
        started = clock()
        report['smsRequests'] += 1
        first, body = send('/sms',fields)
        report['firstRequest'] = first
        if first['status'] != 200:
            report['status'] = 'first-request-refused-no-retry'
            return report
        if not valid_challenge(body): raise ProbeError('CHALLENGE_CONTRACT_NO_RETRY')
        report.update(firstRequestAccepted=True,expiresInSeconds=300,resendAfterSeconds=60)
        # Do not store or display the challenge handle. Reuse the phone with a NEW binding to check phone-level quota.
        body.clear()
        if clock()-started >= 35:
            report['repeatCheck'] = 'skipped-first-response-too-slow'
        else:
            fields['sms_binding'] = secrets.token_urlsafe(32)
            report['smsRequests'] += 1
            second, duplicate = send('/sms',fields)
            report['immediateRepeat'] = second
            if clock()-started >= 60:
                report['repeatCheck'] = 'inconclusive-network-delay'
            else:
                report['immediateRepeatRejected'] = (second['status'] == 429 and second.get('code') == 'SLOW_DOWN'
                    and second.get('retryAfterSeconds') == 60 and duplicate.get('error') == 'slow_down')
            duplicate.clear()
        fields.clear(); phone = None
        print('发送检查已结束。请查看手机短信；如暂未到达，可稍等再回答，不要再次请求。')
        delivered = answer_reader('是否收到本次验证码短信？只输入 y（已收到）或 n（未收到）：').strip().lower()
        report['deliveryConfirmed'] = delivered == 'y'
        if report['deliveryConfirmed']:
            report['signatureConfirmed'] = answer_reader('短信签名是否为“深圳市丰创智拓科技”？输入 y 或 n：').strip().lower() == 'y'
        if report['deliveryConfirmed'] and report['signatureConfirmed'] and report['immediateRepeatRejected'] is True:
            report['status'] = 'delivery-and-immediate-repeat-check-passed'
        else:
            report['status'] = 'needs-review-no-retry'
        return report
    except ProbeError as error:
        report.update(status='stopped-no-retry',code=str(error))
        return report
    except (KeyboardInterrupt, EOFError):
        report.update(status='interrupted-outcome-unknown-no-retry')
        return report
    except Exception:
        report.update(status='stopped-no-retry',code='UNEXPECTED_ERROR_NO_RETRY')
        return report

def main():
    if len(sys.argv) != 1: raise SystemExit('不要把手机号或验证码放在命令参数中。')
    if not sys.stdin.isatty(): raise SystemExit('请在真实终端交互执行，不支持管道或后台运行。')
    os.umask(0o077)
    report = collect()
    raw = (json.dumps(report,ensure_ascii=False,indent=2)+'\n').encode()
    path = Path.cwd()/('ido-sms-delivery-'+report['runId']+'.json')
    try:
        fd = os.open(path,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600)
        with os.fdopen(fd,'wb') as stream: stream.write(raw)
    except OSError:
        print('报告文件未保存；下面仅显示已脱敏结果。')
    print(raw.decode())
    print('本步骤不代表验证码校验、注册登录或APP真机验收通过。')
    return 0 if report['status'] == 'delivery-and-immediate-repeat-check-passed' else 2

if __name__ == '__main__':
    raise SystemExit(main())
