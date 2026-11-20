"""Check membership and loss of state while reading selected systemd units."""
import unittest
from unittest.mock import patch

import cooperative_unit_control as C


def reply(name, active='inactive'):
    fields = {'Id':name, 'LoadState':'loaded', 'ActiveState':active, 'SubState':'dead',
              'Job':'', 'ControlGroup':'', 'MainPID':'0', 'ControlPID':'0'}
    if name.endswith('.timer'):
        for key in ('MainPID','ControlPID','ControlGroup'):
            fields.pop(key)
    return '\n'.join(f'{key}={value}' for key,value in fields.items())


class BatchTests(unittest.TestCase):
    def observe(self, names, body):
        with patch.object(C,'command',return_value=body.encode()), patch.object(C,'boot_id',return_value='boot'):
            return C.observe_many(names)

    def test_order_and_timer_contract(self):
        state = self.observe(['a.service','b.timer'],reply('b.timer')+'\n\n'+reply('a.service'))
        self.assertEqual(set(state),{'a.service','b.timer'})
        self.assertTrue(C.drained(state['b.timer']))
        self.assertEqual(state['a.service']['bootId'],'boot')

    def test_missing_duplicate_or_extra_rows(self):
        for blocks in (['a.service'],['a.service','a.service'],['a.service','other.service'],
                       ['a.service','b.service','other.service']):
            with self.subTest(blocks=blocks), self.assertRaises(ValueError):
                self.observe(['a.service','b.service'],'\n\n'.join(map(reply,blocks)))

    def test_fields_and_pid_rules_match_single_reader(self):
        valid=reply('a.service')
        for body in (valid.replace('MainPID=0','MainPID=x'),valid.replace('Job=','Job=unknown'),
                     valid.replace('LoadState=loaded\n',''),valid+'\nJob='):
            with self.subTest(body=body), self.assertRaises(ValueError):
                self.observe(['a.service'],body)

    def test_each_call_reads_fresh_state_and_checks_cgroup(self):
        with patch.object(C,'command',side_effect=[reply('a.service').encode(),reply('a.service','active').encode()]), \
             patch.object(C,'boot_id',return_value='boot'),patch.object(C,'cgroup_empty',side_effect=[True,False]) as groups:
            self.assertTrue(C.drained(C.observe_many(['a.service'])['a.service']))
            current=C.observe_many(['a.service'])['a.service']
            self.assertFalse(current['cgroupEmpty'])
            self.assertFalse(C.drained(current))
            self.assertEqual(groups.call_count,2)

    def test_invalid_selection_before_command(self):
        with patch.object(C,'command') as command:
            self.assertEqual(C.observe_many([]),{})
            for names in (['a.timer','a.timer'],['*'],['--all'],['a.service\nb.service'],['x%d.service'%i for i in range(129)]):
                with self.subTest(names=names[:2]), self.assertRaises(ValueError):
                    C.observe_many(names)
            command.assert_not_called()

    def test_partial_batch_failure_cannot_return(self):
        names=['unit%d.service'%i for i in range(17)]
        first='\n\n'.join(map(reply,names[:16])).encode()
        with patch.object(C,'command',side_effect=[first,TimeoutError()]) as command, patch.object(C,'boot_id',return_value='boot'):
            with self.assertRaises(TimeoutError):
                C.observe_many(names)
            self.assertEqual([c.args[0][3:] for c in command.call_args_list],[names[:16],names[16:]])


if __name__ == '__main__':
    unittest.main()
