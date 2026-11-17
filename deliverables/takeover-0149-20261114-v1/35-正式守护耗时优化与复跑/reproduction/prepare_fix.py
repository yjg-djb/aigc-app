from pathlib import Path
P=Path(__file__).resolve().parent;O=Path('C:/Users/pp/Documents/Codex/ido-account-deletion/ops/launch-release-20261112');S=P/'sources';S.mkdir(exist_ok=True)
s=(P/'before/sealed/staged-owner.py').read_text(encoding='utf8')
a='''        fd = os.open(target, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC)
        try:
            info = os.fstat(fd)'''
b='''        return RuntimeInputs._read_file(target)

    @staticmethod
    def _read_file(target, *, dir_fd=None):
        fd = os.open(target, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC, dir_fd=dir_fd)
        try:
            info = os.fstat(fd)'''
assert s.count(a)==1;s=s.replace(a,b)
a='''    def recheck(self):
        self.verify_tree()
        for name, data in self.files.items():
            require(self.read(name) == data, 'STAGED_RUNTIME_CHANGED')'''
b='''    def recheck(self):
        self.verify_tree()
        # This pass holds fresh directory handles, not a cache across requests.
        # Read every file's bytes/metadata as before. Shared ancestors need one
        # checked handle per pass instead of one path walk per file. Compare
        # their path and descriptor identity again before returning.
        parents = {parent for name in self.files for parent in (self.root / name).parents}
        handles = {}
        def identity(info):
            return (info.st_dev, info.st_ino, info.st_mode, info.st_uid, info.st_gid)
        try:
            for parent in sorted(parents, key=lambda p: (len(p.parts), str(p))):
                info = parent.lstat()
                require(stat.S_ISDIR(info.st_mode) and not info.st_mode & 0o022
                        and info.st_uid == info.st_gid == 0, 'STAGED_RUNTIME_DIRECTORY')
                fd = os.open(parent, os.O_PATH | os.O_DIRECTORY | os.O_NOFOLLOW | os.O_CLOEXEC)
                handles[parent] = (fd, identity(info))
                require(identity(os.fstat(fd)) == identity(info), 'STAGED_RUNTIME_DIRECTORY_CHANGED')
            for name, data in self.files.items():
                target = self.root / name
                require(self._read_file(target.name, dir_fd=handles[target.parent][0]) == data,
                        'STAGED_RUNTIME_CHANGED')
            for parent, (fd, expected) in handles.items():
                require(identity(parent.lstat()) == identity(os.fstat(fd)) == expected,
                        'STAGED_RUNTIME_DIRECTORY_CHANGED')
        finally:
            for fd, _ in handles.values(): os.close(fd)'''
assert s.count(a)==1;s=s.replace(a,b)
start=s.index("        for path in self.root.rglob('*'):")
end=s.index("        require(observed == set(self.files)",start)
s=s[:start]+'''        pending = [(str(self.root), '')]
        while pending:
            directory, prefix = pending.pop()
            with os.scandir(directory) as entries:
                for entry in entries:
                    item = entry.stat(follow_symlinks=False)
                    relative = prefix + entry.name
                    require(entry.name != '__pycache__' and os.path.splitext(entry.name)[1] not in ('.pyc', '.pyo'),
                            'STAGED_RUNTIME_CACHE_FORBIDDEN')
                    if stat.S_ISDIR(item.st_mode):
                        require(item.st_uid == item.st_gid == 0 and not item.st_mode & 0o022, 'STAGED_RUNTIME_DIRECTORY')
                        directories.add(relative)
                        pending.append((entry.path, relative + '/'))
                    else:
                        require(stat.S_ISREG(item.st_mode), 'STAGED_RUNTIME_TREE_TYPE')
                        if relative == 'admission/open.json':
                            require(self.read(relative) == self.admission_record, 'STAGED_ADMISSION_RECORD_INVALID')
                            if hasattr(self, 'modules'):
                                require(self.modules['linux-admission'].RECORD == self.admission_record
                                        and self.modules['linux-admission'].verify() is True, 'STAGED_ADMISSION_RECORD_INVALID')
                            continue
                        observed.add(relative)
'''+s[end:]
compile(s,'staged-owner.py','exec');(S/'staged-owner.py').write_text(s,encoding='utf8',newline='\n')
print('Prepared per-pass anchored directory reads; no skipped file comparisons or cross-request cache.')
