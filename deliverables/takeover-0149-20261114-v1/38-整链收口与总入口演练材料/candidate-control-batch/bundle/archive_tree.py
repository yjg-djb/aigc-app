"""Bounded disk-backed projection of verified layers; no extraction/load/build.

The caller owns a new private directory. The database contains private paths and
metadata, never payload or runtime Config. No host CLI is provided. Limits are a
local library contract; a future host entry must freeze/tighten them.
"""
import decimal
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re
import sqlite3
import stat
import time

HERE = Path(__file__).resolve().parent
SPEC = importlib.util.spec_from_file_location('tree_archive_scanner', HERE/'archive_inspector.py')
A = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(A)
DEFAULT_LIMITS = dict(events=1000000, pathBytes=128*1024**2, finalPaths=250000,
                      dbBytes=512*1024**2, journalBytes=520*1024**2,
                      seconds=600, cacheKiB=32768)


def check(ok, code, category='unsupported-feature'):
    if not ok:
        raise A.Refused(code, category)


def integer(value, label):
    if type(value) is str:
        check(re.fullmatch(r'[0-9]{1,10}', value) is not None, 'TREE_'+label+'_UNSUPPORTED')
        value = int(value)
    check(type(value) is int and 0 <= value <= 0xffffffff, 'TREE_'+label+'_UNSUPPORTED')
    return value


def mtime_ns(value):
    check(type(value) is str and re.fullmatch(r'-?[0-9]{1,12}(?:\.[0-9]{1,12})?', value) is not None,
          'TREE_MTIME_UNSUPPORTED')
    with decimal.localcontext() as ctx:
        ctx.prec = 40
        exact = decimal.Decimal(value)*1000000000
        check(exact == exact.to_integral_value() and -(2**63) <= exact < 2**63,
              'TREE_MTIME_PRECISION_OR_RANGE_UNSUPPORTED')
        return str(int(exact))


def identity(value):
    return (value.st_dev, value.st_ino, value.st_mode, value.st_uid, value.st_gid)


def iter_records(db):
    """Private iterator: canonical records contain paths; never print directly."""
    sql = '''SELECT p.path,n.inode,n.kind,n.mode,n.uid,n.gid,n.mtime_ns,n.size,n.sha256,n.link
             FROM paths p JOIN nodes n ON n.inode=p.inode ORDER BY p.path'''
    for row in db.execute(sql):
        path, inode, kind, mode, uid, gid, mtime, size, sha, link = row
        record = dict(path=path.decode('utf-8'), kind=kind, mode=mode, uid=uid, gid=gid, mtimeNs=mtime)
        if kind == 'file':
            count, first = db.execute('SELECT count(*),min(path) FROM paths WHERE inode=?', (inode,)).fetchone()
            record.update(bytes=size, sha256=sha, hardlinkCount=count,
                          hardlinkGroup=first.decode('utf-8') if count > 1 else None)
        elif kind == 'symlink':
            record['target'] = link
        yield record


