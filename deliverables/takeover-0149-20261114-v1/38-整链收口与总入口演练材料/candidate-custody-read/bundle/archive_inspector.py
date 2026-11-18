"""Bounded, read-only archive parsing; no extraction, daemon access or host entry.

The caller supplies an already-open archive and an in-process inspect binding.
Docker containerd IDs may identify an index/manifest, not the config JSON.
Passing this inventory never authorizes flattening, loading or deployment.
"""
import gzip
import hashlib
import io
import json
import os
import re
import tarfile
import time
import zlib

INDEX_TYPES = {'application/vnd.oci.image.index.v1+json', 'application/vnd.docker.distribution.manifest.list.v2+json'}
MANIFEST_TYPES = {'application/vnd.oci.image.manifest.v1+json', 'application/vnd.docker.distribution.manifest.v2+json'}
CONFIG_TYPES = {'application/vnd.oci.image.config.v1+json', 'application/vnd.docker.container.image.v1+json'}
TAR_TYPES = {'application/vnd.oci.image.layer.v1.tar', 'application/vnd.docker.image.rootfs.diff.tar'}
GZIP_TYPES = {'application/vnd.oci.image.layer.v1.tar+gzip', 'application/vnd.docker.image.rootfs.diff.tar.gzip'}
DIGEST = re.compile(r'sha256:[a-f0-9]{64}\Z')
DEFAULT_LIMITS = dict(archiveBytes=1024**3, expandedBytes=4*1024**3, layers=512,
                      outerMembers=8192, layerMembers=250000, pathBytes=16*1024**2,
                      pathLength=4096, jsonBytes=4*1024**2, extensionBytes=256*1024,
                      seconds=600, indexDepth=4, manifests=64)
CHUNK = 65536


class Refused(ValueError):
    def __init__(self, code, category='integrity'):
        super().__init__(code)
        self.code, self.category = code, category


class Unsupported(Refused):
    def __init__(self, code):
        super().__init__(code, 'unsupported-feature')


def require(ok, code, category='integrity'):
    if not ok:
        raise Refused(code, category)


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':'), allow_nan=False).encode()


def json_value(raw, limit):
    require(len(raw) <= limit, 'ARCHIVE_JSON_LIMIT', 'resource')
    def unique(pairs):
        value = {}
        for key, item in pairs:
            require(key not in value, 'ARCHIVE_JSON_DUPLICATE')
            value[key] = item
        return value
    try:
        return json.loads(raw, object_pairs_hook=unique,
                          parse_constant=lambda _: (_ for _ in ()).throw(Refused('ARCHIVE_JSON_NONFINITE')))
    except (UnicodeError, json.JSONDecodeError, RecursionError):
        raise Refused('ARCHIVE_JSON_INVALID') from None


class Budget:
    def __init__(self, limits=None, cancelled=None):
        self.limits = dict(DEFAULT_LIMITS)
        if limits:
            require(set(limits) <= set(self.limits), 'ARCHIVE_LIMIT_KEYS', 'input')
            self.limits.update(limits)
        require(all(type(x) is int and x > 0 for x in self.limits.values()), 'ARCHIVE_LIMIT_VALUES', 'input')
        self.started = time.monotonic()
        self.expanded = 0
        self.cancelled = cancelled or (lambda: False)

    def check(self):
        require(not self.cancelled(), 'ARCHIVE_CANCELLED', 'resource')
        require(time.monotonic()-self.started <= self.limits['seconds'], 'ARCHIVE_TIME_LIMIT', 'resource')


class Slice:
    def __init__(self, source, offset, size, budget):
        self.source, self.offset, self.size, self.position, self.budget = source, offset, size, 0, budget

    def read(self, size=-1):
        self.budget.check()
        require(type(size) is int and size >= 0, 'ARCHIVE_UNBOUNDED_READ', 'input')
        # gzip may request 128 KiB; a file-like short read keeps our 64 KiB cap.
        size = min(size, CHUNK, self.size-self.position)
        self.source.seek(self.offset+self.position)
        raw = self.source.read(size)
        require(type(raw) is bytes and len(raw) == size, 'ARCHIVE_TRUNCATED')
        self.position += len(raw)
        return raw


