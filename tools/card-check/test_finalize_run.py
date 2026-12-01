import json
import tempfile
import unittest
from pathlib import Path

from finalize_run import finalize


class FinalizeRunTest(unittest.TestCase):
    def test_oom_preserves_previous_success_and_marks_partial_scan(self):
        with tempfile.TemporaryDirectory() as directory:
            state = Path(directory)
            previous = {'status': 'running', 'last_success_at': '2026-12-01T00:00:00Z', 'matches': [{'id': 'old'}], 'platforms': {'wb': {'status': 'running', 'images_checked': 10}}}
            (state / 'report.json').write_text(json.dumps(previous), encoding='utf-8')
            self.assertTrue(finalize(state, 'oom-kill'))
            report = json.loads((state / 'report.json').read_text(encoding='utf-8'))
            self.assertEqual(report['status'], 'error')
            self.assertEqual(report['platforms']['wb']['status'], 'partial')
            self.assertEqual(report['platforms']['wb']['images_checked'], 10)
            self.assertEqual(report['last_success_at'], previous['last_success_at'])
            self.assertEqual(report['matches'], previous['matches'])

    def test_success_is_not_overwritten(self):
        with tempfile.TemporaryDirectory() as directory:
            self.assertFalse(finalize(Path(directory), 'success'))
            self.assertFalse((Path(directory) / 'report.json').exists())

    def test_completed_blocked_run_is_not_relabelled_as_interruption(self):
        with tempfile.TemporaryDirectory() as directory:
            state = Path(directory)
            payload = {'status': 'blocked', 'finished_at': '2026-12-01T00:00:00Z'}
            (state / 'report.json').write_text(json.dumps(payload), encoding='utf-8')
            self.assertFalse(finalize(state, 'exit-code'))
            self.assertEqual(json.loads((state / 'report.json').read_text()), payload)

    def test_index_failure_preserves_last_browser_scan(self):
        with tempfile.TemporaryDirectory() as directory:
            state = Path(directory)
            payload = {'status': 'sample_completed', 'source': 'codex_browser', 'finished_at': '2026-12-01T00:00:00Z', 'reference_index_status': 'running', 'platforms': {'wb': {'images_checked': 11}}}
            (state / 'report.json').write_text(json.dumps(payload), encoding='utf-8')
            self.assertTrue(finalize(state, 'oom-kill'))
            report = json.loads((state / 'report.json').read_text(encoding='utf-8'))
            self.assertEqual(report['status'], 'sample_completed')
            self.assertEqual(report['reference_index_status'], 'error')
            self.assertEqual(report['platforms'], payload['platforms'])


if __name__ == '__main__':
    unittest.main()
