"""Derive creation-review-30 switch tooling from the committed creation-review-29 tooling.

Review30 = the management web only, same shape as review29: the back office's Tailwind scan is scoped to the files its
entry reaches (a13efee62), first-screen CSS 184,174 -> 60,889 bytes with every rule the back office uses kept in order.
The live review28 API image, CROWDFUNDING_ENABLED, the five side tables and the schema stay. Two renaming passes
(review29 -> 30, then review28 -> 29) apply, after which every review28 image identity (receipt, archive, in-image
verifier, build tool) is restored explicitly; the tests check them. Exact pins. Run from the repository root:
  python ops/creation-review30-release-20261104/derivation/make_review30.py
"""
import ast, json, re
from pathlib import Path
ROOT = Path(__file__).resolve().parents[3]
SRC = ROOT/'ops/creation-review29-release-20261104'; OUT = Path(__file__).resolve().parents[1]
LIVE = json.loads((SRC/'observed-switch-live.json').read_bytes())
R28_IMAGE = 'sha256:a1109e6fbf3d5221858767b4af0b21955148b264837e1a05c289a9d87128d717'
R29_MANIFEST, R29_TEMPLATE = '8a44aa0f4875a710ef00694275503eb5677cda7495480818ea9f7c286efb65e0', '7d6dae9a8b2e6e03d68cf9175b90570e15ac46692709d1d3a4f3de180d2b4454'
R29_WEB = '3b1c5319cab72383e5000056d7c129970f7c3b9987bdace8ae25e28add142343'
assert LIVE['switch']['status'] == 'creation-review29-service-live' and LIVE['switch']['image'] == R28_IMAGE and LIVE['switch']['imageChanged'] is False
assert (LIVE['runtime']['manifestSha256'], LIVE['runtime']['templateSha256'], LIVE['switch']['servedWebManifestSha256']) == (R29_MANIFEST, R29_TEMPLATE, R29_WEB)

# Review28 image identities that the renaming passes would move on; restored after them in every file.
IMAGE_IDENTITY = [
    ('creation-review29-release-20261104-images-v2', 'creation-review28-release-20261104-images-v2'),
    ('creation-review29-images-', 'creation-review28-images-'),
    ('review29-api-source-verified', 'review28-api-source-verified'),
    ('/app/verify-review29-release-image.mjs', '/app/verify-review28-release-image.mjs'),
    ("'ops/creation-review29-release-20261104/'  # The live API image's build tool", "'ops/creation-review28-release-20261104/'  # The live API image's build tool"),
]


def rename(s, old, new):
    for a, b in ((f'creation-review-{old}', f'creation-review-{new}'), (f'review{old}', f'review{new}'), (f'REVIEW{old}', f'REVIEW{new}'), (f'Review{old}', f'Review{new}')):
        s = s.replace(a, b)
    return s


def derive(name, reps):
    s = rename(rename((SRC/name).read_text(encoding='utf-8'), '29', '30'), '28', '29')
    for a, b in IMAGE_IDENTITY: s = s.replace(a, b)
    for old, new, count in reps:
        assert s.count(old) == count, (name, old[:100], s.count(old)); s = s.replace(old, new)
    (OUT/name).write_text(s, encoding='utf-8', newline='\n')
    return s


def pin_line(name, prefix, value):
    p = OUT/name; lines = p.read_text(encoding='utf-8').split('\n'); hits = [i for i, l in enumerate(lines) if l.startswith(prefix)]
    assert len(hits) == 1, (name, prefix); lines[hits[0]] = prefix + value
    p.write_text('\n'.join(lines), encoding='utf-8', newline='\n')