class Hashed:
    def __init__(self, source, budget, expanded=False):
        self.source, self.budget, self.expanded = source, budget, expanded
        self.position, self.hash = 0, hashlib.sha256()

    def read(self, size):
        self.budget.check()
        require(type(size) is int and 0 <= size <= CHUNK, 'ARCHIVE_UNBOUNDED_READ', 'input')
        raw = self.source.read(size)
        require(type(raw) is bytes, 'ARCHIVE_STREAM_TYPE', 'input')
        if self.expanded:
            self.budget.expanded += len(raw)
            require(self.budget.expanded <= self.budget.limits['expandedBytes'], 'ARCHIVE_EXPANSION_LIMIT', 'resource')
        self.position += len(raw)
        self.hash.update(raw)
        return raw


def read_exact(stream, count, allow_eof=False):
    chunks, size = [], 0
    while size < count:
        raw = stream.read(min(CHUNK, count-size))
        if not raw:
            require(allow_eof and size == 0, 'ARCHIVE_TRUNCATED')
            return b''
        chunks.append(raw)
        size += len(raw)
    return b''.join(chunks)


def consume(stream, count, digest=None):
    while count:
        raw = read_exact(stream, min(CHUNK, count))
        if digest is not None:
            digest.update(raw)
        count -= len(raw)


def normalized(value, budget):
    require(type(value) is str and len(value.encode('utf-8')) <= budget.limits['pathLength'], 'ARCHIVE_PATH_LIMIT', 'resource')
    while value.startswith('./'):
        value = value[2:]
    value = value.rstrip('/')
    if value in ('', '.'):
        return ''
    require(not value.startswith('/') and '\\' not in value and '\x00' not in value
            and all(part not in ('', '.', '..') for part in value.split('/')), 'ARCHIVE_PATH_UNSAFE', 'archive-shape')
    return value


def pax_values(raw):
    result, offset, duplicate = {}, 0, False
    while offset < len(raw):
        space = raw.find(b' ', offset, offset+24)
        require(space > offset and raw[offset:space].isdigit(), 'ARCHIVE_PAX_INVALID', 'archive-shape')
        length = int(raw[offset:space])
        require(length > space-offset+2 and offset+length <= len(raw), 'ARCHIVE_PAX_INVALID', 'archive-shape')
        record = raw[space+1:offset+length]
        require(record.endswith(b'\n') and b'=' in record, 'ARCHIVE_PAX_INVALID', 'archive-shape')
        try:
            key, value = record[:-1].decode('utf-8').split('=', 1)
        except UnicodeError:
            raise Unsupported('ARCHIVE_PAX_ENCODING_UNSUPPORTED') from None
        require(key and '\x00' not in key+value, 'ARCHIVE_PAX_INVALID', 'archive-shape')
        duplicate |= key in result
        result[key] = value
        offset += length
    return result, duplicate


