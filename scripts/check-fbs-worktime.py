"""Read Ozon acceptance times, publish private evidence, report changed worktime findings."""
import argparse
import base64
import json
import os
import shlex
import subprocess
from datetime import datetime, timedelta, timezone
from pathlib import Path

import httpx
from dotenv import dotenv_values

ROOT = Path(__file__).resolve().parents[1]
WAREHOUSE = 22705484308000
MSK = timezone(timedelta(hours=3))
REMOTE = '/home/m/mrpuffch/nostradamus-1503.ru'


def remote_php(code):
    if os.name != 'nt':
        result = subprocess.run(['ssh', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=20',
                                 'mrpuffch@mrpuffch.beget.tech', '/usr/local/bin/php8.3'],
                                input=('<?php\n' + code).encode(), capture_output=True, timeout=180)
        if result.returncode:
            raise RuntimeError('Remote FBS publication failed: ' + result.stderr.decode(errors='replace')[:500])
        return result.stdout
    command = 'sudo -u deploy ssh -o BatchMode=yes -o ConnectTimeout=20 mrpuffch@mrpuffch.beget.tech ' + shlex.quote('/usr/local/bin/php8.3')
    result = subprocess.run(['ssh', '-i', str(Path.home() / '.ssh/codex_beget_vps_ed25519'),
                             '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=20', 'beget-deploy-new', command],
                            input=('<?php\n' + code).encode(), capture_output=True, timeout=180,
                            creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
    if result.returncode:
        raise RuntimeError('Remote FBS publication failed: ' + result.stderr.decode(errors='replace')[:500])
    return result.stdout



def collect(client, headers, now):
    cursor = ''
    seen = set()
    acceptances = {}
    while True:
        r = client.post('https://api-seller.ozon.ru/v4/posting/fbs/list', headers=headers, json={
            'sort_dir': 'ASC', 'filter': {'since': (now - timedelta(days=90)).isoformat(),
            'to': now.isoformat(), 'warehouse_id': [WAREHOUSE]}, 'limit': 100, 'cursor': cursor})
        r.raise_for_status()
        data = r.json()
        if not isinstance(data.get('postings'), list) or not isinstance(data.get('has_next'), bool):
            raise RuntimeError('Unexpected Ozon response; previous evidence preserved')
        for posting in data['postings']:
            if posting.get('delivery_method', {}).get('warehouse_id') != WAREHOUSE:
                continue
            accepted = posting.get('delivering_date')
            if not accepted:
                continue
            parsed = datetime.fromisoformat(accepted.replace('Z', '+00:00'))
            if parsed.tzinfo is None:
                raise RuntimeError('Ozon timestamp has no timezone')
            # Start from the date explicitly requested by the owner.
            if parsed.astimezone(MSK).date().isoformat() < '2026-12-10':
                continue
            number = posting['posting_number']
            acceptances[number] = {'postingNumber': number, 'acceptedAt': parsed.isoformat()}
        if not data['has_next']:
            break
        cursor = data.get('cursor')
        if not cursor or cursor in seen:
            raise RuntimeError('Ozon pagination did not advance')
        seen.add(cursor)
    return list(acceptances.values())


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--publish', action='store_true')
    ap.add_argument('--server', action='store_true', help='Run independently under the VPS timer')
    ap.add_argument('--acknowledge', action='store_true', help='Acknowledge only after notification was delivered')
    args = ap.parse_args()
    state_dir = Path('/var/lib/nostradamus-fbs') if args.server else ROOT / 'backups' / 'fbs-audit'
    pending = state_dir / 'pending.json'
    acknowledged = state_dir / 'notified.json'
    if args.acknowledge:
        os.replace(pending, acknowledged)
        print('Notification acknowledged')
        return
    now = datetime.now(timezone.utc)
    env_file = Path('/etc/nostradamus-fbs/ozon.env') if args.server else Path.home() / 'OneDrive' / 'Рабочий стол' / 'Честный' / 'Api' / 'OZON' / '.env'
    env = dotenv_values(env_file)
    with httpx.Client(timeout=45) as client:
        acceptances = collect(client, {'Client-Id': env['OZON_CLIENT_ID'], 'Api-Key': env['OZON_API_KEY']}, now)
    if not args.publish:
        print(json.dumps({'acceptances': acceptances, 'checkedAt': now.isoformat()}, ensure_ascii=True))
        return
    payload = base64.b64encode(json.dumps({'checkedAt': now.isoformat(), 'acceptances': acceptances}).encode()).decode()
    code = """
umask(0077);
$p='REMOTE/sklad-data/fbs-acceptances.json';
$lock=fopen($p.'.lock','c');
if(!$lock || !flock($lock,LOCK_EX)) throw new RuntimeException('Audit lock failed');
$new=json_decode(base64_decode('PAYLOAD'),true,512,JSON_THROW_ON_ERROR);
$old=is_file($p)?json_decode(file_get_contents($p),true,512,JSON_THROW_ON_ERROR):['acceptances'=>[]];
$events=[];
foreach(array_merge($old['acceptances'],$new['acceptances']) as $event) $events[$event['postingNumber']]=$event;
$new['acceptances']=array_values($events);
$tmp=$p.'.tmp';
if(file_put_contents($tmp,json_encode($new,JSON_THROW_ON_ERROR))===false || !rename($tmp,$p)) throw new RuntimeException('Audit publication failed');
flock($lock,LOCK_UN);fclose($lock);
$argv=['api.php','--fbs-audit'];
require 'REMOTE/public_html/sklad/api.php';
""".replace('REMOTE', REMOTE).replace('PAYLOAD', payload)
    report = json.loads(remote_php(code))
    state_dir.mkdir(parents=True, exist_ok=True)
    if args.server:
        print(json.dumps({'published': True, 'checkedAt': report['checkedAt'], 'daysWithFindings': len(report['days']), 'acceptancesRead': len(acceptances)}))
        return
    previous = json.loads(acknowledged.read_text(encoding='utf-8')) if acknowledged.exists() else {}
    current = report['days']
    # Missing/failed reads never acknowledge or clear prior notifications.
    pending.write_text(json.dumps(current, ensure_ascii=True, sort_keys=True), encoding='utf-8')
    changes = {date: findings for date, findings in current.items() if findings != previous.get(date)}
    resolved = sorted(date for date in previous if date not in current)
    print(json.dumps({'checkedAt': report['checkedAt'], 'stale': report['stale'],
                      'changedDays': changes, 'resolvedDays': resolved,
                      'acceptancesRead': len(acceptances), 'published': True}, ensure_ascii=True))


if __name__ == '__main__':
    main()
