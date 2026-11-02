"""Derive creation-review-21 switch tooling from the committed creation-review-20 switch tooling.

Two renaming passes (review20 -> review21, then review19 -> review20) followed by explicit pins, each matched an exact
number of times. Unchanged helper modules are copied byte-for-byte.
Run from the repository root: python ops/creation-review21-release-20261102/derivation/make_switch.py <review20 dir> <erasure switch.py>
"""
import ast, re, sys
from pathlib import Path
SRC = Path(sys.argv[1]); ERASURE = Path(sys.argv[2]); OUT = Path(__file__).resolve().parents[1]

# The review20 switch's complete record as written on the host: the account-erasure preflight (v3, 2026-11-02)
# compared exactly this dict with creation-review20-switch-20261030-v1/complete.json and passed.
line = [l for l in ERASURE.read_text(encoding='utf-8').splitlines() if l.startswith('PREVIOUS_COMPLETE = ')]
assert len(line) == 1
REVIEW20_COMPLETE = ast.literal_eval(line[0][len('PREVIOUS_COMPLETE = '):])
assert REVIEW20_COMPLETE['manifestSha256'] == '1f4234cd7dfbed0987f946dcc45891077c5e228799d946dc1d7cc0d9c5baee69' and REVIEW20_COMPLETE['creationReview20Live'] is True

def rename(s, old, new):
    for a, b in ((f'creation-review-{old}', f'creation-review-{new}'), (f'review{old}', f'review{new}'), (f'REVIEW{old}', f'REVIEW{new}'), (f'Review{old}', f'Review{new}')):
        s = s.replace(a, b)
    return s

def derive(name, reps, counts):
    s = (SRC/name).read_text(encoding='utf-8')
    seen = (len(re.findall('(?i)review-?20', s)), len(re.findall('(?i)review-?19', s)))
    print(name, 'occurrences review20/review19', seen)
    assert counts is None or seen == counts, (name, seen)
    s = rename(rename(s, '20', '21'), '19', '20')
    for old, new, count in reps:
        assert s.count(old) == count, (name, old[:80], s.count(old)); s = s.replace(old, new)
    (OUT/name).write_text(s, encoding='utf-8', newline='\n')
    return s

def pin_line(name, prefix, value):
    p = OUT/name; t = p.read_text(encoding='utf-8')
    lines = t.split('\n'); hits = [i for i, l in enumerate(lines) if l.startswith(prefix)]
    # Whole-line replacement: one pinned value can be a substring of another line (IMAGE inside OLD_IMAGE).
    assert len(hits) == 1, (name, prefix); lines[hits[0]] = prefix + value
    p.write_text('\n'.join(lines), encoding='utf-8', newline='\n')

derive('switch.py', [
    ("FOLDER = 'creation-review21-switch-20261030-v1'", "FOLDER = 'creation-review21-switch-20261102-v1'", 1),
    ("creationReview18Live=True, creationReview20Live=True, creationReview21Live=(key == 'after')",
     "creationReview18Live=True, creationReview19Live=True, creationReview20Live=True, creationReview21Live=(key == 'after')", 1),
], (6, 6))
pin_line('switch.py', 'PREVIOUS_COMPLETE = ', repr(REVIEW20_COMPLETE))
derive('derive-runtime.py', [
    ("AFTER = '/srv/ido-mobile-candidate-v1/creation-review21-20261030-v1'", "AFTER = '/srv/ido-mobile-candidate-v1/creation-review21-20261102-v1'", 1),
], (3, 3))
pin_line('derive-runtime.py', 'PARENT = ', "'1f4234cd7dfbed0987f946dcc45891077c5e228799d946dc1d7cc0d9c5baee69'")
pin_line('derive-runtime.py', 'OLD_TEMPLATE = ', "'9c8ed6874118a83712286bc6e8128f7c697e72d0f4608f2b650f10b80f4b8c8c'")
pin_line('derive-runtime.py', 'OLD_IMAGE = ', "'sha256:4cc7ca22631edc7346cebe6213fcaeaa435e5e14bb421f1606b2fe2a803942fe'")
pin_line('derive-runtime.py', 'IMAGE = ', "'sha256:492f91094171fd50a6f84ed5f41c496559b7d077252691000d0e393cb3c0390c'  # observed creation-review-21 build receipt 2026-11-02")
pin_line('derive-runtime.py', 'IMAGE_SOURCE = ', "'75c4358d6545373648a671724ef5fcf913c5c564'")
derive('retention.py', [], (4, 8))
derive('run-template.py', [], (17, 2))
derive('prepare-switch.py', [
    ("HERE = 'ops/creation-review21-release-20261030/'", "HERE = 'ops/creation-review21-release-20261102/'", 1),
    ("IMAGE_ARCHIVE = 'deliverables/creation-review21-release-20261030-images-v1/creation-review21-images-20261030-v1.tar.gz'",
     "IMAGE_ARCHIVE = 'deliverables/creation-review21-release-20261102-images-v1/creation-review21-images-20261102-v1.tar.gz'", 1),
    ("FILENAME = 'creation-review21-switch-20261030-v1.py.gz'", "FILENAME = 'creation-review21-switch-20261102-v1.py.gz'", 1),
    ("unlicensedCharactersDeclined=True, modelCards=True,", "unlicensedCharactersDeclined=True, modelCards=True, accountDeletion=True, cleanupSettles=True,", 1),
], (16, 1))
pin_line('prepare-switch.py', 'IMAGE_ARCHIVE_SHA = ', "'470a37178979f3841f8b25f37634978223ea77aa2052cb6326c32efec189ea95'")
derive('test_switch.py', [], (10, 10))
for name in ('database.py', 'identity.py', 'native.py', 'nginx-real-ip.py', 'mobile-auth-catalog.json', 'mobile-auth-catalog.sql',
             'viewing-history-catalog.json', 'viewing-history-catalog.sql', 'viewing-history-install.sql'):
    (OUT/name).write_bytes((SRC/name).read_bytes())
print('derived')
