"""Private, source-pinned owner derivation for inherited image working directories.

Historical installed tools stay byte-for-byte unchanged. Every other containment
check is retained; a container override must never become the expected value.
"""
import hashlib
import re

SOURCE = "designer-orders/maintenance-database.py"
SOURCE_SHA = "5782a2f8c9634012e6c4e2f4740e0044622bb416a246997b985d0dd7b99fa0f8"
MARKER = b"config['WorkingDir'] == ''"
REPLACEMENT = b"config['WorkingDir'] == pinned_working_directory(self.C, b['image'])"


def require(value, code="REVIEW_MAINTENANCE_IMAGE_REFUSED"):
    if value is not True:
        raise ValueError(code)


def pinned_working_directory(common, expected):
    require(type(expected) is str and re.fullmatch(r"sha256:[a-f0-9]{64}", expected) is not None)
    image = common.inspect("image", expected)
    require(image["Id"] == expected)
    directory = image["Config"]["WorkingDir"]
    require(type(directory) is str and (directory == "" or (
        directory.startswith("/") and ".." not in directory.split("/") and "\x00" not in directory)))
    return directory


def derive(raw):
    require(type(raw) is bytes and hashlib.sha256(raw).hexdigest() == SOURCE_SHA,
            "REVIEW_MAINTENANCE_SOURCE_CHANGED")
    require(raw.count(MARKER) == 1, "REVIEW_MAINTENANCE_MARKER_CHANGED")
    return raw.replace(MARKER, REPLACEMENT, 1)


def configure(runtime):
    original = runtime.loaded["flow"].D
    raw = derive(runtime.sources[SOURCE])
    # Preserve the verified original path for its adjacent, pinned readback tool.
    private = runtime.entry.module("review_private_database_owner", raw, original.__file__)
    private.pinned_working_directory = pinned_working_directory
    runtime.loaded["flow"].D = private
    return private
