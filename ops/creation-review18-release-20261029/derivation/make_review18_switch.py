"""Derive the creation-review-18 switch, its entry, sealing and tests from creation-review-17's, re-pointed at the
live creation-review-17 runtime. Differences: the web is unchanged (the switch's web plumbing carries the login-service
plugin instead); the store sign-in step is replaced by the in-app sign-in steps (native.py: preflight, prepare before
the stop, verify before opening); the package adds the nginx and server-configuration steps. Only explicit
replacements; nothing is renamed blindly except this release's own names. derive-runtime.py is written directly
(its derivation is new; see its docstring) and identity.py is creation-review-17's, copied unchanged (only its
container/psql/backup functions are used)."""
from pathlib import Path
import shutil

OPS = Path(r'C:\Users\pp\Documents\Codex\ido-claude-full-20261013\ops')
R17, DST = OPS / 'creation-review17-release-20261029', OPS / 'creation-review18-release-20261029'
R17_MANIFEST = '8b7a5bd8db43c96cc702d8940287b1524f742d0cd7d79df7a399d006d29abaed'
R17_ARCHIVE, R18_ARCHIVE = '3fdd1435bd78490992a529c4a9e2dc5182adb67443195570b5a47c237af1d271', 'c05390a5c90f6a7ff3be0cc56a51153c1d45b83ba88e2898bbf9eb934f785322'


def renamed(name):
    t = (R17 / name).read_text(encoding='utf-8').replace('\r\n', '\n')
    for a, b in (('creation-review17-release-20261029', 'creation-review18-release-20261029'), ('creation-review17-images-20261029', 'creation-review18-images-20261029'),
                 ('creation-review17-switch-20261029', 'creation-review18-switch-20261029'), ('creation-review17-20261029', 'creation-review18-20261029'),
                 ('creation-review17', 'creation-review18'), ('CREATION_REVIEW17', 'CREATION_REVIEW18'), ('creation-review-17', 'creation-review-18'),
                 ('review17', 'review18'), ('REVIEW17', 'REVIEW18')):
        t = t.replace(a, b)
    return t


def make(name, pairs, text=None):
    t = renamed(name) if text is None else text
    for a, b in pairs:
        assert t.count(a) == 1, (name, a[:140], t.count(a)); t = t.replace(a, b)
    (DST / name).write_text(t, encoding='utf-8', newline='\n')
    return t


def block(text, start, end):
    assert text.count(start) == 1 and text.count(end) >= 1, (start[:60], end[:60])
    i = text.index(start); j = text.index(end, i)
    return text[i:j]


shutil.copyfile(R17 / 'identity.py', DST / 'identity.py')
make('database.py', [])
for name in ('viewing-history-install.sql', 'viewing-history-catalog.sql', 'viewing-history-catalog.json'):
    shutil.copyfile(R17 / name, DST / name)
