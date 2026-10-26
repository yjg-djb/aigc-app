"""creation-review-12 switch tests: the creation-review-10 fixture tests re-pointed at the live creation-review-10 runtime,
with both images changing, the rebuilt web, a plain backup (the side table already exists) and the retention tmpdir repair."""
from pathlib import Path

OPS = Path(r'C:\Users\pp\Documents\Codex\ido-claude-full-20261013\ops')
R10, DST = OPS / 'creation-review10-release-20261020', OPS / 'creation-review12-release-20261026'
t = (R10 / 'test_switch.py').read_text(encoding='utf-8').replace('\r\n', '\n')
for a, b in (('creation-review10', 'creation-review12'), ('CREATION_REVIEW10', 'CREATION_REVIEW12'), ('creation-review-10', 'creation-review-12'),
             ('review10', 'review12'), ('REVIEW10', 'REVIEW12'), ('Review10', 'Review12')):
    t = t.replace(a, b)


def block(text, start, end):
    assert text.count(start) == 1 and text.count(end) >= 1, (start[:60], end[:60])
    i = text.index(start); j = text.index(end, i)
    return text[i:j]


pairs = [
(t[:t.index('"""', 3) + 3], '''"""Fixture tests for the creation-review-12 switch (new API and engine images, rebuilt management web; edge routes
unchanged). Never run on the deployment host.

LIVE_RUNTIME points at a verified local copy of the live creation-review-10 runtime (sensitive; never committed), rebuilt
byte-for-byte from the creation-review-9 runtime copy (PREVIOUS_RUNTIME) with the creation-review-10 derivation. BUILT_WEB
is the management web built locally from the committed web source. Root/Linux tests require a disposable container.
"""'''),
("""LIVE = Path(os.environ.get('LIVE_RUNTIME', ROOT/'.claude-tmp/live-runtime-review9'))
FEED = Path(os.environ.get('PREVIOUS_RUNTIME', ROOT/'.claude-tmp/live-runtime-review8'))
V2 = ROOT/'ops/creation-review9-release-20261020'  # The previous (creation-review-9) switch tools.""",
 """LIVE = Path(os.environ.get('LIVE_RUNTIME', ROOT/'.claude-tmp/live-runtime-review10'))
FEED = Path(os.environ.get('PREVIOUS_RUNTIME', ROOT/'.claude-tmp/live-runtime-review9'))
BUILT_WEB = Path(os.environ.get('BUILT_WEB', ROOT/'.claude-tmp/review12-web-built'))
V2 = ROOT/'ops/creation-review10-release-20261020'  # The previous (creation-review-10) switch tools."""),
("web = {}  # This release carries no web.\nexpected = D.derive(old.__getitem__)\n", """_built = json.loads((BUILT_WEB/'management-web-manifest.json').read_bytes())
web = {n: (BUILT_WEB/n).read_bytes() for n in ['management-web-manifest.json', *[row['path'] for row in _built['files']]]}
D.WEB, D.WEB_SOURCE, D.WEB_FILES = D.sha(web['management-web-manifest.json']), _built['sourceManifestSha256'], len(_built['files'])
D.SOURCE = _built['sourceCommits']['baseline']
expected = D.derive(old.__getitem__, web.__getitem__)
"""),
(block(t, "    def test_changes_only_the_two_images_and_relocation(self):", "    def test_every_changed_parent_file_is_rejected(self):"),
 """    def test_changes_only_the_two_images_the_web_and_relocation(self):
        semantic = sorted(n for n in expected if n in old and not n.startswith('management-web/') and n != 'ai-deployment-manifest.json'
                          and expected[n].replace(D.AFTER.encode(), D.BEFORE.encode()) != old[n])
        self.assertEqual(semantic, ['release/'+D.ID+'/remote-edge.mjs', 'runtime/linux-release.py', 'runtime/linux-runtime-template.json',
                                    'runtime/linux-runtime.py', 'runtime/linux-start.py'])
        served = D.sha(expected['management-web/management-web-manifest.json'])
        # The edge changes only its pinned web manifest; routes and media bounds stay byte-equal.
        self.assertEqual(expected['release/'+D.ID+'/remote-edge.mjs'].replace(served.encode(), D.OLD_WEB.encode()), old['release/'+D.ID+'/remote-edge.mjs'])
        self.assertEqual({n.removeprefix('management-web/') for n in expected if n.startswith('management-web/')}, set(web))
        before = json.loads(old['runtime/linux-runtime-template.json'])
        after = json.loads(expected['runtime/linux-runtime-template.json'].replace(D.AFTER.encode(), D.BEFORE.encode()))
        self.assertEqual((before['compose']['services']['api']['image'], before['compose']['services']['agent']['image']), (D.OLD_IMAGE, D.OLD_AGENT_IMAGE))
        self.assertEqual((after['compose']['services']['api']['image'], after['compose']['services']['agent']['image']), (D.IMAGE, D.AGENT_IMAGE))
        self.assertEqual(after['compose']['services']['api']['environment']['VIEWING_HISTORY_ENABLED'], 'true')
        for service in ('api', 'agent'): after['compose']['services'][service]['image'] = before['compose']['services'][service]['image']
        self.assertEqual(after['compose'], before['compose'])  # Only the two image identities change; environment, mounts and limits are equal.
        self.assertEqual([x['name'] for x, y in zip(before['launchers'], after['launchers']) if x != y], ['remote-edge.mjs'])
        manifest = json.loads(expected['ai-deployment-manifest.json'])
        parent = json.loads(old['ai-deployment-manifest.json'])
        keep = ('mainline', 'mainlineWeb', 'mainlineAi', 'compositionRelease', 'photosFixRelease', 'creationReviewRelease', 'creationReview3Release', 'creationReview4Release', 'creationReview5Release', 'creationReview6Release', 'creationReview7Release', 'creationReview8Release', 'creationReview9Release', 'creationReview10Release', 'apiSourceCommit')
        self.assertEqual({k: manifest[k] for k in keep}, {k: parent[k] for k in keep})
        release = manifest['creationReview12Release']
        self.assertEqual((release['image'], release['agentImage'], release['imageSourceCommit'], release['schemaChanges'], release['webChanged'], release['edgeRoutesChanged']),
                         (D.IMAGE, D.AGENT_IMAGE, D.IMAGE_SOURCE, 0, True, False))
        self.assertEqual((release['servedWebManifestSha256'], release['previousServedWebManifestSha256'], release['webSourceCommit']), (served, D.OLD_WEB, D.SOURCE))
        self.assertNotEqual(D.AGENT_IMAGE, D.OLD_AGENT_IMAGE)

    def test_a_changed_web_byte_is_refused(self):
        name = next(row['path'] for row in _built['files'])
        with self.assertRaisesRegex(ValueError, 'REVIEW_WEB_CHANGED'):
            D.derive(old.__getitem__, lambda n: web[n] + (b' ' if n == name else b''))

"""),
("                D.derive(lambda n: old[n]+(b' ' if n == name else b''))", "                D.derive(lambda n: old[n]+(b' ' if n == name else b''), web.__getitem__)"),
("""        # Install the previous timer exactly as the 2026-10-20 creation-review-9 switch did.
        F = load(V2/'retention.py', 'review9_retention_fixture'); F.ROOT = R.ROOT; F.ENTRY = b'creation-review9 run.py'""",
 """        # Install the previous timer exactly as the 2026-10-20 creation-review-10 switch did.
        F = load(V2/'retention.py', 'review10_retention_fixture'); F.ROOT = R.ROOT; F.ENTRY = b'creation-review10 run.py'"""),
("    def test_previous_units_match_the_creation_review9_switch_byte_for_byte(self):", "    def test_previous_units_match_the_creation_review10_switch_byte_for_byte(self):"),
("    def test_previous_complete_record_is_exactly_what_the_creation_review9_switch_wrote(self):", "    def test_previous_complete_record_is_exactly_what_the_creation_review10_switch_wrote(self):"),
("        self.assertEqual(link_expected, old)  # The local copy is exactly the live creation-review-9 runtime.", "        self.assertEqual(link_expected, old)  # The local copy is exactly the live creation-review-10 runtime."),
("""        installed = []
        def install(h):
            events.append('install')
            if failure == 'install': raise ValueError('MAINLINE_REHEARSAL_SCHEMA_CHANGED')
            installed.append(True)
        S.DATABASE = types.SimpleNamespace(install=install, status=lambda h: True, viewing_status=lambda h: bool(installed),
                                           prune=lambda h: {'pruned': 0, 'viewingHistoryPruned': 0})""",
 """        def backup(h):
            events.append('backup')
            if failure == 'backup': raise ValueError('MAINLINE_RESTORE_FINGERPRINT_MISMATCH')
        S.DATABASE = types.SimpleNamespace(backup=backup, status=lambda h: True, viewing_status=lambda h: True,
                                           prune=lambda h: {'pruned': 0, 'viewingHistoryPruned': 0})"""),
("""        self.assertEqual((result['status'], result['image'], result['agentImage'], result['designDirections'], result['viewingHistory'], result['webChanged']),
                         ('creation-review12-service-live', D.IMAGE, D.AGENT_IMAGE, True, True, False))
        self.assertEqual(result['sideTablesInstalled'], ['viewing_history'])
        for a, b in (('install', 'stop'), ('install', 'retention-install'),""",
 """        self.assertEqual((result['status'], result['image'], result['agentImage'], result['multiCategoryProcesses'], result['viewingHistory'], result['webChanged']),
                         ('creation-review12-service-live', D.IMAGE, D.AGENT_IMAGE, True, True, True))
        self.assertIs(result['agentChanged'], True); self.assertNotIn('sideTablesInstalled', result)
        for a, b in (('backup', 'stop'), ('backup', 'retention-install'),"""),
("        self.assertEqual(complete['retentionOwner'], 'creation-review12'); self.assertIs(complete['creationReview12Live'], True); self.assertIs(complete['creationReview9Live'], True)",
 "        self.assertEqual(complete['retentionOwner'], 'creation-review12'); self.assertIs(complete['creationReview12Live'], True); self.assertIs(complete['creationReview10Live'], True)"),
("        for failure in ('install', 'busy'):", "        for failure in ('backup', 'busy'):"),
("        self.assertEqual(D.AGENT_IMAGE, D.OLD_AGENT_IMAGE)  # This release keeps the engine image.", "        self.assertNotEqual(D.AGENT_IMAGE, D.OLD_AGENT_IMAGE)  # This release replaces the engine image."),
]
for a, b in pairs:
    assert t.count(a) == 1, (a[:100], t.count(a)); t = t.replace(a, b)