class Index:
    def __init__(self, workspace, limits, cancelled):
        self.workspace = Path(workspace)
        self.limits = dict(DEFAULT_LIMITS)
        if limits:
            check(set(limits) <= set(self.limits), 'TREE_LIMIT_KEYS', 'input')
            self.limits.update(limits)
        check(all(type(x) is int and x > 0 for x in self.limits.values()), 'TREE_LIMIT_VALUES', 'input')
        self.cancelled = cancelled or (lambda: False)
        self.started = time.monotonic()
        self.events = self.path_bytes = self.completed = 0
        self.layer = None
        self.db = None
        self.high_db = self.high_journal = 0
        self.root_explicit = False
        self.progress_error = None
        self.dir_before = self.workspace.lstat()
        check(stat.S_ISDIR(self.dir_before.st_mode) and not self.workspace.is_symlink(), 'TREE_PRIVATE_DIRECTORY_REQUIRED', 'input')
        if os.name != 'nt':
            check(self.dir_before.st_uid == os.geteuid() and stat.S_IMODE(self.dir_before.st_mode) == 0o700,
                  'TREE_PRIVATE_DIRECTORY_REQUIRED', 'input')
        check(not any(self.workspace.iterdir()), 'TREE_EMPTY_WORKSPACE_REQUIRED', 'input')
        self.path = self.workspace/'tree.sqlite'
        fd = os.open(self.path, os.O_CREAT | os.O_EXCL | os.O_WRONLY | getattr(os, 'O_NOFOLLOW', 0), 0o600)
        self.file_identity = identity(os.fstat(fd))
        os.close(fd)
        try:
            self.db = sqlite3.connect(self.path, isolation_level=None)
            self.db.execute('PRAGMA page_size=4096')
            self.db.execute('PRAGMA journal_mode=DELETE')
            self.db.execute('PRAGMA synchronous=FULL')
            self.db.execute('PRAGMA mmap_size=0')
            self.db.execute('PRAGMA cache_size=-'+str(self.limits['cacheKiB']))
            # All potentially large ordering uses explicit indexes; no TEMP sort.
            self.db.execute('PRAGMA temp_store=MEMORY')
            self.db.execute('PRAGMA automatic_index=OFF')
            self.db.execute('PRAGMA max_page_count='+str(max(1, self.limits['dbBytes']//4096)))
            self.db.executescript('''
                CREATE TABLE state(name TEXT PRIMARY KEY,value TEXT NOT NULL);
                INSERT INTO state VALUES('finalized','false');
                CREATE TABLE nodes(inode INTEGER PRIMARY KEY,kind TEXT,mode INTEGER,uid INTEGER,gid INTEGER,
                  mtime_ns TEXT,size INTEGER,sha256 TEXT,link TEXT,origin_layer INTEGER,origin_offset INTEGER);
                CREATE TABLE paths(path BLOB PRIMARY KEY,inode INTEGER NOT NULL) WITHOUT ROWID;
                CREATE INDEX paths_inode ON paths(inode,path);
                CREATE TABLE events(seq INTEGER PRIMARY KEY,path BLOB UNIQUE,body TEXT);
            ''')
            self.db.set_progress_handler(self.progress, 1000)
            self.guard()
        except BaseException:
            if self.db:
                self.db.close()
            raise

    def progress(self):
        try:
            self.guard()
        except A.Refused as error:
            self.progress_error = error
            return 1
        return 0

    def guard(self):
        check(not self.cancelled(), 'TREE_CANCELLED', 'resource')
        check(time.monotonic()-self.started <= self.limits['seconds'], 'TREE_TIME_LIMIT', 'resource')
        check(identity(self.workspace.lstat()) == identity(self.dir_before), 'TREE_WORKSPACE_CHANGED', 'input')
        check(identity(self.path.lstat()) == self.file_identity, 'TREE_INDEX_CHANGED', 'input')
        size = self.path.stat().st_size
        journal = self.workspace/'tree.sqlite-journal'
        journal_size = journal.stat().st_size if journal.exists() else 0
        self.high_db, self.high_journal = max(self.high_db, size), max(self.high_journal, journal_size)
        check(size <= self.limits['dbBytes'] and journal_size <= self.limits['journalBytes'], 'TREE_DISK_LIMIT', 'resource')

    def begin_layer(self, number, expected):
        self.guard()
        check(number == self.completed, 'TREE_LAYER_ORDER', 'integrity')
        self.layer = number
        self.db.execute('BEGIN IMMEDIATE')
        self.db.execute('DELETE FROM events')

    def member(self, event):
        self.guard()
        self.events += 1
        self.path_bytes += len(event['path'].encode('utf-8')) + len(event['link'].encode('utf-8'))
        check(self.events <= self.limits['events'] and self.path_bytes <= self.limits['pathBytes'], 'TREE_EVENT_LIMIT', 'resource')
        check(event['kind'] in ('file', 'directory', 'symlink', 'hardlink'), 'TREE_SPECIAL_UNSUPPORTED')
        check(set(event['paxKeys']) <= {'path', 'linkpath', 'mtime', 'uid', 'gid', 'size'}, 'TREE_PAX_UNSUPPORTED')
        check(type(event['mode']) is int and 0 <= event['mode'] <= 0o7777, 'TREE_MODE_UNSUPPORTED')
        event = dict(event)
        event.update(uid=integer(event['uid'], 'UID'), gid=integer(event['gid'], 'GID'), mtimeNs=mtime_ns(event.pop('mtime')))
        check(event['kind'] == 'file' or event['size'] == 0, 'TREE_NONFILE_BODY_UNSUPPORTED')
        check('\x00' not in event['link'], 'TREE_LINK_NUL_UNSUPPORTED')
        try:
            self.db.execute('INSERT INTO events(path,body) VALUES(?,?)',
                            (event['path'].encode('utf-8'), json.dumps(event, separators=(',', ':'))))
        except sqlite3.IntegrityError:
            raise A.Unsupported('TREE_DUPLICATE_PATH_UNSUPPORTED') from None

    def lookup(self, path):
        return self.db.execute('SELECT n.* FROM paths p JOIN nodes n ON p.inode=n.inode WHERE p.path=?', (path,)).fetchone()

    def delete(self, path, children_only=False):
        if not path:
            check(children_only, 'TREE_ROOT_REPLACE_UNSUPPORTED')
            self.db.execute("DELETE FROM paths WHERE path!=x''")
        else:
            self.db.execute('DELETE FROM paths WHERE path>=? AND path<?', (path+b'/', path+b'0'))
            if not children_only:
                self.db.execute('DELETE FROM paths WHERE path=?', (path,))

    def parents(self, path):
        current = path.rpartition(b'/')[0]
        while current:
            found = self.lookup(current)
            check(found is not None and found[1] == 'directory', 'TREE_PARENT_NOT_EXPLICIT_DIRECTORY')
            current = current.rpartition(b'/')[0]

    def end_layer(self, report):
        self.guard()
        check(report['diffIdVerified'] and report['tarScanComplete'] and not report['unsupportedFeatures'],
              'TREE_LAYER_FEATURES_UNSUPPORTED')
        # Creating/removing directory entries changes their parent's mtime.
        # Without a same-layer directory header, that timestamp depends on the
        # engine's apply time and cannot be recovered from the archive. A header
        # may occur later: engines restore explicit directory times after apply.
        # Root-mount metadata is never a runtime-equivalence claim of this index.
        for path, raw in self.db.execute('SELECT path,body FROM events ORDER BY seq'):
            event = json.loads(raw)
            parent = path.rpartition(b'/')[0]
            old = self.lookup(path)
            metadata_only = old and old[1] == 'directory' and event['kind'] == 'directory'
            if parent and not metadata_only:
                header = self.db.execute('SELECT body FROM events WHERE path=?', (parent,)).fetchone()
                current = self.lookup(parent)
                declared = header is not None and json.loads(header[0])['kind'] == 'directory'
                check(declared or (current and current[1] == 'directory'), 'TREE_PARENT_NOT_EXPLICIT_DIRECTORY')
                check(declared, 'TREE_PARENT_MTIME_UNRESOLVED')
        # Whiteouts see only the lower tree, regardless of their tar ordering.
        for path, raw in self.db.execute('SELECT path,body FROM events ORDER BY seq'):
            base = path.rsplit(b'/', 1)[-1]
            if base.startswith(b'.wh.'):
                event = json.loads(raw)
                check(event['kind'] == 'file' and event['size'] == 0 and base != b'.wh.', 'TREE_WHITEOUT_UNSUPPORTED')
                parent = path.rpartition(b'/')[0]
                if parent:
                    lower = self.lookup(parent)
                    same = self.db.execute('SELECT body FROM events WHERE path=?', (parent,)).fetchone()
                    check((lower and lower[1] == 'directory') or (same and json.loads(same[0])['kind'] == 'directory'),
                          'TREE_WHITEOUT_PARENT_UNSUPPORTED')
                if base == b'.wh..wh..opq':
                    self.delete(parent, children_only=True)
                else:
                    check(not base.startswith(b'.wh..wh.'), 'TREE_WHITEOUT_RESERVED_UNSUPPORTED')
                    self.delete((parent+b'/' if parent else b'')+base[4:])
        for path, raw in self.db.execute('SELECT path,body FROM events ORDER BY seq'):
            if path.rsplit(b'/', 1)[-1].startswith(b'.wh.'):
                continue
            event = json.loads(raw)
            self.parents(path)
            old = self.lookup(path)
            kind = event['kind']
            if not path:
                check(kind == 'directory', 'TREE_ROOT_NOT_DIRECTORY')
                self.root_explicit = True
            if kind == 'hardlink':
                target = A.normalized(event['link'], A.Budget()).encode('utf-8')
                self.parents(target)
                row = self.lookup(target)
                check(row is not None and row[1] == 'file' and row[9] == self.layer,
                      'TREE_HARDLINK_TARGET_UNSUPPORTED')
                check((event['mode'], event['uid'], event['gid'], event['mtimeNs']) == (row[2], row[3], row[4], row[5]),
                      'TREE_HARDLINK_METADATA_UNSUPPORTED')
                self.delete(path)
                self.db.execute('INSERT INTO paths VALUES(?,?)', (path, row[0]))
                continue
            if not (old and old[1] == 'directory' and kind == 'directory'):
                self.delete(path) if path else None
            else:
                self.db.execute('DELETE FROM paths WHERE path=?', (path,))
            row = (kind,event['mode'],event['uid'],event['gid'],event['mtimeNs'],
                   event['size'],event['sha256'] if kind == 'file' else None,
                   event['link'] if kind == 'symlink' else None,self.layer,event['offset'])
            inode = self.db.execute('''INSERT INTO nodes(kind,mode,uid,gid,mtime_ns,size,sha256,link,origin_layer,origin_offset)
                                       VALUES(?,?,?,?,?,?,?,?,?,?)''', row).lastrowid
            self.db.execute('INSERT INTO paths VALUES(?,?)', (path,inode))
        self.db.execute('DELETE FROM nodes WHERE NOT EXISTS(SELECT 1 FROM paths WHERE paths.inode=nodes.inode)')
        count = self.db.execute('SELECT count(*) FROM paths').fetchone()[0]
        check(count <= self.limits['finalPaths'], 'TREE_FINAL_PATH_LIMIT', 'resource')
        self.guard()
        self.db.execute('INSERT OR REPLACE INTO state VALUES(?,?)', ('completedLayers',str(self.completed+1)))
        self.db.execute('COMMIT')
        self.completed += 1

    def seal(self, archive):
        self.guard()
        digest, count = hashlib.sha256(), 0
        for record in iter_records(self.db):
            self.guard()
            raw = A.canonical(record)
            digest.update(len(raw).to_bytes(8,'big'))
            digest.update(raw)
            count += 1
        tree_sha = digest.hexdigest()
        self.db.execute('BEGIN IMMEDIATE')
        for name, value in {'finalized':'true', 'treeSha256':tree_sha, 'archiveSha256':archive['archiveSha256'],
                            'imageId':archive['daemonImageId'], 'rootMetadataExplicit':str(self.root_explicit).lower()}.items():
            self.db.execute('INSERT OR REPLACE INTO state VALUES(?,?)',(name,value))
        self.guard()
        self.db.execute('COMMIT')
        self.guard()
        groups = self.db.execute('SELECT count(*) FROM (SELECT inode FROM paths GROUP BY inode HAVING count(*)>1)').fetchone()[0]
        return dict(treeSha256=tree_sha, finalPaths=count, hardlinkGroups=groups, rootMetadataExplicit=self.root_explicit)

    def close(self):
        if self.db:
            self.db.set_progress_handler(None,0)
            if self.db.in_transaction:
                self.db.execute('ROLLBACK')
            self.db.close()
            self.db = None


def project_archive(source, binding, workspace, limits=None, archive_limits=None, cancelled=None):
    report = dict(format='ido-image-tree-projection-v1', status='tree-projection-refused',
                  treeProjectionComplete=False, fullFilesystemEquivalenceVerified=False,
                  payloadCollected=False, flattenReady=False, buildReady=False, deploymentReady=False,
                  hostArchiveVerified=False, imageLoaded=False, filesExtracted=0,
                  containersCreated=0, serverChanged=False, databaseWritesToBusiness=0,
                  privateIndexWritesAttempted=True, parserWritesAreSeparateFromIndexWrites=True,
                  workspaceReusable=False, persistedFinalizedFlagIsAuthority=False,
                  rootMetadataScope='archive-header-only-not-runtime-root-mount',
                  hardlinkCountScope='visible-aliases-not-native-overlay-st_nlink')
    index = None
    try:
        index = Index(workspace,limits,cancelled)
        archive = A.inspect_archive(source,binding,archive_limits,cancelled,event_sink=index)
        report['archive'] = archive
        if archive['status'] != 'archive-inventory-verified':
            raise A.Refused(archive.get('code','TREE_ARCHIVE_NOT_SUPPORTED'),archive.get('reasonCategory','unsupported-feature'))
        check(index.completed == archive['layerCount'], 'TREE_LAYER_COUNT_MISMATCH', 'integrity')
        report.update(index.seal(archive), status='tree-projection-complete', treeProjectionComplete=True)
    except A.Refused as error:
        report.update(code=error.code,reasonCategory=error.category)
    except sqlite3.Error as error:
        prior = index.progress_error if index else None
        report.update(code=prior.code if prior else 'TREE_SQLITE_LIMIT_OR_IO', reasonCategory=prior.category if prior else 'resource')
    except (OSError,ValueError,TypeError,KeyError,decimal.InvalidOperation):
        report.update(code='TREE_INPUT_OR_IO_FAILED',reasonCategory='input')
    finally:
        if index:
            report.update(eventsSeen=index.events,pathBytesSeen=index.path_bytes,completedLayers=index.completed,
                          indexBytesHighWater=index.high_db,journalBytesHighWater=index.high_journal)
            try:
                index.close()
            except sqlite3.Error:
                report.update(status='tree-projection-refused',treeProjectionComplete=False,
                              code='TREE_INDEX_CLOSE_FAILED',reasonCategory='resource')
    return report
