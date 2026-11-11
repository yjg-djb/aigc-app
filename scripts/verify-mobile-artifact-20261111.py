"""Read an existing IPA/APK and verify its identity against explicit EAS metadata.

No download, build, extraction, signing inspection, dependency installation, or
file mutation occurs. Only Info.plist / AndroidManifest.xml is decoded. The whole
artifact is streamed solely to calculate its delivery SHA-256 fingerprint.
"""
import argparse
import hashlib
import json
import os
import plistlib
import re
import struct
import sys
import zipfile
from pathlib import Path


class ArtifactInvalid(ValueError):
    pass


def require(condition, code):
    if not condition:
        raise ArtifactInvalid(code)


def android_manifest_attributes(data):
    """Read the manifest root's package/version fields from Android binary XML."""
    def u16(at):
        require(0 <= at <= len(data) - 2, 'ANDROID_MANIFEST_BOUNDS')
        return struct.unpack_from('<H', data, at)[0]

    def u32(at):
        require(0 <= at <= len(data) - 4, 'ANDROID_MANIFEST_BOUNDS')
        return struct.unpack_from('<I', data, at)[0]

    require(len(data) >= 8 and u16(0) == 3 and u32(4) == len(data), 'ANDROID_MANIFEST_HEADER')
    pos, strings = u16(2), None
    require(8 <= pos <= len(data), 'ANDROID_MANIFEST_HEADER')

    def length8(at, end):
        require(at < end, 'ANDROID_STRING_BOUNDS')
        first = data[at]
        if first & 128:
            require(at + 1 < end, 'ANDROID_STRING_BOUNDS')
            return ((first & 127) << 8) | data[at + 1], at + 2
        return first, at + 1

    def length16(at, end):
        require(at + 2 <= end, 'ANDROID_STRING_BOUNDS')
        first = u16(at)
        if first & 32768:
            require(at + 4 <= end, 'ANDROID_STRING_BOUNDS')
            return ((first & 32767) << 16) | u16(at + 2), at + 4
        return first, at + 2

    def string(index):
        require(strings is not None and index < len(strings), 'ANDROID_STRING_INDEX')
        return strings[index]

    while pos < len(data):
        require(pos + 8 <= len(data), 'ANDROID_CHUNK_BOUNDS')
        kind, header, size = u16(pos), u16(pos + 2), u32(pos + 4)
        require(size >= header >= 8 and pos + size <= len(data), 'ANDROID_CHUNK_BOUNDS')
        end = pos + size
        if kind == 1:
            require(strings is None and header >= 28, 'ANDROID_STRING_POOL')
            count, style_count, flags, start = u32(pos + 8), u32(pos + 12), u32(pos + 16), u32(pos + 20)
            require(header + 4 * (count + style_count) <= start <= size, 'ANDROID_STRING_POOL')
            strings = []
            for index in range(count):
                at = pos + start + u32(pos + header + 4 * index)
                require(pos + start <= at < end, 'ANDROID_STRING_BOUNDS')
                if flags & 256:
                    _, at = length8(at, end)
                    length, at = length8(at, end)
                    require(at + length < end and data[at + length] == 0, 'ANDROID_STRING_BOUNDS')
                    strings.append(data[at:at + length].decode('utf-8'))
                else:
                    length, at = length16(at, end)
                    require(at + 2 * length + 2 <= end and data[at + 2 * length:at + 2 * length + 2] == b'\0\0', 'ANDROID_STRING_BOUNDS')
                    strings.append(data[at:at + 2 * length].decode('utf-16-le'))
        elif kind == 258:
            require(header == 16 and size >= 36, 'ANDROID_ELEMENT_HEADER')
            if string(u32(pos + 20)) == 'manifest':
                start, stride, count = u16(pos + 24), u16(pos + 26), u16(pos + 28)
                require(start >= 20 and stride >= 20 and pos + 16 + start + count * stride <= end, 'ANDROID_ATTRIBUTE_BOUNDS')
                attributes = {}
                for index in range(count):
                    at = pos + 16 + start + index * stride
                    name, raw, value_kind, value = string(u32(at + 4)), u32(at + 8), data[at + 15], u32(at + 16)
                    if name not in ('package', 'versionName', 'versionCode'):
                        continue
                    require(name not in attributes and u16(at + 12) == 8, 'ANDROID_ATTRIBUTE_DUPLICATE_OR_TYPE')
                    require(raw != 0xffffffff or value_kind in (3, 16, 17), 'ANDROID_ATTRIBUTE_UNSUPPORTED_TYPE')
                    attributes[name] = string(raw) if raw != 0xffffffff else string(value) if value_kind == 3 else value
                require(set(attributes) == {'package', 'versionName', 'versionCode'}, 'ANDROID_IDENTITY_MISSING')
                return attributes
        pos = end
    raise ArtifactInvalid('ANDROID_MANIFEST_ROOT_MISSING')


