"""Archive the single completed pre-install return, preserving every original byte.

The sealed retry entry owns the existing host lock and supplies the original
recovery verifier. No service/DB operation or renewal of the old stop window.
Partial renames resume from the same manifest; unknown or new records refuse.
"""
import copy
import hashlib
import json
import os
import re
import stat

NAMES = tuple('purchase-' + name + '.json' for name in (
    'session', 'stop-intent', 'stop-dispatch', 'backup-intent',
    *('database-' + role + '-' + suffix for role in ('app-db', 'identity-db')
      for suffix in ('create', 'binding', 'start')),
    *('preinstall-return-' + suffix for suffix in
      ('intent', 'released', 'start-dispatch', 'open-intent', 'complete'))))
RECEIPTS = ('intent', 'released', 'start-dispatch', 'open-intent', 'complete')


def require(ok, code='PURCHASE_RETURN_ARCHIVE_REFUSED'):
    if ok is not True:raise ValueError(code)


def sha(raw):return hashlib.sha256(raw).hexdigest()


class ArchiveReturned:
    names = NAMES
    archive_name = 'returned-20261006-v1'

    def __init__(self, inputs, recovery_factory, source_directory, report):
        self.inputs,self.C=inputs,inputs.C
        self.factory,self.source_directory,self.report=recovery_factory,source_directory,report
        require(inputs.session is None and callable(recovery_factory) and callable(report))
        self.folder=self.C.PRIVATE/'completed-purchase-attempts'/self.archive_name
        self.manifest=self.folder/'manifest.json'
        self.complete=self.folder/'complete.json'
        self.progress_sha=sha(self.C.read(self.C.PRIVATE/'progress.json',mode=0o600))
        self.pins=None

    @staticmethod
    def exists(path):return path.exists() or path.is_symlink()

    def directory(self,path):
        info=path.lstat()
        require(stat.S_ISDIR(info.st_mode) and info.st_uid==0 and stat.S_IMODE(info.st_mode)==0o700)
        self.C.directory(path)

    def lease(self):
        require(self.inputs.lease() is True and self.inputs.journal.read() is None)
        require(sha(self.C.read(self.C.PRIVATE/'progress.json',mode=0o600))==self.progress_sha)
        require(not any(p.name.startswith('purchase-') and p.name not in self.names
                        for p in self.C.PRIVATE.iterdir()),'PURCHASE_ARCHIVE_UNKNOWN_RECORD')
        if self.exists(self.folder.parent):self.directory(self.folder.parent)
        if self.exists(self.folder):
            self.directory(self.folder)
            require(all(p.name in (*self.names,'manifest.json','complete.json') for p in self.folder.iterdir()))
        return True

    def location(self,name):
        require(name in self.names)
        original,archived=self.C.PRIVATE/name,self.folder/name
        here,there=self.exists(original),self.exists(archived)
        require(here != there,'PURCHASE_ARCHIVE_RECORD_MISSING_OR_DUPLICATED')
        require(not there or self.pins is not None)
        return original if here else archived

    def read(self,path,*args,**kwargs):
        if path.parent==self.C.PRIVATE and path.name in self.names:
            raw=self.C.read(self.location(path.name),mode=0o400)
            require(0<len(raw)<=65536)
            if self.pins is not None:
                require(self.pins[path.name]==dict(sha256=sha(raw),bytes=len(raw)),
                        'PURCHASE_ARCHIVE_RECORD_CHANGED')
            return raw
        return self.C.read(path,*args,**kwargs)

    def records(self):
        return {name:self.read(self.C.PRIVATE/name,mode=0o400) for name in self.names}

    def healthy_return(self):
        self.lease();self.records()
        owner=self
        class View:
            def __getattr__(self,name):return getattr(owner.C,name)
            read=staticmethod(owner.read)
            @staticmethod
            def write_new(*args,**kwargs):raise ValueError('PURCHASE_ARCHIVE_VERIFIER_CANNOT_WRITE')
        observed=copy.copy(self.inputs);observed.C=View()
        recovery=self.factory(observed,self.source_directory,self.report)
        require(recovery.base() is True)
        for suffix in RECEIPTS:require(recovery.receipt('preinstall-return-'+suffix) is True)
        require(not any(recovery.present(source) for source in recovery.handoff.sources.values()),
                'PURCHASE_ARCHIVE_MAINTENANCE_OWNER_PRESENT')
        require(recovery.health.verify_ready('before',True) is True)
        self.lease();self.records()
        return True

    def load_manifest(self):
        value=json.loads(self.C.read(self.manifest,mode=0o400))
        require(type(value) is dict and set(value)=={'format','progressSha256','sourceDirectory','files'})
        require(value['format']=='ido-purchase-returned-archive-v1'
                and value['progressSha256']==self.progress_sha
                and value['sourceDirectory']==self.source_directory and set(value['files'])==set(self.names))
        for pin in value['files'].values():
            require(type(pin) is dict and set(pin)=={'sha256','bytes'}
                    and type(pin['bytes']) is int and 0<pin['bytes']<=65536
                    and isinstance(pin['sha256'],str) and re.fullmatch('[a-f0-9]{64}',pin['sha256']) is not None)
        self.pins=value['files']
        return value

    def run(self):
        self.report('verify-completed-return-before-new-attempt');self.lease()
        if self.exists(self.manifest):
            manifest=self.load_manifest()
        else:
            require(not self.exists(self.complete))
            self.healthy_return()
            manifest=dict(format='ido-purchase-returned-archive-v1',progressSha256=self.progress_sha,
                sourceDirectory=self.source_directory,
                files={name:dict(sha256=sha(raw),bytes=len(raw)) for name,raw in self.records().items()})
            for folder in (self.folder.parent,self.folder):
                if not self.exists(folder):
                    folder.mkdir(mode=0o700);self.C.fsync_directory(folder.parent)
                self.directory(folder)
            self.C.write_new(self.manifest,self.C.canonical(manifest),0o400)
            require(self.load_manifest()==manifest)
        self.healthy_return()
        receipt=dict(format='ido-purchase-returned-archive-complete-v1',manifestSha256=sha(self.C.canonical(manifest)))
        if self.exists(self.complete):
            require(self.C.read(self.complete,mode=0o400)==self.C.canonical(receipt))
            require(not any(self.exists(self.C.PRIVATE/name) for name in self.names))
        else:
            self.report('archive-completed-return-records')
            for name in self.names:
                self.lease();self.records()
                original,archived=self.C.PRIVATE/name,self.folder/name
                if self.exists(original):
                    require(not self.exists(archived))
                    os.rename(original,archived)
                    self.C.fsync_directory(self.folder);self.C.fsync_directory(self.C.PRIVATE)
                require(self.read(original,mode=0o400)==self.C.read(archived,mode=0o400))
            self.healthy_return()
            self.C.write_new(self.complete,self.C.canonical(receipt),0o400)
        self.lease()
        return dict(status='purchase-returned-attempt-archived',archiveDirectory=str(self.folder),
                    records=len(self.names),originalBytesPreserved=True,servicesStopped=0,databaseWrites=0)