# ---------------- derive-runtime.py ----------------
derive('derive-runtime.py', [
    ('"""Review30: the management web only (crowdfunding back office: store 众筹, platform 众筹审核 and 众筹与创作者设置).\n',
     '"""Review30: the management web only (its Tailwind scan scoped to the files the back office reaches: first-screen CSS\n'
     '184,174 -> 60,889 bytes, every rule the back office uses kept in order; pages and behaviour unchanged).\n', 1),
    ("PARENT = '2830e7db01915147fa25bcb5323fbbc320a804ebd2e883dca727284e44a562c2'", f"PARENT = '{R29_MANIFEST}'", 1),
    ("OLD_TEMPLATE = '05748ab274792f39b19ff6693b42d1eeb0d667b63d587427c178226cac367cb4'", f"OLD_TEMPLATE = '{R29_TEMPLATE}'", 1),
    # The second pass renamed these review28 comments; the image is review28's and stays.
    ("OLD_IMAGE = '" + R28_IMAGE + "'  # Live creation-review-29 API image.", "OLD_IMAGE = '" + R28_IMAGE + "'  # Live API image (creation-review-28, kept by 29).", 1),
    ("IMAGE = OLD_IMAGE  # Unchanged by this release: the web talks to the live review29 API.", "IMAGE = OLD_IMAGE  # Unchanged by this release: the web talks to the live review28 API.", 1),
    ("FLAG = 'CROWDFUNDING_ENABLED'  # Set by review29 and kept.", "FLAG = 'CROWDFUNDING_ENABLED'  # Set by review28 and kept.", 1),
    ("IMAGE_SOURCE = 'd01921cbe34776ab22710714dea3a5c6a25d6183'  # Source of the live review29 API image.",
     "IMAGE_SOURCE = 'd01921cbe34776ab22710714dea3a5c6a25d6183'  # Source of the live review28 API image.", 1),
    ("The API image (review29's), its environment", "The API image (review28's), its environment", 1),
    ("OLD_WEB = '0414f4c9ab9bc13204229fd9766bd470c6ad5c866398af41db028db8615af3ab'  # Live served web (creation-review-17, kept to 28).",
     f"OLD_WEB = '{R29_WEB}'  # Live served web (creation-review-29).", 1),
    ("and parent['newTemplateSha256'] == OLD_TEMPLATE and len(parent['files']) == 104, 'REVIEW_PARENT_SCOPE')",
     "and parent['newTemplateSha256'] == OLD_TEMPLATE and len(parent['files']) == 107, 'REVIEW_PARENT_SCOPE')", 1),
    ("    prior = parent['creationReview29Release']\n", "    prior = parent['creationReview29Release']\n    require(prior['crowdfundingBackOffice'] is True and prior['webChanged'] is True, 'REVIEW_PARENT_IMAGE_CHANGED')\n", 1),
    ("crowdfunding=True, crowdfundingEnabled=True, crowdfundingBackOffice=True, schemaChanges=0",
     "crowdfunding=True, crowdfundingEnabled=True, crowdfundingBackOffice=True, scopedManagementCss=True, schemaChanges=0", 1),
])

# ---------------- switch.py ----------------
derive('switch.py', [
    ('"""Review30 management web update (the crowdfunding back office) using the tested review29 switch and bounded recovery.\n'
     'The API image (review29)',
     '"""Review30 management web update (the back office\'s Tailwind scan scoped: smaller first-screen CSS, same styles) using the\n'
     'tested review29 switch and bounded recovery. The API image (review28)', 1),
    ("creationReview27Live=True, creationReview29Live=True, creationReview30Live=(key == 'after'), crowdfundingLive=True, crowdfundingBackOfficeLive=(key == 'after')",
     "creationReview27Live=True, creationReview28Live=True, creationReview29Live=True, creationReview30Live=(key == 'after'), crowdfundingLive=True, crowdfundingBackOfficeLive=True, scopedManagementCssLive=(key == 'after')", 1),
    ("crowdfunding=True, crowdfundingEnabled=True, crowdfundingBackOffice=True,", "crowdfunding=True, crowdfundingEnabled=True, crowdfundingBackOffice=True, scopedManagementCss=True,", 1),
])
COMPLETE = ast.literal_eval([l for l in (SRC/'switch.py').read_text(encoding='utf-8').splitlines() if l.startswith('PREVIOUS_COMPLETE = ')][0][len('PREVIOUS_COMPLETE = '):])
REVIEW29_COMPLETE = dict(COMPLETE, manifestSha256=R29_MANIFEST, creationReview29Live=True, crowdfundingBackOfficeLive=True, retentionOwner='creation-review29')
pin_line('switch.py', 'PREVIOUS_COMPLETE = ', repr(REVIEW29_COMPLETE))
pin_line('switch.py', '# Exactly creation-review-', '29 switch.py complete_record(\'after\'), as written on the host 2026-11-04.')