extra = '''

class RetentionTmpdirTests(unittest.TestCase):
    """2026-10-21: the review-10 retention failed with EROFS (docker()'s temporary directory under /run, ProtectSystem=strict).
    Our retention must load the shared library with the same one-line repair; the switch keeps the pinned original."""

    def test_prune_loads_the_shared_library_with_the_private_tmpdir(self):
        common = old['operations/deployment-common.py']
        line = b"    with tempfile.TemporaryDirectory(prefix='ido-ai-docker-', dir='/run') as config:\\n"
        self.assertEqual(common.count(line), 1)
        patched = common.replace(line, line.replace(b"dir='/run'", b"dir=PRIVATE"))
        compile(patched, 'deployment-common.py', 'exec')
        self.assertRegex(patched.decode(), r'(?m)^PRIVATE\\s*=')
        text = (HERE/'run-template.py').read_text(encoding='utf-8')
        self.assertIn("if action == 'prune-creation-review12':", text)
        self.assertEqual(text.count("dir=PRIVATE) as config:"), 1)
'''
marker = "\n\nclass MainlineRouteProbeTests(unittest.TestCase):"
assert t.count(marker) == 1
t = t.replace(marker, extra + marker)
(DST / 'test_switch.py').write_text(t, encoding='utf-8', newline='\n')
print('ok')