def scan_tar(stream, budget, outer=False, member_callback=None, event_callback=None):
    """Parse headers ourselves so extension sizes are bounded before allocation."""
    seen, types, features, global_pax, pending = set(), {}, {}, {}, {}
    members = path_bytes = headers = 0
    unsupported = set()
    def feature(name, blocked=False):
        features[name] = features.get(name, 0)+1
        if blocked:
            unsupported.add(name)
    while True:
        header = read_exact(stream, 512, allow_eof=True)
        require(header, 'ARCHIVE_TAR_END_MISSING', 'archive-shape')
        if header == b'\0'*512:
            require(read_exact(stream, 512) == b'\0'*512, 'ARCHIVE_TAR_END_INVALID', 'archive-shape')
            require(not pending, 'ARCHIVE_TAR_DANGLING_EXTENSION', 'archive-shape')
            while True:
                trailing = stream.read(CHUNK)
                if not trailing:
                    break
                require(not trailing.strip(b'\0'), 'ARCHIVE_TAR_TRAILING_DATA', 'archive-shape')
            return dict(members=members, features=features, unsupportedFeatures=sorted(unsupported), tarScanComplete=True)
        try:
            info = tarfile.TarInfo.frombuf(header, 'utf-8', 'strict')
        except UnicodeError:
            raise Unsupported('ARCHIVE_TAR_NAME_ENCODING_UNSUPPORTED') from None
        except (tarfile.HeaderError, ValueError):
            raise Refused('ARCHIVE_TAR_HEADER_INVALID', 'archive-shape') from None
        require(info.size >= 0, 'ARCHIVE_TAR_SIZE_INVALID', 'archive-shape')
        headers += 1
        require(headers <= budget.limits['outerMembers' if outer else 'layerMembers'], 'ARCHIVE_HEADER_LIMIT', 'resource')
        if info.type in (tarfile.XHDTYPE, tarfile.XGLTYPE, tarfile.GNUTYPE_LONGNAME, tarfile.GNUTYPE_LONGLINK):
            require(info.size <= budget.limits['extensionBytes'], 'ARCHIVE_EXTENSION_LIMIT', 'resource')
            body = read_exact(stream, info.size)
            consume(stream, (-info.size) % 512)
            if info.type in (tarfile.XHDTYPE, tarfile.XGLTYPE):
                values, duplicate = pax_values(body)
                if duplicate:
                    feature('pax-duplicate-key', True)
                if info.type == tarfile.XGLTYPE:
                    global_pax.update(values)
                    feature('global-pax', True)
                else:
                    pending.update(values)
                require(len(canonical(global_pax)) <= budget.limits['extensionBytes'] and len(canonical(pending)) <= budget.limits['extensionBytes'], 'ARCHIVE_EXTENSION_MAP_LIMIT', 'resource')
                for key in values:
                    feature('pax-xattr' if key.startswith(('SCHILY.xattr.', 'LIBARCHIVE.xattr.')) else
                            'pax-sparse' if 'sparse' in key.lower() else 'pax-standard' if key in ('path', 'linkpath', 'mtime', 'uid', 'gid', 'size') else 'pax-other',
                            key not in ('path', 'linkpath', 'mtime', 'uid', 'gid', 'size'))
            else:
                try:
                    text = body.rstrip(b'\0').decode('utf-8')
                except UnicodeError:
                    raise Unsupported('ARCHIVE_GNU_NAME_ENCODING_UNSUPPORTED') from None
                pending['path' if info.type == tarfile.GNUTYPE_LONGNAME else 'linkpath'] = text
                feature('gnu-long-name')
            continue
        values = {**global_pax, **pending}
        pending = {}
        name = normalized(values.get('path', info.name), budget)
        link = values.get('linkpath', info.linkname)
        size = info.size
        if 'size' in values:
            require(re.fullmatch(r'[0-9]{1,20}', values['size']) is not None, 'ARCHIVE_PAX_SIZE_INVALID', 'archive-shape')
            size = int(values['size'])
        members += 1
        path_bytes += len(name.encode())
        require(members <= budget.limits['outerMembers' if outer else 'layerMembers'] and path_bytes <= budget.limits['pathBytes'], 'ARCHIVE_MEMBER_LIMIT', 'resource')
        if name in seen:
            require(not outer, 'ARCHIVE_OUTER_DUPLICATE_PATH', 'archive-shape')
            feature('duplicate-layer-path', True)
        seen.add(name)
        if info.type == tarfile.GNUTYPE_SPARSE or any('sparse' in key.lower() for key in values):
            raise Unsupported('ARCHIVE_SPARSE_SCAN_UNSUPPORTED')
        kind = 'file' if info.isfile() else 'directory' if info.isdir() else 'symlink' if info.issym() else 'hardlink' if info.islnk() else 'special'
        if outer:
            require(kind in ('file', 'directory'), 'ARCHIVE_OUTER_LINK_OR_SPECIAL', 'archive-shape')
            require(not values or set(values) <= {'path', 'mtime', 'uid', 'gid', 'size'}, 'ARCHIVE_OUTER_EXTENSION_UNSUPPORTED', 'unsupported-feature')
        else:
            feature(kind)
            if kind == 'special':
                feature('special-node', True)
            if kind in ('symlink', 'hardlink'):
                require(len(link.encode()) <= budget.limits['pathLength'], 'ARCHIVE_LINK_LIMIT', 'resource')
            if kind == 'hardlink':
                try:
                    target = normalized(link, budget)
                    if types.get(target) != 'file':
                        feature('hardlink-forward-or-lower-or-nonfile', True)
                except Refused as error:
                    if error.category == 'resource':
                        raise
                    feature('hardlink-outside-root', True)
            parent = name.rpartition('/')[0]
            while parent:
                if types.get(parent) in ('symlink', 'hardlink'):
                    feature('member-below-link', True)
                parent = parent.rpartition('/')[0]
            base = name.rsplit('/', 1)[-1]
            if base.startswith('.wh.'):
                feature('opaque-whiteout' if base == '.wh..wh..opq' else 'whiteout')
                if kind != 'file' or size != 0 or base == '.wh.':
                    feature('whiteout-shape-unsupported', True)
        types[name] = kind
        require(size <= budget.limits['archiveBytes' if outer else 'expandedBytes'], 'ARCHIVE_MEMBER_SIZE_LIMIT', 'resource')
        offset = stream.position
        digest = hashlib.sha256()
        consume(stream, size, digest)
        consume(stream, (-size) % 512)
        if member_callback:
            member_callback(name, kind, offset, size, digest.hexdigest())
        if event_callback:
            # Private sink: metadata and offsets only, never content or Config.
            event_callback(dict(path=name, kind=kind, offset=offset, size=size,
                                sha256=digest.hexdigest(), mode=info.mode,
                                uid=values.get('uid', info.uid), gid=values.get('gid', info.gid),
                                mtime=values.get('mtime', str(info.mtime)), link=link,
                                paxKeys=tuple(sorted(values))))