make('retention.py', [
('''"""Hand the daily retention (recommendation sessions 30 days, viewing history 90 days) from the creation-review-16
runtime to this runtime.

The creation-review-16 timer only prunes while that runtime is live, so after a switch it must be replaced,
never left silently failing. Rollback disables ours and re-enables the verified creation-review-16 timer.''',
 '''"""Hand the daily retention (recommendation sessions 30 days, viewing history 90 days) from the creation-review-17
runtime to this runtime.

The creation-review-17 timer only prunes while that runtime is live, so after a switch it must be replaced,
never left silently failing. Rollback disables ours and re-enables the verified creation-review-17 timer.'''),
("PREVIOUS = 'ido-creation-review16-retention-' + ID", "PREVIOUS = 'ido-creation-review17-retention-' + ID"),
("""    # Exactly the units the 2026-10-28 creation-review-16 switch installed (ops/creation-review16-release-20261028/retention.py own()).
    # Its maintenance.py (that switch's sealed run.py) is checked by mode only, as for the earlier timers.
    runner = host.previous_folder/'maintenance.py'
    service, timer = units(PREVIOUS, 'IDO recommendation session and viewing history retention (creation-review-16 runtime)', runner, 'prune-creation-review16', host.C.PRIVATE)""",
 """    # Exactly the units the 2026-10-29 creation-review-17 switch installed (ops/creation-review17-release-20261029/retention.py own()).
    # Its maintenance.py (that switch's sealed run.py) is checked by mode only, as for the earlier timers.
    runner = host.previous_folder/'maintenance.py'
    service, timer = units(PREVIOUS, 'IDO recommendation session and viewing history retention (creation-review-17 runtime)', runner, 'prune-creation-review17', host.C.PRIVATE)"""),
# Earlier attempts of this release (2026-10-30): v2 installed our units, then failed before opening and was restored,
# leaving them disabled. A retry may replace exactly those units; anything else is still refused.
("NAME = 'ido-creation-review18-retention-' + ID\n", "NAME = 'ido-creation-review18-retention-' + ID\n"
 "EARLIER = ('creation-review18-switch-20261029-v1', 'creation-review18-switch-20261029-v2', 'creation-review18-switch-20261029-v3')\n"),
("""def own(host):
    runner = host.folder/'maintenance.py'""", """def own(host, folder=None):
    runner = (folder or host.folder)/'maintenance.py'"""),
("""    for path in own(host): require(not path.exists() and not path.is_symlink(), 'MAINLINE_AI_RETENTION_ALREADY_INSTALLED')
    return True""", """    stale = leftover(host)
    for path in own(host):
        if stale and path.parent == ROOT: continue
        require(not path.exists() and not path.is_symlink(), 'MAINLINE_AI_RETENTION_ALREADY_INSTALLED')
    return True


def leftover(host):
    \"\"\"None, or the earlier attempt of this release whose exact units are installed, disabled and inactive, and which
    failed and was restored (failure.json and recovered-old.json, no complete.json). Its runner stays in its folder.\"\"\"
    unit_paths = (ROOT/(NAME+'.service'), ROOT/(NAME+'.timer'))
    if not any(p.exists() or p.is_symlink() for p in unit_paths): return None
    for attempt in EARLIER:
        folder = host.C.PRIVATE/attempt
        if not folder.is_dir() or folder.is_symlink(): continue
        try: verify_files(host, {p: v for p, v in own(host, folder).items() if p in unit_paths})
        except (ValueError, OSError): continue
        require(unit_state(host, NAME) == (b'disabled', b'inactive') and (folder/'failure.json').is_file() and (folder/'recovered-old.json').is_file()
                and not (folder/'complete.json').exists() and not (folder/'complete.json').is_symlink(), 'MAINLINE_AI_RETENTION_ALREADY_INSTALLED')
        return attempt
    raise ValueError('MAINLINE_AI_RETENTION_ALREADY_INSTALLED')"""),
("""    host.guard(); check_takeover(host)
    for path, (raw, mode) in own(host).items(): host.C.write_new(path, raw, mode)""",
 """    host.guard(); check_takeover(host)
    stale = leftover(host)
    if stale:
        host.record('retention-leftover-replaced', dict(attempt=stale, units=[NAME+'.service', NAME+'.timer']))
        for path in (ROOT/(NAME+'.service'), ROOT/(NAME+'.timer')): path.unlink()
        host.systemctl('daemon-reload')
    for path, (raw, mode) in own(host).items(): host.C.write_new(path, raw, mode)"""),
])

REVIEW17_COMPLETE = f"""# Exactly creation-review-17 switch.py complete_record('after'), as written on the host 2026-10-29.
PREVIOUS_COMPLETE = dict(runtime='after', manifestSha256='{R17_MANIFEST}',
    servicesHealthy=True, admissionOpen=True, managementDomainFixLive=True, managementConsoleUxLive=True, mainlineLive=True,
    mainlineWebLive=True, mainlineAiLive=True, compositionLive=True, photosFixLive=True, creationReviewLive=True,
    creationReview3Live=True, creationReview4Live=True, creationReview5Live=True, creationReview6Live=True,
    creationReview7Live=True, creationReview8Live=True, creationReview9Live=True, creationReview10Live=True,
    creationReview12Live=True, creationReview13Live=True, creationReview14Live=True, creationReview15Live=True,
    creationReview16Live=True, creationReview17Live=True, viewingHistoryLive=True, retentionOwner='creation-review17', schemaChanges=0,
    automaticDatabaseRestore=False, mobileBuilds=0, paymentTested=False)"""

