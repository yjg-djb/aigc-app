"""Real bounded child-process capture tests; no Docker or network calls."""
import importlib.util
import io
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
SPEC = importlib.util.spec_from_file_location('capture_subject', HERE/'capture_local_archive.py')
M = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(M)
SECRET = 'SYNTHETIC_STDERR_MUST_NOT_ESCAPE'


class CaptureTests(unittest.TestCase):
    def run_child(self, program, max_bytes=1024, seconds=5, cancelled=lambda: False, output=None, durable=False):
        output = output if output is not None else io.BytesIO()
        result = M.capture([sys.executable, '-I', '-B', '-c', program], output, max_bytes, seconds, cancelled, durable)
        self.assertTrue(result['childReaped'])
        self.assertTrue(result['readerStopped'])
        self.assertEqual(result['cleanupErrors'], [])
        self.assertNotIn(SECRET, str(result))
        return result, output

    def test_successful_metadata_capture_and_stderr_discard(self):
        result, output = self.run_child("import sys;sys.stderr.write('"+SECRET+"');sys.stdout.buffer.write(b'abc')")
        self.assertEqual(result['code'], 'LOCAL_SAVE_COMPLETE')
        self.assertEqual(result['bytesWritten'], 3)
        self.assertEqual(output.getvalue(), b'abc')

    def test_caller_owned_input_file_reaches_child_without_input_thread(self):
        with tempfile.TemporaryFile() as source:
            source.write(b'bounded-input');source.seek(0)
            output=io.BytesIO()
            result=M.capture([sys.executable,'-I','-B','-c','import sys;sys.stdout.buffer.write(sys.stdin.buffer.read(32))'],
                             output,1024,5,durable=False,input_file=source)
            self.assertEqual(result['code'],'LOCAL_SAVE_COMPLETE')
            self.assertTrue(result['childReaped']);self.assertTrue(result['readerStopped'])
            self.assertFalse(source.closed)
            self.assertEqual(output.getvalue(),b'bounded-input')

    def test_output_limit_kills_and_reaps_own_child(self):
        result, output = self.run_child("import sys,time;sys.stdout.buffer.write(b'x'*200000);sys.stdout.flush();time.sleep(60)", max_bytes=65536)
        self.assertEqual(result['code'], 'LOCAL_SAVE_SIZE_LIMIT')
        self.assertEqual(result['bytesWritten'], 65536)
        self.assertEqual(len(output.getvalue()), 65536)

    def test_timeout_kills_blocked_reader_and_child(self):
        result, _ = self.run_child('import time;time.sleep(60)', seconds=0.2)
        self.assertEqual(result['code'], 'LOCAL_SAVE_TIMEOUT')

    def test_cancellation_kills_and_reaps_own_child(self):
        result, _ = self.run_child('import time;time.sleep(60)', cancelled=lambda: True)
        self.assertEqual(result['code'], 'LOCAL_SAVE_CANCELLED')

    def test_nonzero_child_does_not_leak_stderr(self):
        result, _ = self.run_child("import sys;sys.stderr.write('"+SECRET+"');sys.exit(9)")
        self.assertEqual(result['code'], 'LOCAL_SAVE_PROCESS_FAILED')
        self.assertEqual(result['exitCode'], 9)

    def test_flush_failure_preserves_written_byte_count(self):
        class FailFlush(io.BytesIO):
            def flush(self):
                raise OSError(SECRET)
        result, output = self.run_child("import sys;sys.stdout.buffer.write(b'abc')", output=FailFlush())
        self.assertEqual(result['code'], 'LOCAL_SAVE_FLUSH_FAILED')
        self.assertEqual(result['bytesWritten'], 3)
        self.assertEqual(output.getvalue(), b'abc')

    def test_fsync_failure_preserves_written_bytes_and_reaps(self):
        with tempfile.TemporaryFile() as output, patch.object(M.os, 'fsync', side_effect=OSError(SECRET)):
            result, _ = self.run_child("import sys;sys.stdout.buffer.write(b'abc')", output=output, durable=True)
        self.assertEqual(result['code'], 'LOCAL_SAVE_FSYNC_FAILED')
        self.assertEqual(result['bytesWritten'], 3)


if __name__ == '__main__':
    unittest.main(verbosity=2)