def archive_members(source, size, budget):
    rows = {}
    stream = Hashed(Slice(source, 0, size, budget), budget)
    def record(name, kind, offset, count, digest):
        if kind == 'file':
            rows[name] = dict(offset=offset, size=count, sha256=digest)
            if name.startswith('blobs/sha256/'):
                require(re.fullmatch(r'blobs/sha256/[a-f0-9]{64}', name) is not None and name.rsplit('/', 1)[-1] == digest, 'ARCHIVE_BLOB_DIGEST_MISMATCH')
    inventory = scan_tar(stream, budget, True, record)
    return rows, stream.hash.hexdigest(), inventory


def _inspect(source, binding, budget, report, event_sink=None):
    require(type(binding) is dict and set(binding) == {'imageId', 'os', 'architecture', 'diffIds', 'configSha256', 'argsEscaped'}, 'ARCHIVE_BINDING_FIELDS', 'input')
    require(type(binding['imageId']) is str and DIGEST.fullmatch(binding['imageId']) and binding['os'] == 'linux' and binding['architecture'] == 'amd64', 'ARCHIVE_BINDING_PLATFORM', 'input')
    require(type(binding['diffIds']) is list and 0 < len(binding['diffIds']) <= budget.limits['layers'] and all(type(v) is str and DIGEST.fullmatch(v) for v in binding['diffIds']), 'ARCHIVE_BINDING_DIFFIDS', 'input')
    escaped_binding = binding['argsEscaped']
    require(type(binding['configSha256']) is str and re.fullmatch(r'[a-f0-9]{64}', binding['configSha256'])
            and type(escaped_binding) is dict and type(escaped_binding.get('present')) is bool
            and (set(escaped_binding) == {'present'} if not escaped_binding['present'] else set(escaped_binding) == {'present', 'value'} and type(escaped_binding['value']) is bool), 'ARCHIVE_BINDING_CONFIG', 'input')
    source.seek(0, 2)
    size = source.tell()
    require(0 < size <= budget.limits['archiveBytes'], 'ARCHIVE_SIZE_LIMIT', 'resource')
    members, digest, outer = archive_members(source, size, budget)
    report.update(archiveBytes=size, archiveSha256=digest, outerMembers=outer['members'], outerBlobDigestsVerified=True)
    def raw(name):
        require(name in members, 'ARCHIVE_MEMBER_MISSING')
        row = members[name]
        require(row['size'] <= budget.limits['jsonBytes'], 'ARCHIVE_JSON_LIMIT', 'resource')
        return read_exact(Slice(source, row['offset'], row['size'], budget), row['size'])
    def obj(name):
        return json_value(raw(name), budget.limits['jsonBytes'])
    def descriptor(value, media=None):
        require(type(value) is dict and type(value.get('digest')) is str and type(value.get('size')) is int and value['size'] >= 0 and type(value.get('mediaType')) is str, 'ARCHIVE_DESCRIPTOR_INVALID')
        if not value['digest'].startswith('sha256:'):
            raise Unsupported('ARCHIVE_DIGEST_ALGORITHM_UNSUPPORTED')
        require(DIGEST.fullmatch(value['digest']), 'ARCHIVE_DESCRIPTOR_INVALID')
        if media is not None and value['mediaType'] not in media:
            raise Unsupported('ARCHIVE_DESCRIPTOR_MEDIA_UNSUPPORTED')
        name = 'blobs/sha256/'+value['digest'][7:]
        require(name in members and members[name]['size'] == value['size'] and members[name]['sha256'] == value['digest'][7:], 'ARCHIVE_DESCRIPTOR_BINDING')
        return name
    config_name, layer_descriptors = None, None
    if 'oci-layout' in members or 'index.json' in members:
        report['archiveFormat'] = 'oci-layout-with-docker-compatibility' if 'manifest.json' in members else 'oci-layout'
        layout, index = obj('oci-layout'), obj('index.json')
        require(type(layout) is dict and layout.get('imageLayoutVersion') == '1.0.0' and type(index) is dict and index.get('schemaVersion') == 2 and type(index.get('manifests')) is list, 'ARCHIVE_OCI_LAYOUT_INVALID')
        roots = [d for d in index['manifests'] if type(d) is dict and d.get('digest') == binding['imageId']]
        require(len(roots) == 1, 'ARCHIVE_DAEMON_ID_NOT_UNIQUE_ROOT')
        selected, visited = [], set()
        def walk(desc, depth):
            require(depth <= budget.limits['indexDepth'] and len(visited) < budget.limits['manifests'], 'ARCHIVE_INDEX_LIMIT', 'resource')
            name = descriptor(desc, INDEX_TYPES | MANIFEST_TYPES)
            require(desc['digest'] not in visited, 'ARCHIVE_INDEX_CYCLE_OR_DUPLICATE', 'archive-shape')
            visited.add(desc['digest'])
            value = obj(name)
            require(type(value) is dict and value.get('schemaVersion') == 2, 'ARCHIVE_MANIFEST_SHAPE')
            if desc['mediaType'] in INDEX_TYPES:
                require(type(value.get('manifests')) is list, 'ARCHIVE_INDEX_SHAPE')
                for child in value['manifests']:
                    require(type(child) is dict, 'ARCHIVE_DESCRIPTOR_INVALID')
                    platform = child.get('platform')
                    if platform is not None:
                        require(type(platform) is dict, 'ARCHIVE_PLATFORM_SHAPE')
                        if platform.get('os') != 'linux' or platform.get('architecture') != 'amd64' or platform.get('variant') not in (None, ''):
                            continue
                    walk(child, depth+1)
            else:
                selected.append((desc, value))
        walk(roots[0], 0)
        require(len(selected) == 1, 'ARCHIVE_PLATFORM_MANIFEST_AMBIGUOUS')
        selected_desc, manifest = selected[0]
        config_name = descriptor(manifest.get('config'), CONFIG_TYPES)
        require(type(manifest.get('layers')) is list and len(manifest['layers']) <= budget.limits['layers'], 'ARCHIVE_LAYER_COUNT')
        layer_descriptors = [(descriptor(d), d['mediaType']) for d in manifest['layers']]
        report.update(daemonIdKind='index' if roots[0]['mediaType'] in INDEX_TYPES else 'manifest',
                      daemonImageId=binding['imageId'], selectedManifestDigest=selected_desc['digest'],
                      selectedPlatformOnly=True, descriptorChainVerified=True)
    else:
        report['archiveFormat'] = 'docker-save-classic'
        manifest = obj('manifest.json')
        require(type(manifest) is list and len(manifest) <= budget.limits['manifests'], 'ARCHIVE_DOCKER_MANIFEST_SHAPE')
        selected = []
        for entry in manifest:
            require(type(entry) is dict and type(entry.get('Config')) is str and type(entry.get('Layers')) is list, 'ARCHIVE_DOCKER_MANIFEST_SHAPE')
            name = normalized(entry['Config'], budget)
            require(name in members, 'ARCHIVE_CONFIG_MISSING')
            if 'sha256:'+members[name]['sha256'] == binding['imageId']:
                selected.append(entry)
        require(len(selected) == 1, 'ARCHIVE_CLASSIC_CONFIG_ID_BINDING')
        config_name = normalized(selected[0]['Config'], budget)
        layer_descriptors = [(normalized(name, budget), 'classic-tar') for name in selected[0]['Layers']]
        report.update(daemonIdKind='config', daemonImageId=binding['imageId'], descriptorChainVerified=False,
                      selectedPlatformOnly=True)
    config = obj(config_name)
    require(type(config) is dict and config.get('os') == 'linux' and config.get('architecture') == 'amd64' and config.get('variant') in (None, ''), 'ARCHIVE_CONFIG_PLATFORM')
    require(type(config.get('config')) is dict and sha(canonical(config['config'])) == binding['configSha256'], 'ARCHIVE_CONFIG_INSPECT_MISMATCH')
    escaped = {'present': 'ArgsEscaped' in config['config']}
    if escaped['present']:
        require(type(config['config']['ArgsEscaped']) is bool, 'ARCHIVE_ARGS_ESCAPED_TYPE')
        escaped['value'] = config['config']['ArgsEscaped']
    require(escaped == binding['argsEscaped'], 'ARCHIVE_ARGS_ESCAPED_MISMATCH')
    rootfs = config.get('rootfs')
    require(type(rootfs) is dict and rootfs.get('type') == 'layers' and rootfs.get('diff_ids') == binding['diffIds'] and len(layer_descriptors) == len(binding['diffIds']), 'ARCHIVE_DIFFID_ORDER_BINDING')
    report.update(configDigest='sha256:'+members[config_name]['sha256'], configInspectDigestVerified=True,
                  argsEscaped=escaped, orderedDiffIdsBound=True, layerCount=len(layer_descriptors))
    if 'oci-layout' in members and 'manifest.json' in members:
        compatibility = obj('manifest.json')
        require(type(compatibility) is list, 'ARCHIVE_COMPATIBILITY_SHAPE')
        matches = [x for x in compatibility if type(x) is dict and x.get('Config') == config_name]
        require(len(matches) == 1 and matches[0].get('Layers') == [name for name, _ in layer_descriptors], 'ARCHIVE_COMPATIBILITY_BINDING')
        report['dockerCompatibilityManifestVerified'] = True
    if event_sink and hasattr(event_sink, 'image_config'):
        event_sink.image_config(raw(config_name))
    layer_reports = []
    report['layers'] = layer_reports
    for number, ((name, media), expected) in enumerate(zip(layer_descriptors, binding['diffIds'])):
        budget.check()
        require(name in members, 'ARCHIVE_LAYER_MISSING')
        row = members[name]
        layer = dict(number=number, storedBytes=row['size'], storedSha256=row['sha256'], diffId=expected,
                     diffIdVerified=False, tarScanComplete=False, unsupportedFeatures=[])
        layer_reports.append(layer)
        if event_sink and hasattr(event_sink, 'layer_source'):
            event_sink.layer_source(number, expected, media, row['offset'], row['size'], row['sha256'])
        compressed = Slice(source, row['offset'], row['size'], budget)
        if media in GZIP_TYPES:
            decoded = gzip.GzipFile(fileobj=compressed, mode='rb')
        elif media in TAR_TYPES or media == 'classic-tar':
            decoded = compressed
        else:
            layer['unsupportedFeatures'] = ['layer-compression-or-media-type']
            continue
        stream = Hashed(decoded, budget, expanded=True)
        try:
            try:
                if event_sink:
                    event_sink.begin_layer(number, expected)
                layer.update(scan_tar(stream, budget, event_callback=event_sink.member if event_sink else None))
            except Unsupported as unsupported:
                layer['unsupportedFeatures'].append(unsupported.code)
                # Continue hashing raw decoded bytes; do not claim a full tar scan.
                while stream.read(CHUNK):
                    pass
            require('sha256:'+stream.hash.hexdigest() == expected, 'ARCHIVE_LAYER_DIFFID_MISMATCH')
            layer.update(diffIdVerified=True, expandedBytes=stream.position)
            if event_sink:
                event_sink.end_layer(layer)
        except (gzip.BadGzipFile, EOFError, zlib.error):
            raise Refused('ARCHIVE_LAYER_COMPRESSION_INVALID', 'archive-shape') from None
        finally:
            if media in GZIP_TYPES:
                decoded.close()
    report['allDiffIdsVerified'] = all(x['diffIdVerified'] for x in layer_reports)
    report['allLayerTarScansComplete'] = all(x['tarScanComplete'] for x in layer_reports)
    report['unsupportedFeatures'] = sorted({f for x in layer_reports for f in x['unsupportedFeatures']})
    report['status'] = 'archive-inventory-verified' if report['allDiffIdsVerified'] and report['allLayerTarScansComplete'] and not report['unsupportedFeatures'] else 'archive-features-unsupported'