# ---------------- switch.py ----------------
t = renamed('switch.py')
make('switch.py', [
(block(t, '"""One service switch:', 'import json'), '''"""One service switch: live creation-review-17 runtime -> creation-review-18 runtime: the in-app sign-in (new API
image and configuration, the login-service plugin and its setup, the edge forwarding nginx's client address to the API;
the management web, engine and edge routes unchanged).

Uses the pinned owner/unit/state-transition algorithms of the 2026-10-08 feed switch, as the 2026-10-14
management-link, management-ux and mainline switches did.
No change of the app migration ledger, database restore, payment or mobile build; the image was built and proven
beforehand. The viewing-history side table installed by creation-review-10 must be present with its exact catalog.
Encrypted backups (app and login-service databases) with isolated restore rehearsals precede any change or stop; then
the mobile_auth schema is installed (native.py). The login service reconciles its consumer realm itself on start (the
plugin); the switch reads it back and probes the sign-in route before opening. Failure restores the old runtime once and
keeps the schema and realm settings (the old runtime ignores both).
"""
'''),
("PREVIOUS = 'creation-review16-switch-20261028-v1'", "PREVIOUS = 'creation-review17-switch-20261029-v1'"),
# v2: the v1 attempt (2026-10-30) claimed its folder and failed safely before the stop (NATIVE_AUTH_SCHEMA_UNCONFIRMED).
# v3: v2 (2026-10-30) probed the sign-in route before opening (503 from the closed edge) and was safely restored.
# v4: v3 stopped in its first check (MAINLINE_AI_RETENTION_ALREADY_INSTALLED: v2's disabled units), nothing changed.
("FOLDER = 'creation-review18-switch-20261029-v1'", "FOLDER = 'creation-review18-switch-20261029-v4'"),
("IDENTITY = None  # identity.py: the login service's store sign-in settings.\n", "NATIVE = None  # native.py: the in-app sign-in steps.\n"),
(block(t, "# Exactly creation-review-16 switch.py complete_record('after')", "\n\n\ndef require("), REVIEW17_COMPLETE),
("webChanged=True, webSourceCommit=D.SOURCE, edgeRoutesChanged=False,", "webChanged=False, webSourceCommit=D.SOURCE, edgeRoutesChanged=False, edgeClientAddress=True,"),
("                creationReview16Live=True, creationReview17Live=(key == 'after'), viewingHistoryLive=True,\n"
 "                retentionOwner='creation-review18' if key == 'after' else 'creation-review16',",
 "                creationReview16Live=True, creationReview17Live=True, creationReview18Live=(key == 'after'), viewingHistoryLive=True,\n"
 "                retentionOwner='creation-review18' if key == 'after' else 'creation-review17',"),
("            IDENTITY.preflight(self)\n", "            NATIVE.preflight(self)\n"),
# The sign-in route is probed right after opening (the closed edge passes only /api/health*), with the other new routes.
("                self.viewing_history_health()\n", "                self.viewing_history_health()\n                self.native.update(NATIVE.route_health(self))\n"),
("""                require(DATABASE.viewing_status(self) is True, 'MAINLINE_VIEWING_HISTORY_REQUIRED')
            gate = self.gates[key]""", """                require(DATABASE.viewing_status(self) is True, 'MAINLINE_VIEWING_HISTORY_REQUIRED')
                self.native = NATIVE.verify(self)
            gate = self.gates[key]"""),
("                phase = 'store-sign-in'\n                print(json.dumps(dict(status='mainline-switch-progress', phase=phase)), flush=True)\n                store_sign_in = IDENTITY.apply(self)\n",
 "                phase = 'native-auth'\n                print(json.dumps(dict(status='mainline-switch-progress', phase=phase)), flush=True)\n                native = NATIVE.prepare(self)\n"),
("checkoutContract='commerce-checkout-v2', webChanged=True, previousServedWebManifestSha256=D.OLD_WEB,",
 "checkoutContract='commerce-checkout-v2', webChanged=False, previousServedWebManifestSha256=D.OLD_WEB,"),
("                    storePasswordSignIn=True, storeSignInChanged=store_sign_in['changed'], platformOneTimeCodeKept=True,\n",
 "                    storePasswordSignIn=True, platformOneTimeCodeKept=True, mobileNativeAuth=True, edgeClientAddress=True,\n"
 "                    mobileAuthInstalledNow=native['installedNow'], realmReconciled=self.native['realmReconciled'], nativeAvailability=self.native['availability'],\n"),
("""                    # The store sign-in settings are never reverted automatically; say whether they were reached.
                    return dict(status='mainline-restored-old', admissionOpen=True, failure=failure,
                        storeSignInClaimed=(self.folder/'store-sign-in-claim.json').exists(),
                        storeSignInApplied=(self.folder/'store-sign-in-applied.json').exists(),""",
 """                    # The mobile_auth schema and the realm settings are never reverted automatically; say whether they were reached.
                    return dict(status='mainline-restored-old', admissionOpen=True, failure=failure,
                        mobileAuthClaimed=(self.folder/'mobile-auth-install-claim.json').exists(),
                        mobileAuthVerified=(self.folder/'mobile-auth-verified.json').exists(),"""),
], text=t)