def member(archive, name, limit):
    matches = [info for info in archive.infolist() if info.filename == name]
    require(len(matches) == 1, 'ARTIFACT_METADATA_AMBIGUOUS')
    info = matches[0]
    require(not info.is_dir() and not info.flag_bits & 1 and 0 < info.file_size <= limit, 'ARTIFACT_METADATA_SIZE_OR_ENCRYPTION')
    # ZipFile.read verifies the decoded metadata member's CRC. Signature members
    # are never opened or decoded, and nothing is extracted to the filesystem.
    return archive.read(info)


def verify(path, platform, expected_package, expected_version, expected_app_version):
    require(path.is_file(), 'ARTIFACT_FILE_MISSING')
    with path.open('rb') as stream:
        before = os.fstat(stream.fileno())
        with zipfile.ZipFile(stream) as archive:
            if platform == 'ios':
                names = [info.filename for info in archive.infolist() if re.fullmatch(r'Payload/[^/]+\.app/Info\.plist', info.filename)]
                require(len(names) == 1, 'IOS_APPLICATION_AMBIGUOUS')
                value = plistlib.loads(member(archive, names[0], 1024 * 1024))
                require(type(value) is dict, 'IOS_INFO_INVALID')
                package, version, app_version = value.get('CFBundleIdentifier'), value.get('CFBundleVersion'), value.get('CFBundleShortVersionString')
                require(all(type(item) is str for item in (package, version, app_version)), 'IOS_IDENTITY_MISSING')
            else:
                value = android_manifest_attributes(member(archive, 'AndroidManifest.xml', 8 * 1024 * 1024))
                package, version, app_version = value['package'], str(value['versionCode']), value['versionName']
                require(type(package) is str and type(app_version) is str, 'ANDROID_IDENTITY_INVALID')
        require(package == expected_package, 'ARTIFACT_PACKAGE_MISMATCH')
        require(version == expected_version, 'ARTIFACT_VERSION_MISMATCH')
        require(app_version == expected_app_version, 'ARTIFACT_APP_VERSION_MISMATCH')
        stream.seek(0)
        digest = hashlib.file_digest(stream, 'sha256').hexdigest()
        after, current_path = os.fstat(stream.fileno()), path.stat()
        # Windows stat(path) and fstat(handle) expose different ctime semantics.
        # Compare handle ctime only with itself, plus path/handle identity+mtime.
        identity = lambda info: (info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns)
        require(identity(before) == identity(after) == identity(current_path) and before.st_ctime_ns == after.st_ctime_ns,
                'ARTIFACT_CHANGED_DURING_READ')
    return dict(packageId=package, version=version, appVersion=app_version, bytes=after.st_size, sha256=digest)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('artifact', type=Path, help='Existing IPA/APK or .partial file; never downloaded by this script')
    parser.add_argument('--platform', required=True, choices=('ios', 'android'))
    parser.add_argument('--package-id', required=True)
    parser.add_argument('--version', required=True, help='Exact EAS appBuildVersion (CFBundleVersion / versionCode)')
    parser.add_argument('--app-version', required=True, help='Exact EAS appVersion')
    args = parser.parse_args()
    try:
        result = verify(args.artifact, args.platform, args.package_id, args.version, args.app_version)
    except ArtifactInvalid as error:
        print(str(error), file=sys.stderr)
        return 1
    except (OSError, ValueError, zipfile.BadZipFile, plistlib.InvalidFileException, struct.error):
        print('ARTIFACT_UNREADABLE_OR_INVALID', file=sys.stderr)
        return 1
    print(json.dumps(result, sort_keys=True))
    return 0


if __name__ == '__main__':
    sys.exit(main())
