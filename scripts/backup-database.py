"""Weekly laptop backup. Only a verified SQLite snapshot replaces the last copy."""
import base64
from contextlib import closing
import hashlib
import json
import os
from pathlib import Path
import shlex
import sqlite3
import subprocess
import sys
from datetime import datetime, timezone

ROOT = Path(__file__).resolve().parents[1]
DEST = ROOT / 'backups' / 'database'
REMOTE = '/home/m/mrpuffch/nostradamus-1503.ru'


def remote_php(code):
    encoded = base64.b64encode(code.encode()).decode()
    command = '/usr/local/bin/php8.3 -r ' + shlex.quote("eval(base64_decode('" + encoded + "'));")
    nested = 'sudo -u deploy ssh -o BatchMode=yes -o ConnectTimeout=20 mrpuffch@mrpuffch.beget.tech ' + shlex.quote(command)
    result = subprocess.run([
        'ssh', '-i', str(Path.home() / '.ssh/codex_beget_vps_ed25519'),
        '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=20',
        'beget-deploy-new', nested,
    ], capture_output=True, timeout=300,
        creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
    if result.returncode:
        raise RuntimeError('SSH/remote backup failed: ' + result.stderr.decode(errors='replace')[:1000])
    return result.stdout


def validate(path):
    with closing(sqlite3.connect(path.as_uri() + '?mode=ro', uri=True)) as db:
        if db.execute('PRAGMA integrity_check').fetchall() != [('ok',)]:
            raise RuntimeError('SQLite integrity check failed')
        if not db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='work_records'").fetchone():
            raise RuntimeError('Expected work_records table is missing')


def publish(status):
    payload = base64.b64encode(json.dumps(status).encode()).decode()
    remote_php("$p='" + REMOTE + "/sklad-data/laptop-backup.json';"
               "$t=$p.'.tmp';umask(0077);"
               "if(file_put_contents($t,base64_decode('" + payload + "'))===false || !rename($t,$p)) {exit(1);}")


def run():
    DEST.mkdir(parents=True, exist_ok=True)
    final = DEST / 'database-latest.sqlite'
    pending = DEST / 'database-download.tmp'
    # Retry acknowledgement after an interrupted previous run without changing its date.
    receipt = DEST / 'last-success.json'
    if receipt.exists() and final.exists():
        old = json.loads(receipt.read_text(encoding='utf-8'))
        if hashlib.sha256(final.read_bytes()).hexdigest() == old.get('sha256'):
            publish(old)
    code = """
umask(0077);
if (file_exists('REMOTE/public_html/sklad/config/db.php')) {fwrite(STDERR,'MySQL configuration detected; SQLite backup refused');exit(1);}
$source='REMOTE/sklad-data/work-records.sqlite';
if (!is_file($source)) {fwrite(STDERR,'Database is missing');exit(1);}
$tmp=tempnam(sys_get_temp_dir(),'nostradamus-backup-');
try {
    $db=new PDO('sqlite:'.$source);
    $db->setAttribute(PDO::ATTR_ERRMODE,PDO::ERRMODE_EXCEPTION);
    $db->exec('PRAGMA busy_timeout=15000');
    $db->exec('VACUUM INTO '.$db->quote($tmp));
    echo base64_encode(file_get_contents($tmp));
} finally {if(is_file($tmp)) unlink($tmp);}
""".replace('REMOTE', REMOTE)
    try:
        pending.write_bytes(base64.b64decode(remote_php(code), validate=True))
        validate(pending)
        status = {
            'completed_at': datetime.now(timezone.utc).isoformat(),
            'sha256': hashlib.sha256(pending.read_bytes()).hexdigest(),
            'bytes': pending.stat().st_size,
        }
        with pending.open('r+b') as stream:
            os.fsync(stream.fileno())
        os.replace(pending, final)
        receipt.write_text(json.dumps(status), encoding='utf-8')
        # The admin date is updated ONLY after the laptop has the verified file.
        publish(status)
        (DEST / 'backup-status.log').write_text('OK ' + status['completed_at'], encoding='utf-8')
    finally:
        pending.unlink(missing_ok=True)


if __name__ == '__main__':
    try:
        run()
        print('Verified backup saved; admin status updated.')
    except Exception as error:
        DEST.mkdir(parents=True, exist_ok=True)
        (DEST / 'backup-status.log').write_text(
            datetime.now(timezone.utc).isoformat() + ' ERROR ' + str(error), encoding='utf-8')
        print(str(error), file=sys.stderr)
        sys.exit(1)
