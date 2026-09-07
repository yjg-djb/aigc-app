"""Bounded, noninteractive Windows CurrentUser DPAPI; stdin/stdout only."""
import ctypes
from ctypes import wintypes
import re
import sys


class Blob(ctypes.Structure):
    _fields_ = [("size", wintypes.DWORD), ("data", ctypes.POINTER(ctypes.c_ubyte))]


def main():
    if sys.platform != "win32" or len(sys.argv) != 3 or sys.argv[1] not in ("protect", "unprotect") or not re.fullmatch(r"[a-f0-9]{32}", sys.argv[2]):
        raise ValueError("invalid invocation")
    raw = sys.stdin.buffer.read(16385)
    if not 1 <= len(raw) <= 16384:
        raise ValueError("input limit")
    data = ctypes.create_string_buffer(raw)
    entropy = ctypes.create_string_buffer(("ido-candidate-local-recovery-v1:" + sys.argv[2]).encode())
    source = Blob(len(raw), ctypes.cast(data, ctypes.POINTER(ctypes.c_ubyte)))
    binding = Blob(len(entropy.raw) - 1, ctypes.cast(entropy, ctypes.POINTER(ctypes.c_ubyte)))
    result = Blob()
    api = ctypes.WinDLL("crypt32", use_last_error=True)
    release = ctypes.WinDLL("kernel32", use_last_error=True).LocalFree
    release.argtypes = [ctypes.c_void_p]
    release.restype = ctypes.c_void_p
    operation = api.CryptProtectData if sys.argv[1] == "protect" else api.CryptUnprotectData
    operation.argtypes = [ctypes.POINTER(Blob), ctypes.c_void_p, ctypes.POINTER(Blob), ctypes.c_void_p, ctypes.c_void_p, wintypes.DWORD, ctypes.POINTER(Blob)]
    operation.restype = wintypes.BOOL
    try:
        # UI_FORBIDDEN; no LOCAL_MACHINE flag: current Windows user owns the protection.
        if not operation(ctypes.byref(source), None, ctypes.byref(binding), None, None, 1, ctypes.byref(result)):
            raise OSError("DPAPI failed")
        if not 1 <= result.size <= 16384:
            raise ValueError("output limit")
        sys.stdout.buffer.write(ctypes.string_at(result.data, result.size))
        sys.stdout.buffer.flush()
    finally:
        ctypes.memset(data, 0, ctypes.sizeof(data))
        if result.data:
            ctypes.memset(result.data, 0, result.size)
            release(result.data)


try:
    main()
except Exception:
    sys.stderr.write("CANDIDATE_LOCAL_KEY_PROVIDER_FAILED\n")
    sys.exit(1)
