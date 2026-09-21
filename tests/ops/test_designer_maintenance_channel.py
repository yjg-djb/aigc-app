import importlib.util
import io
import json
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location('channel', Path(__file__).parents[2] / 'ops/designer-orders/maintenance-channel.py')
P = importlib.util.module_from_spec(spec)
spec.loader.exec_module(P)


class Journal:
    plan_sha = 'a' * 64

    def __init__(self):
        self.writes = 0

    def assert_lease(self):
        return True

    def read(self):
        return None

    def compare_and_set(self, before, after):
        self.writes += 1


def frame(sequence, operation, **changes):
    return json.dumps(dict(session='b' * 32, sequence=sequence, planSha256='a' * 64,
                           operation=operation, args=None, **changes)) + '\n'


class ProtocolTests(unittest.TestCase):
    def check_rejected(self, raw):
        journal, writer = Journal(), io.StringIO()
        P.serve(io.StringIO(raw), writer, journal, lambda: {})
        self.assertEqual(json.loads(writer.getvalue().splitlines()[-1])['ok'], False)
        self.assertEqual(journal.writes, 0)

    def test_operation_before_begin(self):
        self.check_rejected(frame(1, 'cas'))

    def test_replay_sequence(self):
        self.check_rejected(frame(1, 'begin') + frame(1, 'cas'))

    def test_unknown_operation_and_oversized_frame(self):
        self.check_rejected(frame(1, 'begin') + frame(2, 'execute'))
        self.check_rejected('x' * 8193 + '\n')

    def test_lost_lease_does_not_disclose_exception(self):
        journal, writer = Journal(), io.StringIO()

        def lost():
            raise RuntimeError('SYNTHETIC_PRIVATE_DETAIL')

        journal.assert_lease = lost
        P.serve(io.StringIO(frame(1, 'begin')), writer, journal, lambda: {})
        self.assertNotIn('SYNTHETIC_PRIVATE_DETAIL', writer.getvalue())
        self.assertFalse(json.loads(writer.getvalue())['ok'])

    def test_eof_does_not_write_completion(self):
        journal, writer = Journal(), io.StringIO()
        P.serve(io.StringIO(frame(1, 'begin')), writer, journal, lambda: {})
        self.assertEqual(len(writer.getvalue().splitlines()), 1)
        self.assertEqual(journal.writes, 0)


if __name__ == '__main__':
    unittest.main()
