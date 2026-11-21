import unittest

import retention_control_sources as retention


class FilteredInventoryTests(unittest.TestCase):
    def test_combines_installed_and_loaded_units_for_the_entire_deployment(self):
        calls = []
        prefix = "ido-future-retention-" + retention.ID

        def systemctl(args):
            calls.append(args)
            self.assertEqual(args[-1], "*-retention-" + retention.ID + "*")
            self.assertIn("--type=service,timer,socket,path", args)
            if "list-unit-files" in args:
                return (prefix + ".path disabled\n").encode()
            self.assertIn("list-units", args)
            self.assertIn("--all", args)
            return (prefix + ".socket loaded inactive dead\n").encode()

        found = retention.inventory(systemctl)
        self.assertEqual(found, [prefix + ".path", prefix + ".socket"])
        self.assertEqual(len(calls), 2)
        proof = retention.RetentionProof({}, {}, [], None, None, lambda: found)
        with self.assertRaisesRegex(ValueError, "^RETENTION_CONTROL_INVENTORY_CHANGED$"):
            proof.verify_sources()
