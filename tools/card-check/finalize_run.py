"""Publish an explicit failed-run state even if systemd terminated the worker."""
import argparse
import json
import os
import subprocess
from datetime import datetime, timezone
from pathlib import Path


def finalize(state, result):
    if result == 'success':
        return False
    path = state / 'report.json'
    report = json.loads(path.read_text(encoding='utf-8')) if path.exists() else {}
    if report.get('finished_at') and report.get('status') not in ('running', 'indexing_references'):
        return False
    report['status'] = 'error'
    report['finished_at'] = report['updated_at'] = datetime.now(timezone.utc).isoformat()
    report.setdefault('errors', []).append('Серверный обход прерван: ' + result)
    for platform in report.get('platforms', {}).values():
        if platform.get('status') == 'running':
            platform['status'] = 'partial'
    temporary = state / 'report-finalize.tmp'
    temporary.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding='utf-8')
    temporary.replace(path)
    return True


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--state', required=True, type=Path)
    parser.add_argument('--publish', action='store_true')
    args = parser.parse_args()
    if finalize(args.state, os.environ.get('SERVICE_RESULT', 'unknown')) and args.publish:
        host = 'mrpuffch@mrpuffch.beget.tech'
        directory = '/home/m/mrpuffch/nostradamus-card-check'
        subprocess.run(['scp', '-q', str(args.state / 'report.json'), f'{host}:{directory}/report.json.tmp'], check=True, timeout=30)
        subprocess.run(['ssh', '-o', 'BatchMode=yes', host, f'mv {directory}/report.json.tmp {directory}/report.json'], check=True, timeout=30)
