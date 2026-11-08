"""Verify the original root-owned receipt on the server; never synthesize success from a screenshot."""
import os,stat,json,hashlib,re
def require(ok,code="UNIFIED_RECEIPT_REFUSED"):
    if ok is not True:raise ValueError(code)
def read_image_receipt():
    """Read the fixed root-owned build receipt through held directory descriptors (/var/tmp may be sticky-shared)."""
    directory_flags = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW | os.O_CLOEXEC
    descriptors, bindings = [], []
    identity = lambda m: (m.st_dev, m.st_ino, m.st_mode, m.st_uid, m.st_gid)
    try:
        fd = os.open('/', directory_flags)
        descriptors.append(fd)
        root = os.fstat(fd)
        require(root.st_uid == 0 and not root.st_mode & 0o022, 'MAINLINE_RECEIPT_ROOT_UNSAFE')
        for name in ('var', 'tmp', RECEIPT_FOLDER):
            parent = fd
            fd = os.open(name, directory_flags, dir_fd=parent)
            descriptors.append(fd)
            meta = os.fstat(fd)
            require(stat.S_ISDIR(meta.st_mode) and meta.st_uid == 0, 'MAINLINE_RECEIPT_DIRECTORY_UNSAFE')
            if name == 'tmp':
                require(not meta.st_mode & 0o022 or bool(meta.st_mode & stat.S_ISVTX), 'MAINLINE_RECEIPT_TMP_UNSAFE')
            elif name == 'var':
                require(not meta.st_mode & 0o022, 'MAINLINE_RECEIPT_PARENT_UNSAFE')
            else:
                require(stat.S_IMODE(meta.st_mode) == 0o700, 'MAINLINE_RECEIPT_JOB_UNSAFE')
            bindings.append((parent, name, fd, identity(meta)))
        directory = fd
        fd = os.open('receipt.json', os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC, dir_fd=directory)
        descriptors.append(fd)
        before = os.fstat(fd)
        require(stat.S_ISREG(before.st_mode) and before.st_uid == 0 and before.st_nlink == 1
                and stat.S_IMODE(before.st_mode) == 0o600 and 0 < before.st_size <= 16384, 'MAINLINE_RECEIPT_UNSAFE')
        chunks, remaining = [], 16385
        while remaining:
            chunk = os.read(fd, remaining)
            if not chunk: break
            chunks.append(chunk); remaining -= len(chunk)
        raw = b''.join(chunks)
        signature = lambda m: (*identity(m), m.st_nlink, m.st_size, m.st_mtime_ns, m.st_ctime_ns)
        require(len(raw) == before.st_size and signature(before) == signature(os.fstat(fd))
            == signature(os.stat('receipt.json', dir_fd=directory, follow_symlinks=False)), 'MAINLINE_RECEIPT_CHANGED')
        for parent, name, opened, original in bindings:
            require(original == identity(os.fstat(opened))
                == identity(os.stat(name, dir_fd=parent, follow_symlinks=False)), 'MAINLINE_RECEIPT_PATH_CHANGED')
        return raw
    finally:
        for fd in reversed(descriptors): os.close(fd)

# Appended to the reviewed descriptor-based reader (which returns bytes).
EXPECTED_RECEIPT_SHA='0e789e656d863b67a31e69f05d42479f31638504fe96ccf16615f9a4abc8282f'
RECEIPT_FOLDER='ido-unified-images-e6a90734c394-r2'

def unique(pairs):
    result={}
    for key,value in pairs:
        require(key not in result,'UNIFIED_DUPLICATE_RECEIPT_KEY');result[key]=value
    return result

def validate_original(raw,inputs,expected_sha=EXPECTED_RECEIPT_SHA):
    require(hashlib.sha256(raw).hexdigest()==expected_sha,'UNIFIED_ORIGINAL_RECEIPT_CHANGED')
    value=json.loads(raw,object_pairs_hook=unique)
    for key in ('apiImage','agentImage'):
        require(type(value.get(key)) is str and re.fullmatch('sha256:[a-f0-9]{64}',value[key]) is not None,'UNIFIED_RECEIPT_IMAGE_INVALID')
    expected=dict(apiImage=value['apiImage'],agentImage=value['agentImage'],apiParentImage=inputs['api']['parentImage'],
        agentParentImage=inputs['agent']['parentImage'],apiProof=inputs['api']['expectedProof'],agentProof=inputs['agent']['expectedProof'],
        sourceCommit=inputs['sourceCommit'],status='unified-images-built-not-deployed',imagesBuilt=2,mobileBuilds=0,
        databaseWrites=0,paidCalls=0,servicesChanged=False,runtime=dict(directory='/srv/ido-mobile-candidate-v1/creation-review32-20261106-v1',
          manifestSha256='b38d5af0c7157bfa56cea897fab162b30ffe7ca3df6fe24684edc12271e66501',
          templateSha256='21024cc9e49d519e8a63724464c5e6138424eb224a0eb7b49b84308b885ddc66',verifiedFiles=107))
    require(json.dumps(value,sort_keys=True,separators=(',',':'))==json.dumps(expected,sort_keys=True,separators=(',',':')),'UNIFIED_RECEIPT_PROOF_MISMATCH')
    require(value['apiImage']!=value['apiParentImage'] and value['agentImage']!=value['agentParentImage'],'UNIFIED_SUCCESSOR_REQUIRED')
    return value

def verified_receipt(inputs):
    return validate_original(read_image_receipt(),inputs)
