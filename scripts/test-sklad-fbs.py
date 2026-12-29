"""Exercise the real PHP API on disposable SQLite data; never connects to production."""
from contextlib import closing
from datetime import datetime, timedelta
import json
from pathlib import Path
import re
import socket
import sqlite3
import subprocess
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
from zoneinfo import ZoneInfo


ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / 'deploy/nostradamus-1503.ru/public_html/sklad/api.php'


def main():
    with tempfile.TemporaryDirectory() as directory:
        root = Path(directory)
        code = SOURCE.read_text(encoding='utf-8')
        code = re.sub(r'function db\(\): PDO\s*\{.*?\n\}\n',
                      'function db(): PDO { return sqlite_database(); }\n', code, count=1, flags=re.S)
        (root / 'api.php').write_text(code, encoding='utf-8')
        (root / 'fbs-audit.php').write_bytes((SOURCE.parent / 'fbs-audit.php').read_bytes())
        (root / 'access.php').write_text("<?php\nconst PRIVATE_DIR = __DIR__; const WORKER = 'worker';\n"
                                       "function start_access() {} function passwords() {return [];}\n"
                                       "function access_role($v) {return $_GET['role'] ?? 'owner';}\n")
        with socket.socket() as sock:
            sock.bind(('127.0.0.1', 0))
            port = sock.getsockname()[1]
        server = subprocess.Popen(['php', '-S', f'127.0.0.1:{port}', '-t', str(root)],
                                  stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

        def request(action, role='owner', payload=None, expected=200, **params):
            query = urllib.parse.urlencode({'action': action, 'role': role, **params})
            req = urllib.request.Request(f'http://127.0.0.1:{port}/api.php?{query}',
                                         data=None if payload is None else json.dumps(payload).encode(),
                                         headers={'Content-Type': 'application/json'})
            try:
                response = urllib.request.urlopen(req, timeout=5)
            except urllib.error.HTTPError as error:
                response = error
            with response:
                result = json.load(response)
                assert response.status == expected, (response.status, expected, result)
                return result

        try:
            for _ in range(50):
                try:
                    with socket.create_connection(('127.0.0.1', port), timeout=.1):
                        break
                except OSError:
                    time.sleep(.1)
            old, neighbor = '2026-06-01', '2026-06-02'
            today = datetime.now(ZoneInfo('Europe/Moscow')).strftime('%Y-%m-%d')
            assert request('settings', date=old)['fbsCount'] == 1
            db_path = root / 'work-records.sqlite'
            with closing(sqlite3.connect(db_path)) as db:
                db.execute("INSERT INTO work_records(id,work_date,employee,arrival_time,arrival_label,leave_time) VALUES ('old',?,'worker','2026-06-01T09:00:00+03:00','test','2026-06-01T18:00:00+03:00')", (old,))
                preserved = {'fbs:' + neighbor: '1', 'trip_pay:' + neighbor: '15000',
                             'closed:' + old: 'closed', 'payroll_day:' + old: '{"kind":"work","value":900}',
                             'payroll:2026-06-01:rate': '20000'}
                for key, value in preserved.items():
                    db.execute('INSERT INTO sklad_settings VALUES (?,?)', (key, value))
                db.commit()
                records_before = db.execute('SELECT * FROM work_records').fetchall()
            assert request('settings', date=neighbor)['fbsCount'] == 1
            result = request('settings', date=old, payload={'fbs': True, 'fbsCount': 3})
            assert result['fbs'] and result['fbsCount'] == 3 and result['closed']
            assert request('settings', date=old, payload={'fbs': True})['fbsCount'] == 3
            for count in [0, 6, 1.5, '2', True]:
                request('settings', date=old, payload={'fbs': True, 'fbsCount': count}, expected=400)
            request('settings', role='worker', date=old, payload={'fbs': True, 'fbsCount': 2}, expected=409)
            request('settings', role='worker', date=neighbor, payload={'fbs': True, 'fbsCount': 2}, expected=403)
            assert request('settings', role='worker', date=today,
                           payload={'fbs': True, 'fbsCount': 2})['fbsCount'] == 2
            request('finish', role='worker', payload={'date': today, 'confirmed': True, 'fbs': True, 'fbsCount': 3})
            assert request('settings', date=today)['fbsCount'] == 3
            request('settings', role='worker', date=today, payload={'fbs': False, 'fbsCount': 1}, expected=409)
            request('arrival', payload={}, expected=403)
            request('settings', date=old, payload={'name': 'no'}, expected=403)
            now = datetime.now(ZoneInfo('Europe/Moscow')).date()
            monday = now - timedelta(days=now.weekday())
            assert request('payroll', role='worker', start=monday) == request('payroll', start=monday)
            request('payroll', role='worker', start=monday, payload={}, expected=403)
            assert request('payroll', role='worker', start=old) == request('payroll', start=old)
            request('payroll', role='worker', start=old, payload={}, expected=403)
            payroll = request('payroll', start=old)
            assert payroll['tripCounts'] == {old: 3, neighbor: 1}
            with closing(sqlite3.connect(db_path)) as db:
                assert db.execute('SELECT * FROM work_records').fetchall() == records_before
                for key, value in preserved.items():
                    assert db.execute('SELECT setting_value FROM sklad_settings WHERE setting_key=?', (key,)).fetchone() == (value,)
            payroll = request('payroll', start=old, payload={'rate': '200', 'bonusEnabled': False,
                                                          'extra': '', 'tripRate': '150'})
            assert payroll['trips'] == {old: 45000, neighbor: 15000}
            with closing(sqlite3.connect(db_path)) as db:
                assert db.execute('SELECT * FROM work_records').fetchall() == records_before
                assert db.execute('SELECT setting_value FROM sklad_settings WHERE setting_key=?', ('payroll_day:' + old,)).fetchone() == (preserved['payroll_day:' + old],)
            request('settings', date=old, payload={'fbs': False, 'fbsCount': 3})
            assert old not in request('payroll', start=old)['tripCounts']
            request('client-error', role='worker', payload={'operation': 'finish', 'reason': 'geo_denied'})
            with closing(sqlite3.connect(root / 'errors.sqlite')) as log:
                assert log.execute("SELECT SUM(count) FROM errors WHERE role='worker' AND action='payroll' AND status=403").fetchone()[0] >= 2
                assert log.execute("SELECT count FROM errors WHERE action='finish' AND status=0 AND reason='geo_denied'").fetchone() == (1,)
                log.execute("UPDATE errors SET minute='2000-01-01' WHERE action='finish'")
                log.commit()
                request('client-error', role='worker', payload={'operation': 'leave', 'reason': 'geo_timeout'})
                assert not log.execute("SELECT 1 FROM errors WHERE minute='2000-01-01'").fetchone()
            print('PASS: legacy data; owner/worker counts; limits and roles; close day; quantity x rate; unchanged hours/day overrides')
        finally:
            server.terminate()
            server.wait(timeout=10)


if __name__ == '__main__':
    main()