def inspect_archive(source, binding, limits=None, cancelled=None, *, event_sink=None):
    report = dict(format='ido-image-archive-inspection-v1', status='archive-refused',
                  descriptorChainVerified=False, configInspectDigestVerified=False,
                  orderedDiffIdsBound=False, allDiffIdsVerified=False, allLayerTarScansComplete=False,
                  fullFilesystemEquivalenceVerified=False, dependencyFilesVerified=False,
                  flattenReady=False, buildReady=False, deploymentReady=False,
                  imageLoaded=False, containersCreated=0, filesExtracted=0, parserFilesWritten=0,
                  serverImageEquivalenceVerified=False, hostArchiveVerified=False)
    budget = Budget(limits, cancelled)
    before = None
    try:
        try:
            before = os.fstat(source.fileno())
        except (AttributeError, io.UnsupportedOperation):
            pass
        _inspect(source, binding, budget, report, event_sink)
        if before is not None:
            after = os.fstat(source.fileno())
            fields = ('st_dev', 'st_ino', 'st_mode', 'st_uid', 'st_gid', 'st_nlink', 'st_size', 'st_mtime_ns', 'st_ctime_ns')
            require(all(getattr(before, key) == getattr(after, key) for key in fields), 'ARCHIVE_FILE_CHANGED')
    except Refused as error:
        report.update(status='archive-features-unsupported' if error.category == 'unsupported-feature' else 'archive-refused',
                      code=error.code, reasonCategory=error.category)
    except (OSError, ValueError, TypeError, KeyError, OverflowError, RecursionError):
        report.update(status='archive-refused', code='ARCHIVE_PARSE_FAILED', reasonCategory='archive-shape')
    report.update(expandedBytesRead=budget.expanded, elapsedSeconds=round(time.monotonic()-budget.started, 3))
    return report