# ---------------- run-template.py ----------------
t = renamed('run-template.py')
make('run-template.py', [
("            (B.API_PARENT, 'node', ['/app/verify-review16-release-image.mjs', B.API_PARENT_SOURCE], B.API_PARENT_PROOF),",
 "            (B.API_PARENT, 'node', ['/app/verify-review17-release-image.mjs', B.API_PARENT_SOURCE], B.API_PARENT_PROOF),"),
("""    D.WEB, D.WEB_SOURCE = value['web']['manifestSha256'], value['web']['sourceManifestSha256']
    D.SOURCE, D.WEB_FILES = value['web']['sourceCommit'], value['web']['files']
    web = {n.removeprefix('web/'): b for n, b in files.items() if n.startswith('web/')}""",
 """    # The web is unchanged; the derivation's second input is the login-service plugin, pinned in the sealed record.
    D.PLUGIN, D.PLUGIN_SOURCE = value['plugin']['sha256'], value['plugin']['sourceCommit']
    web = {'ido-native-auth.jar': files['plugin/ido-native-auth.jar']}"""),
(block(t, "def identity(files):\n", "def compose(C, D, expected, web, value, files):\n"),
 '''def native(files):
    """native.py with its reviewed SQL, catalog, the nginx step's reader and creation-review-17's identity.py."""
    N = load('mainline_native', files['native.py'], '/sealed-mainline-ai/native.py')
    N.NGINX = load('mainline_nginx', files['nginx-real-ip.py'], '/sealed-mainline-ai/nginx-real-ip.py')
    N.IDENTITY = load('mainline_identity', files['identity.py'], '/sealed-mainline-ai/identity.py')
    N.INSTALL, N.CATALOG = files['mobile-auth-install.sql'], files['mobile-auth-catalog.sql'].decode()
    N.EXPECTED = json.loads(files['mobile-auth-catalog.json'])
    return N


def native_preflight(files):
    """Read-only: nginx sets the client address and the two server-only files are ready (nothing secret returned)."""
    return native(files).host_preflight()


'''),
("    S.IDENTITY = identity(files)\n    S.IDENTITY.B, S.IDENTITY.FINGERPRINT = S.DATABASE.B, S.DATABASE.fingerprint\n",
 "    S.NATIVE = native(files)\n    S.NATIVE.DB = S.DATABASE\n    S.NATIVE.IDENTITY.B, S.NATIVE.IDENTITY.FINGERPRINT = S.DATABASE.B, S.DATABASE.fingerprint\n"),
("        storeSignIn=store_sign_in(C, files), servicesChanged=False, filesWritten=0, databaseWrites=0)",
 "        nativeAuth=native_preflight(files), servicesChanged=False, filesWritten=0, databaseWrites=0)"),
], text=t)

