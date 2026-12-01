"""Compare a manifest collected from visible marketplace pages by the Codex browser.

This shares the server's reference index and result database. It is not a substitute
for collecting real pages: every candidate URL and photo must come from that run.
"""
import argparse
import fcntl
import json
import re
import sqlite3
import time
from pathlib import Path
from urllib.parse import urlsplit

from imaging import similarity
from monitor import atomic_json, image_record, init_db, now, publish


def process(state, manifest, should_publish):
    state = Path(state)
    lock = (state / 'monitor.lock').open('w')
    fcntl.flock(lock, fcntl.LOCK_EX)
    db = init_db(state)
    catalog = json.loads((state / 'reference-catalog.json').read_text(encoding='utf-8'))
    cards = catalog['cards']
    references, photo_cards = [], {}
    own = set()
    for card in cards:
        own.add((card['marketplace'], str(card.get('sku') if card['marketplace'] == 'ozon' else card['id'])))
        for url in card['images']:
            photo_cards.setdefault(url, card)
    for url, card in photo_cards.items():
        row = db.execute('SELECT signature FROM images WHERE url=?', (url,)).fetchone()
        if row and row[0]:
            references.append((card, url, json.loads(row[0])))
    if not references:
        raise RuntimeError('No indexed reference images; manifest retained for retry')
    previous = json.loads((state / 'report.json').read_text()) if (state / 'report.json').exists() else {}
    report = {'started_at': now(), 'updated_at': now(), 'source': 'codex_browser', 'status': 'running',
              'reference_cards': len(cards), 'reference_images_total': len(photo_cards),
              'reference_images_indexed': len(references), 'reference_index_complete': len(references) == len(photo_cards),
              'reference_imported_at': catalog.get('imported_at'), 'last_success_at': previous.get('last_success_at'),
              'schedule': 'Браузерный обход Codex и серверная индексация работают независимо. Для обхода Codex нужен включённый компьютер с приложением.',
              'coverage_note': 'Проверены только реально собранные карточки и доступные изображения галерей. Совпадения требуют подтверждения человеком.',
              'platforms': {}, 'errors': []}
    for market, info in manifest.get('platforms', {}).items():
        if market not in ('ozon', 'wb'):
            raise ValueError('Unknown marketplace')
        report['platforms'][market] = {**info, 'queries_checked': len(info.get('queries', [])), 'cards_checked': 0, 'images_checked': 0, 'image_errors': 0, 'own_cards_skipped': 0}
    for card in manifest['cards']:
        market, ident = card['marketplace'], str(card['id'])
        if market not in report['platforms'] or not re.fullmatch(r'\d+', ident):
            raise ValueError('Invalid card identifier')
        domain = 'ozon.ru' if market == 'ozon' else 'wildberries.ru'
        url = urlsplit(card['url'])
        if url.scheme != 'https' or not (url.hostname == domain or (url.hostname or '').endswith('.' + domain)):
            raise ValueError('Invalid marketplace URL')
        stats = report['platforms'][market]
        if (market, ident) in own:
            stats['own_cards_skipped'] += 1
            continue
        if not card.get('images'):
            stats['status'] = 'partial'
            stats['error'] = 'У части карточек не удалось получить галерею'
            continue
        key = f'{market}:{ident}'
        db.execute('INSERT OR REPLACE INTO candidates VALUES(?,?,?)', (key, json.dumps(card), time.time()))
        for image_url in dict.fromkeys(card['images']):
            try:
                candidate = image_record(db, image_url, state)
            except Exception:
                stats['image_errors'] += 1
                stats['status'] = 'partial'
                continue
            stats['images_checked'] += 1
            best = None
            for ref_card, ref_url, ref_sig in references:
                score, mode = similarity(ref_sig, candidate)
                if score is not None and score >= 90 and (best is None or score > best[0]):
                    best = (score, mode, ref_card, ref_url, ref_sig)
            if best:
                score, mode, ref_card, ref_url, ref_sig = best
                match_key = f"{key}:{candidate['sha256']}:{ref_sig['sha256']}"
                payload = {'marketplace': market, 'candidate': card, 'reference': ref_card,
                           'candidate_image_url': image_url, 'reference_image_url': ref_url,
                           'candidate_image': candidate['sha256'] + '.jpg', 'reference_image': ref_sig['sha256'] + '.jpg',
                           'score': score, 'reason': mode, 'status': 'needs_review'}
                stamp = now()
                db.execute('INSERT INTO matches VALUES(?,?,?,?) ON CONFLICT(key) DO UPDATE SET payload=excluded.payload,last_seen=excluded.last_seen', (match_key, json.dumps(payload), stamp, stamp))
        stats['cards_checked'] += 1
        db.commit()
    report['status'] = 'sample_completed' if report['reference_index_complete'] and len(report['platforms']) == 2 and all(s.get('status') == 'checked_sample' for s in report['platforms'].values()) else 'partial'
    if report['status'] == 'sample_completed':
        report['last_success_at'] = now()
    report['finished_at'] = report['updated_at'] = now()
    report['matches'] = [dict(json.loads(r[0]), first_seen=r[1], last_seen=r[2]) for r in db.execute('SELECT payload,first_seen,last_seen FROM matches ORDER BY last_seen DESC LIMIT 200')]
    atomic_json(state / 'report.json', report)
    for market, info in report['platforms'].items():
        if info.get('status') == 'checked_sample':
            for query in info.get('queries', []):
                db.execute('INSERT OR REPLACE INTO queries VALUES(?,?,?)', (market, query, time.time()))
    db.commit()
    db.close()
    if should_publish:
        publish(state)
    print(json.dumps({'status': report['status'], 'platforms': report['platforms'], 'matches': len(report['matches'])}, ensure_ascii=True))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--state', required=True, type=Path)
    parser.add_argument('--manifest', required=True, type=Path)
    parser.add_argument('--publish', action='store_true')
    args = parser.parse_args()
    process(args.state, json.loads(args.manifest.read_text(encoding='utf-8')), args.publish)