derive('retention.py', [])
for name in ('database.py', 'identity.py', 'native.py', 'nginx-real-ip.py', 'mobile-auth-catalog.json', 'mobile-auth-catalog.sql',
             'viewing-history-catalog.json', 'viewing-history-catalog.sql', 'viewing-history-install.sql',
             'crowdfunding-install.sql', 'crowdfunding-catalog.sql', 'crowdfunding-catalog.json'):
    (OUT/name).write_bytes((SRC/name).read_bytes())

derive('run-template.py', [
    ('"""Sealed creation-review-30 service-switch entry (rebuilt management web: the crowdfunding back office; the live review29 API image,\n',
     '"""Sealed creation-review-30 service-switch entry (rebuilt management web: scoped Tailwind scan; the live review28 API image,\n', 1),
    ("RECEIPT_FOLDER = None  # Build job folder of the creation-review-29 images", "RECEIPT_FOLDER = None  # Build job folder of the creation-review-28 images", 1),
    ("the sealed review29 build receipt must name exactly them.", "the sealed review28 build receipt must name exactly them.", 1),
    ("    # B is the review29 image build tool:", "    # B is the review28 image build tool:", 1),
    ("        # The proofs of the review29 image build, re-run:", "        # The proofs of the review28 image build, re-run:", 1),
])

derive('prepare-switch.py', [
    ("the observed review29 image receipt (that image is", "the observed review28 image receipt (that image is", 1),
    ("API_IMAGE_PARENT = 'sha256:864037ed7368ceba1a818e1d5cc4ae037e740084a659d4f27b0fd48b3a657408'  # The review27 image the live review29 image was built on.",
     "API_IMAGE_PARENT = 'sha256:864037ed7368ceba1a818e1d5cc4ae037e740084a659d4f27b0fd48b3a657408'  # The review27 image the live review28 image was built on.", 1),
    ("'creation-review29-images-built-not-deployed'", "'creation-review28-images-built-not-deployed'", 0),
    ("build tool and observed receipt (review29).", "build tool and observed receipt (review28).", 1),
    ("（API 镜像沿用 review29，不变）", "（API 镜像沿用 review28，不变）", 1),
    ("再换上新的管理后台网页（店铺众筹、平台众筹审核、众筹与创作者设置）。", "再换上新的管理后台网页（页面和功能不变，首屏样式文件从约 180 KiB 减到约 60 KiB）。", 1),
])

text = derive('test_switch.py', [
    ("        release = manifest['creationReview30Release']\n",
     "        release = manifest['creationReview30Release']\n        self.assertIs(release['scopedManagementCss'], True)\n", 1),
    ("self.assertIs(complete['crowdfundingBackOfficeLive'], True); self.assertIs(complete['creationReview27Live'], True)\n",
     "self.assertIs(complete['crowdfundingBackOfficeLive'], True); self.assertIs(complete['creationReview27Live'], True); self.assertIs(complete['creationReview28Live'], True)\n"
     "        self.assertIs(complete['scopedManagementCssLive'], True); self.assertIs(result['scopedManagementCss'], True)\n", 1),
    ("    def test_a_changed_web_byte_is_refused(self):\n",
     "    def test_the_built_web_has_the_scoped_first_screen_css(self):\n"
     "        css = [row for row in _built['files'] if re.fullmatch(r'assets/management-[A-Za-z0-9_-]+\\.css', row['path']) and not row['path'].startswith('assets/management-auth-')]\n"
     "        self.assertEqual(len(css), 1); self.assertLess(css[0]['bytes'], 90 * 1024)\n\n"
     "    def test_a_changed_web_byte_is_refused(self):\n", 1),
    ("import copy\n", "import copy\nimport re\n", 1),
])
# Every remaining review28 / review29 mention in the image-facing files must be a deliberate one.
for name in ('run-template.py', 'prepare-switch.py'):
    s = (OUT/name).read_text(encoding='utf-8')
    assert 'verify-review28-release-image.mjs' in s or name == 'prepare-switch.py', name
    assert 'review29-api-source-verified' not in s and 'creation-review29-images' not in s and 'verify-review29' not in s, name
print('derived review30 switch tooling')