# ---------------- prepare-switch.py ----------------
t = renamed('prepare-switch.py')
make('prepare-switch.py', [
(t[:t.index('"""', 3) + 3], '''"""Export the sealed creation-review-18 switch from committed tools, the digest-pinned live creation-review-17 runtime,
the observed creation-review-18 image build receipt and the login-service plugin built from one commit.

Shared algorithms come byte-for-byte from the 2026-10-08 feed switch controller commit, which ran on this host
(feed 2026-10-08 through creation-review-17 2026-10-29). The new API image is proven by its build receipt and the sealed
image archive inputs; the engine image is unchanged and re-proven by its own creation-review-12 proof; the web is
unchanged. The plugin is pinned by build-plugin.py's record and its source must be unchanged at the controller commit.
The package also carries the nginx step (nginx-real-ip.py) and the server-configuration step (native-auth-config.py).
"""'''),
("'viewing-history-catalog.sql', 'viewing-history-catalog.json', 'identity.py', 'store-sign-in.sql']",
 "'viewing-history-catalog.sql', 'viewing-history-catalog.json', 'identity.py', 'native.py', 'nginx-real-ip.py', 'mobile-auth-install.sql',\n    'mobile-auth-catalog.sql', 'mobile-auth-catalog.json']"),
(f"IMAGE_ARCHIVE_SHA = '{R17_ARCHIVE}'", f"IMAGE_ARCHIVE_SHA = '{R18_ARCHIVE}'"),
("FILENAME = 'creation-review18-switch-20261029-v1.py.gz'", "FILENAME = 'creation-review18-switch-20261029-v4.py.gz'"),
("afterSaleReasonFilter=True, platformBackOffice=True, storePasswordSignIn=True, smsAlertsEnabled=False,",
 "afterSaleReasonFilter=True, platformBackOffice=True, storePasswordSignIn=True, mobileNativeAuth=True, smsAlertsEnabled=False,"),
(block(t, "    built = json.loads(web['management-web-manifest.json'])\n", "    packed = (ROOT/IMAGE_ARCHIVE)"),
 '''    # The login-service plugin: built from one commit by build-plugin.py; that source must be unchanged here, and the
    # API image's server code must be this commit's (the plugin source is the only server change after the image).
    record, jar = json.loads(web['plugin.json']), web['ido-native-auth.jar']
    require(set(record) == {'commit', 'sha256', 'bytes', 'unitTests', 'image'} and re.fullmatch('[a-f0-9]{40}', record['commit']) is not None
            and sha(jar) == record['sha256'] and len(jar) == record['bytes'] and record['unitTests'] >= 8 and jar[:4] == b'PK\\x03\\x04', 'MAINLINE_PLUGIN_RECORD')
    require(subprocess.run(['git', 'diff', '--quiet', record['commit'], commit, '--', 'server/identity/keycloak-native'], cwd=ROOT).returncode == 0, 'MAINLINE_PLUGIN_SOURCE_DRIFT')
    for path in (['server', ':(exclude)server/identity/keycloak-native'], ['ido-ai-engine/backend/app']):
        require(subprocess.run(['git', 'diff', '--quiet', D.IMAGE_SOURCE, commit, '--', *path], cwd=ROOT).returncode == 0, 'MAINLINE_SERVER_SOURCE_DRIFT')
    D.PLUGIN, D.PLUGIN_SOURCE = record['sha256'], record['commit']
    web = {'ido-native-auth.jar': jar}
'''),
("    files.update({'web/'+n: b for n, b in web.items()})\n", "    files['plugin/ido-native-auth.jar'] = jar\n"),
("        web=dict(manifestSha256=D.WEB, sourceManifestSha256=D.WEB_SOURCE, sourceCommit=D.SOURCE, files=D.WEB_FILES))",
 "        plugin=dict(sha256=D.PLUGIN, sourceCommit=D.PLUGIN_SOURCE))"),
(block(t, "            '只读预检：", "'),\n"), "            '只读预检：核对新的 API 镜像、登录服务插件、构建回执、运行目录、进度锁、上一次（10-29 creation-review-17）切换记录、nginx 是否已写入真实 IP、服务器上的应用内登录配置文件；不写文件、不停服务、不改数据库，也不显示任何密钥。"),
(block(t, "            '会关闭入口", "'),\n"), "            '会关闭入口、加密备份应用数据库和登录服务数据库并在隔离容器验证恢复，安装短信登录的数据表，再切换到新的 API（APP 内登录：短信验证码登录、首次验证自动注册、密码登录、短信找回密码）和登录服务插件（启动时自动完成账号设置），入口代理把真实 IP 交给 API；启动后核对登录服务设置和登录接口再开放；管理后台网页、AI 引擎和入口路由不变；失败自动恢复旧服务（数据表和登录服务设置保留，旧版照常可用）；不调用付费模型，不构建 APP。"),
("    assets = {FILENAME: packed}\n", '''    assets = {FILENAME: packed}
    # The two steps before the switch (root, run once each): nginx's client address, and the server-only configuration.
    for script, text in (('nginx-real-ip.py', '00a设置真实IP.txt'), ('native-auth-config.py', '00b准备应用内登录配置.txt')):
        raw_step = blob(commit, HERE + script); assets[script] = raw_step
        assets[text] = STEPS[script].format(script=script, sha=sha(raw_step)).encode()
'''),
("\n\ndef export(commit, old, web, destination):", '''

STEPS = {
    'nginx-real-ip.py': """# 上传 {script} 到 /home/ecs-user/ 后整段执行一次（root 权限）。
# 作用：在 nginx 的 /mobile-candidate/ 里加一行 proxy_set_header X-Real-IP $remote_addr; 让后端拿到用户真实 IP。
# 先备份原文件，再做 nginx -t 语法检查，通过后才 reload；任何一步失败都会自动恢复原文件。重复执行不会重复添加。
echo "{sha}  /home/ecs-user/{script}" | sha256sum -c - && sudo -n python3 -I -B /home/ecs-user/{script}
""",
    'native-auth-config.py': """# 上传 {script} 到 /home/ecs-user/ 后执行一次（root 权限，需要在终端里输入）。
# 作用：在服务器上生成应用内登录用的内部密钥，并提示你输入阿里云发短信专用的 AccessKey ID 和 Secret（输入时不显示）。
# 写入 /etc/ido-mobile-native-auth/20261029-v1/（只有服务进程能读）。不会打印任何密钥；已存在时拒绝覆盖。
echo "{sha}  /home/ecs-user/{script}" | sha256sum -c - && sudo python3 -I -B /home/ecs-user/{script}
""",
}


def export(commit, old, web, destination):'''),
("    p = argparse.ArgumentParser(); p.add_argument('commit'); p.add_argument('live_runtime'); p.add_argument('built_web'); p.add_argument('destination')",
 "    p = argparse.ArgumentParser(); p.add_argument('commit'); p.add_argument('live_runtime'); p.add_argument('plugin_record'); p.add_argument('destination')"),
("""    built = json.loads((Path(a.built_web)/'management-web-manifest.json').read_bytes())
    web = read_tree(a.built_web, ['management-web-manifest.json', *[row['path'] for row in built['files']]])""",
 """    record = Path(a.plugin_record)
    web = {'plugin.json': record.read_bytes(), 'ido-native-auth.jar': record.with_suffix('.jar').read_bytes()}"""),
], text=t)
print('ok (tests: make_review18_switch_tests.py)')
