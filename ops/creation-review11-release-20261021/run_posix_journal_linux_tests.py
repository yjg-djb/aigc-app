"""Run inside the pinned, network-isolated local Linux Python container."""
import hashlib
import json
from pathlib import Path
import platform
import sys
import unittest

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

if __name__ == "__main__":
    suite = unittest.defaultTestLoader.loadTestsFromName("test_posix_release_journal")
    result = unittest.TextTestRunner(stream=sys.stderr, verbosity=2).run(suite)
    print(json.dumps({
        "format": "ido-review11-posix-journal-linux-tests-v1",
        "passed": result.wasSuccessful(), "testsRun": result.testsRun,
        "failures": len(result.failures), "errors": len(result.errors), "skipped": len(result.skipped),
        "python": platform.python_version(), "platform": sys.platform,
        "realPosixFilesystemOperations": True, "realMultiprocessLockAndCrashTests": True,
        "serverConnected": False, "businessDatabaseAccessed": False,
        "productionHostAdapterComplete": False, "rolloutReady": False,
        "files": {name: {"bytes": (HERE / name).stat().st_size,
                            "sha256": hashlib.sha256((HERE / name).read_bytes()).hexdigest()}
                  for name in ("posix_release_journal.py", "test_posix_release_journal.py", "run_posix_journal_linux_tests.py")},
    }, sort_keys=True))
    raise SystemExit(0 if result.wasSuccessful() else 1)
