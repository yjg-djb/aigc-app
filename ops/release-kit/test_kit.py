"""release-kit tests: the generic derivation reproduces reviews 29 (web), 30 (web) and 31 (image) byte for byte.

LIVE_ROOT holds the rebuilt live runtime copies live-review28..30 (each proven equal to its live manifest);
WEB29 / WEB30 are the locally built management webs those releases sealed. Offline; no host connection."""
import importlib.util
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest

KIT = Path(__file__).resolve().parent; ROOT = KIT.parents[1]
sys.path.insert(0, str(KIT)); import make_derive  # noqa: E402
LIVE_ROOT = Path(os.environ.get('LIVE_ROOT', ROOT/'.tmp/live'))
WEBS = {29: os.environ.get('WEB29'), 30: os.environ.get('WEB30')}
LIVE = {29: '8a44aa0f4875a710ef00694275503eb5677cda7495480818ea9f7c286efb65e0', 30: '842821480726cc290d617271d5c3271caa3ede22f9b8a8b8aff94a64482489f4',
        31: '172e56a4b55f2cd49791aa546d010087bd7da19122854197839f9d32ef3785c8'}
REVIEW_DIRS = {29: 'creation-review29-release-20261104', 30: 'creation-review30-release-20261104', 31: 'creation-review31-release-20261104'}


def load(path, name):
    spec = importlib.util.spec_from_file_location(name, path); m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m); return m


def tree(root):
    manifest = json.loads((root/'ai-deployment-manifest.json').read_bytes())
    return {n: (root/n).read_bytes() for n in ['ai-deployment-manifest.json', *manifest['files']]}


def with_web(module, web_dir):
    built = json.loads((Path(web_dir)/'management-web-manifest.json').read_bytes())
    web = {n: (Path(web_dir)/n).read_bytes() for n in ['management-web-manifest.json', *[r['path'] for r in built['files']]]}
    module.WEB, module.WEB_SOURCE, module.WEB_FILES = module.sha(web['management-web-manifest.json']), built['sourceManifestSha256'], len(built['files'])
    module.SOURCE = built['sourceCommits']['baseline']
    return web


class ReproductionTests(unittest.TestCase):
    def reproduce(self, n):
        spec = json.loads((KIT/f'reproductions/review{n}-spec.json').read_text(encoding='utf-8'))
        with tempfile.TemporaryDirectory() as temp:
            generated = Path(temp)/'derive-runtime.py'; generated.write_text(make_derive.render(spec), encoding='utf-8')
            G = load(generated, f'kit_{n}')
        H = load(ROOT/'ops'/REVIEW_DIRS[n]/'derive-runtime.py', f'hand_{n}')
        old = tree(LIVE_ROOT/f'live-review{n - 1}')
        web = {}
        if WEBS.get(n):
            web = with_web(G, WEBS[n]); with_web(H, WEBS[n])
        got, want = G.derive(old.__getitem__, web.__getitem__), H.derive(old.__getitem__, web.__getitem__)
        self.assertEqual(sorted(got), sorted(want))
        for name in want: self.assertEqual(got[name], want[name], name)
        self.assertEqual(G.sha(got['ai-deployment-manifest.json']), LIVE[n])
        for name in ('BEFORE', 'AFTER', 'PARENT', 'OLD_TEMPLATE', 'OLD_IMAGE', 'IMAGE', 'OLD_AGENT_IMAGE', 'AGENT_IMAGE', 'IMAGE_SOURCE', 'OLD_WEB',
                     'ID', 'AUTHORITY', 'OLD_AUTHORITY', 'EDGE', 'JAR', 'SETUP', 'FLAG', 'ACCOUNTS_URL'):
            self.assertEqual(getattr(G, name), getattr(H, name), name)  # The names the switch, run template and export read.
        return G, old, web

    def test_review29_web_release(self):
        if not WEBS[29]: self.skipTest('WEB29 not set')
        self.reproduce(29)

    def test_review30_web_release(self):
        if not WEBS[30]: self.skipTest('WEB30 not set')
        self.reproduce(30)

    def test_review31_image_release_and_its_refusals(self):
        G, old, web = self.reproduce(31)
        G.IMAGE = G.OLD_IMAGE
        with self.assertRaisesRegex(ValueError, 'REVIEW_IMAGE_UNSET'): G.derive(old.__getitem__)
        G.IMAGE = 'sha256:' + 'f' * 64
        name = 'runtime/linux-start.py'; changed = dict(old); changed[name] = old[name] + b' '
        with self.assertRaisesRegex(ValueError, 'REVIEW_PARENT_FILE_CHANGED'): G.derive(changed.__getitem__)

    def test_a_spec_must_name_every_field_and_change_something(self):
        spec = json.loads((KIT/'reproductions/review31-spec.json').read_text(encoding='utf-8'))
        with self.assertRaisesRegex(ValueError, 'RELEASE_SPEC_KEYS'): make_derive.render({k: v for k, v in spec.items() if k != 'envRequire'})
        with self.assertRaisesRegex(ValueError, 'RELEASE_SPEC_NAME'): make_derive.render(dict(spec, release=32))
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp)/'d.py'; path.write_text(make_derive.render(dict(spec, image=spec['oldImage'])), encoding='utf-8')
            G = load(path, 'kit_noop')
        with self.assertRaisesRegex(ValueError, 'REVIEW_NOTHING_CHANGES'): G.derive(tree(LIVE_ROOT/'live-review30').__getitem__)

    def test_an_added_environment_value_is_the_only_template_change(self):
        spec = json.loads((KIT/'reproductions/review31-spec.json').read_text(encoding='utf-8'))
        spec = dict(spec, image=spec['oldImage'], envAdd={'EXAMPLE_FEATURE_ENABLED': 'true'}, recordFlags={'exampleFeature': True})
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp)/'d.py'; path.write_text(make_derive.render(spec), encoding='utf-8'); G = load(path, 'kit_env')
        old = tree(LIVE_ROOT/'live-review30'); got = G.derive(old.__getitem__)
        before = json.loads(old['runtime/linux-runtime-template.json'])
        after = json.loads(got['runtime/linux-runtime-template.json'].replace(G.AFTER.encode(), G.BEFORE.encode()))
        self.assertEqual(after['compose']['services']['api']['environment'].pop('EXAMPLE_FEATURE_ENABLED'), 'true')
        self.assertEqual(after, before)


if __name__ == '__main__':
    unittest.main(verbosity=2)
