"""Print least recently checked queries for a browser run; never emits credentials."""
import argparse
import json
import sqlite3
from pathlib import Path

from monitor import queries


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--state', required=True, type=Path)
    parser.add_argument('--limit', type=int, default=2)
    args = parser.parse_args()
    catalog = json.loads((args.state / 'reference-catalog.json').read_text(encoding='utf-8'))
    db = sqlite3.connect(args.state / 'monitor.sqlite3')
    plan = {}
    for market in ('ozon', 'wb'):
        words = queries([c for c in catalog['cards'] if c['marketplace'] == market])
        ordered = sorted(words, key=lambda q: (db.execute('SELECT checked FROM queries WHERE marketplace=? AND query=?', (market, q)).fetchone() or [0])[0])
        plan[market] = ordered[:args.limit]
    print(json.dumps({'queries': plan, 'cards_per_query': 10, 'scope': 'limited_daily_sample'}, ensure_ascii=True))
