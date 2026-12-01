"""Scheduled reference indexing and direct-browser marketplace monitoring."""
from __future__ import annotations

import argparse
import concurrent.futures
import json
import os
import re
import sqlite3
import subprocess
import time
from datetime import datetime, timezone
from pathlib import Path

import requests
from dotenv import dotenv_values
from playwright.sync_api import sync_playwright

from browser_source import SourceBlocked, gallery, search
from imaging import download, prepare, similarity
from import_references import ozon, wb


def now():
    return datetime.now(timezone.utc).isoformat()


def atomic_json(path, payload):
    temporary = path.with_suffix('.tmp')
    temporary.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding='utf-8')
    temporary.replace(path)


def init_db(state):
    db = sqlite3.connect(state / 'monitor.sqlite3')
    db.executescript('''
        CREATE TABLE IF NOT EXISTS images(url TEXT PRIMARY KEY, signature TEXT, checked REAL, error TEXT);
        CREATE TABLE IF NOT EXISTS matches(key TEXT PRIMARY KEY, payload TEXT, first_seen TEXT, last_seen TEXT);
        CREATE TABLE IF NOT EXISTS queries(marketplace TEXT, query TEXT, checked REAL, PRIMARY KEY(marketplace,query));
        CREATE TABLE IF NOT EXISTS candidates(key TEXT PRIMARY KEY, payload TEXT, checked REAL);
        CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT);
    ''')
    return db


def queries(cards):
    out = set()
    for card in cards:
        title = card.get('title', '').lower()
        title = re.sub(r'\b(?:x[ -]?active|misterpufik|dreamland)\b', '', title)
        words = re.findall(r'[а-яёa-z]{3,}', title)
        words = [w for w in words if w not in {'для', 'или', 'при', 'шт', 'размер', 'мужской', 'женский', 'женская', 'мужская'}]
        if len(words) >= 2:
            out.add(' '.join(words[:4]))
    return sorted(out)


def image_record(db, url, state, force=False):
    existing = db.execute('SELECT signature,checked,error FROM images WHERE url=?', (url,)).fetchone()
    if existing and not force and time.time() - existing[1] < (86400 * 7 if existing[0] else 3600):
        if existing[0]:
            return json.loads(existing[0])
        raise ValueError('Image was unavailable recently')
    try:
        sig = prepare(download(url), state / 'images')
        db.execute('INSERT OR REPLACE INTO images VALUES(?,?,?,?)', (url, json.dumps(sig), time.time(), None))
        db.commit()
        return sig
    except Exception as exc:
        db.execute('INSERT OR REPLACE INTO images VALUES(?,?,?,?)', (url, None, time.time(), type(exc).__name__))
        db.commit()
        raise


def index_batch(db, urls, state, maximum, on_progress=None):
    pending = []
    for url in urls:
        row = db.execute('SELECT signature,checked FROM images WHERE url=?', (url,)).fetchone()
        if not row or (row[0] and time.time() - row[1] > 86400 * 7) or (not row[0] and time.time() - row[1] > 3600):
            pending.append(url)
    batch = pending[:maximum]
    def fetch(url):
        try:
            return url, prepare(download(url), state / 'images'), None
        except Exception as exc:
            return url, None, type(exc).__name__
    with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
        for number, (url, sig, error) in enumerate(pool.map(fetch, batch), 1):
            db.execute('INSERT OR REPLACE INTO images VALUES(?,?,?,?)', (url, json.dumps(sig) if sig else None, time.time(), error))
            if number % 20 == 0:
                db.commit()
                print(f'Reference image indexing: {number}/{len(batch)}', flush=True)
                if on_progress:
                    on_progress()
    db.commit()
    if on_progress:
        on_progress()


def publish(state):
    host = 'mrpuffch@mrpuffch.beget.tech'
    remote = '/home/m/mrpuffch/nostradamus-card-check'
    subprocess.run(['ssh', '-o', 'BatchMode=yes', host, f'mkdir -p {remote}/images {remote}/evidence && chmod 700 {remote}'], check=True, timeout=30)
    for directory in ['images', 'evidence']:
        subprocess.run(['rsync', '-az', str(state / directory) + '/', f'{host}:{remote}/{directory}/'], check=True, timeout=300)
    subprocess.run(['scp', '-q', str(state / 'report.json'), f'{host}:{remote}/report.json.tmp'], check=True, timeout=30)
    subprocess.run(['ssh', '-o', 'BatchMode=yes', host, f'mv {remote}/report.json.tmp {remote}/report.json'], check=True, timeout=30)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--state', required=True, type=Path)
    parser.add_argument('--credentials', type=Path)
    parser.add_argument('--index-limit', type=int, default=250)
    parser.add_argument('--queries-per-marketplace', type=int, default=2)
    parser.add_argument('--cards-per-query', type=int, default=15)
    parser.add_argument('--marketplaces', choices=['all', 'ozon', 'wb'], default='all')
    parser.add_argument('--publish', action='store_true')
    parser.add_argument('--source-probe', action='store_true')
    parser.add_argument('--index-only', action='store_true')
    args = parser.parse_args()
    state = args.state.resolve()
    state.mkdir(parents=True, exist_ok=True)
    (state / 'images').mkdir(exist_ok=True)
    (state / 'evidence').mkdir(exist_ok=True)
    # Lock the entire run, including publishing. systemd also prevents overlap.
    import fcntl
    lock = (state / 'monitor.lock').open('w')
    try:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        return 0
    db = init_db(state)
    prior = json.loads((state / 'report.json').read_text()) if (state / 'report.json').exists() else {}
    report = {'started_at': now(), 'updated_at': now(), 'status': 'running', 'source': 'direct_chromium',
              'platforms': {}, 'errors': [], 'last_success_at': prior.get('last_success_at'),
              'coverage_note': 'Ограниченная выборка выдачи; собраны изображения, доступные в DOM галереи. Полнота галереи не гарантируется.',
              'schedule': 'Каждый час: индексация эталонов; каждый запрос проверяется не чаще раза в сутки.'}
    if args.index_only:
        # Index maintenance must not replace the last actual browser scan.
        report = {**prior, 'reference_index_status': 'running', 'reference_index_started_at': now()}
        report.setdefault('status', 'indexing_references')
        report.setdefault('source', 'reference_index')
        report.setdefault('platforms', {})
        report.setdefault('errors', [])
    def save():
        report['updated_at'] = now()
        report['matches'] = [dict(json.loads(r[0]), first_seen=r[1], last_seen=r[2]) for r in db.execute('SELECT payload,first_seen,last_seen FROM matches ORDER BY last_seen DESC LIMIT 200')]
        atomic_json(state / 'report.json', report)
    save()
    try:
        catalog_path = state / 'reference-catalog.json'
        if not args.source_probe and (not catalog_path.exists() or time.time() - catalog_path.stat().st_mtime > 86400):
            if not args.credentials:
                raise RuntimeError('Не настроены ключи наших кабинетов')
            credentials = {**dotenv_values(args.credentials), **os.environ}
            with requests.Session() as session:
                cards = list(ozon(session, credentials)) + list(wb(session, credentials))
            if not cards:
                raise RuntimeError('Пустой каталог наших карточек; проверка остановлена')
            atomic_json(catalog_path, {'cards': cards, 'imported_at': now()})
        catalog = json.loads(catalog_path.read_text(encoding='utf-8')) if catalog_path.exists() else {'cards': []}
        cards = catalog['cards']
        report['reference_cards'] = len(cards)
        photo_cards = {}
        for card in cards:
            for url in card.get('images', []):
                photo_cards.setdefault(url, card)
        report['reference_images_total'] = len(photo_cards)
        def index_progress():
            if not args.index_only:
                report['status'] = 'indexing_references'
            report['reference_images_indexed'] = sum(r[0] in photo_cards for r in db.execute('SELECT url FROM images WHERE signature IS NOT NULL'))
            save()
        if not args.source_probe:
            index_progress()
            index_batch(db, photo_cards, state, args.index_limit, index_progress)
        references = []
        for url, card in photo_cards.items():
            row = db.execute('SELECT signature FROM images WHERE url=?', (url,)).fetchone()
            if row and row[0]:
                references.append((card, url, json.loads(row[0])))
        report['reference_images_total'] = len(photo_cards)
        report['reference_images_indexed'] = len(references)
        report['reference_index_complete'] = len(references) == len(photo_cards) and bool(references)
        report['reference_imported_at'] = catalog.get('imported_at')
        if args.index_only:
            report['reference_index_status'] = 'complete' if report['reference_index_complete'] else 'partial'
            report.pop('reference_index_error', None)
            if report['source'] == 'reference_index':
                report['status'] = 'reference_indexed' if report['reference_index_complete'] else 'indexing_references'
            return 0
        report['status'] = 'running'
        save()
        own = {('ozon', str(c.get('sku'))) if c['marketplace'] == 'ozon' else ('wb', c['id']) for c in cards}
        query_list = queries(cards) or ['шлем горнолыжный']
        report['search_queries_total'] = len(query_list)
        context_options = {'headless': os.environ.get('CARD_CHECK_HEADLESS', 'true').lower() != 'false', 'locale': 'ru-RU', 'viewport': {'width': 1365, 'height': 900}}
        with sync_playwright() as playwright:
            # Keep thumbnails: WB removes gallery nodes when all images fail.
            # Full-size images are downloaded and fingerprinted separately.
            def route_media(route):
                request = route.request
                full_image = request.resource_type == 'image' and re.search(r'/images/big/|/wc(?:1000|2000)/', request.url)
                route.abort() if request.resource_type in ('media', 'font') or full_image else route.continue_()
            def open_context():
                new_context = playwright.chromium.launch_persistent_context(str(state / 'browser-profile'), **context_options)
                new_context.route('**/*', route_media)
                return new_context
            context = open_context()
            page = context.new_page()
            for market in ('ozon', 'wb'):
                if args.marketplaces != 'all' and args.marketplaces != market:
                    continue
                stats = {'status': 'running', 'queries_checked': 0, 'cards_discovered': 0, 'cards_checked': 0, 'images_checked': 0, 'image_errors': 0, 'own_cards_skipped': 0}
                report['platforms'][market] = stats
                ordered = sorted(query_list, key=lambda query: (db.execute('SELECT checked FROM queries WHERE marketplace=? AND query=?', (market, query)).fetchone() or [0])[0])
                selected = ordered[:args.queries_per_marketplace]
                for query in selected:
                    checked = db.execute('SELECT checked FROM queries WHERE marketplace=? AND query=?', (market, query)).fetchone()
                    if checked and time.time() - checked[0] < 86400 and not args.source_probe:
                        continue
                    try:
                        context.close()
                        context = open_context()
                        page = context.new_page()
                        found = search(page, market, query, args.cards_per_query)
                        if args.source_probe:
                            page.screenshot(path=str(state / 'evidence' / f'{market}-search-probe.png'))
                        stats['page_title'] = page.title()
                        stats['queries_checked'] += 1
                        stats['cards_discovered'] += len(found)
                        stats['last_query'] = query
                        if not found:
                            stats['status'] = 'empty_result'
                            stats['error'] = 'Площадка не показала карточек. Это не результат сравнения фотографий.'
                            break
                        for card in found:
                            if (market, card['id']) in own:
                                stats['own_cards_skipped'] += 1
                                continue
                            if args.source_probe:
                                continue
                            if not references:
                                raise RuntimeError('Нет проиндексированных эталонов для сравнения')
                            key = f"{market}:{card['id']}"
                            evidence_name = f"{market}-{card['id']}-{int(time.time())}.png"
                            context.close()
                            context = open_context()
                            page = context.new_page()
                            full = gallery(page, card, state / 'evidence' / evidence_name)
                            db.execute('INSERT OR REPLACE INTO candidates VALUES(?,?,?)', (key, json.dumps(full), time.time()))
                            for url in full['images']:
                                try:
                                    sig = image_record(db, url, state)
                                except Exception:
                                    stats['image_errors'] += 1
                                    continue
                                stats['images_checked'] += 1
                                best = None
                                for ref_card, ref_url, ref_sig in references:
                                    score, mode = similarity(ref_sig, sig)
                                    if score is not None and score >= 90 and (best is None or score > best[0]):
                                        best = (score, mode, ref_card, ref_url, ref_sig)
                                if best:
                                    score, mode, ref_card, ref_url, ref_sig = best
                                    match_key = f"{key}:{sig['sha256']}:{ref_sig['sha256']}"
                                    payload = {'marketplace': market, 'candidate': full, 'reference': ref_card,
                                               'candidate_image_url': url, 'reference_image_url': ref_url,
                                               'candidate_image': sig['sha256'] + '.jpg', 'reference_image': ref_sig['sha256'] + '.jpg',
                                               'score': score, 'reason': mode, 'status': 'needs_review', 'evidence': evidence_name}
                                    timestamp = now()
                                    db.execute('INSERT INTO matches VALUES(?,?,?,?) ON CONFLICT(key) DO UPDATE SET payload=excluded.payload,last_seen=excluded.last_seen', (match_key, json.dumps(payload), timestamp, timestamp))
                            stats['cards_checked'] += 1
                            db.commit()
                            save()
                            page.wait_for_timeout(2000)
                        if not args.source_probe:
                            db.execute('INSERT OR REPLACE INTO queries VALUES(?,?,?)', (market, query, time.time()))
                            db.commit()
                    except SourceBlocked as exc:
                        if args.source_probe:
                            page.screenshot(path=str(state / 'evidence' / f'{market}-search-probe.png'))
                        stats['status'] = 'blocked'
                        stats['error'] = str(exc)
                        break
                    except Exception as exc:
                        stats['status'] = 'error'
                        stats['error'] = type(exc).__name__
                        break
                if stats['status'] == 'running':
                    stats['status'] = 'partial' if stats['image_errors'] else ('checked_sample' if stats['queries_checked'] else 'waiting_schedule')
                save()
                page.close()
                page = context.new_page()
            context.close()
        statuses = [p['status'] for p in report['platforms'].values()]
        report['status'] = 'blocked' if all(s in ('blocked', 'error') for s in statuses) else 'partial'
        if len(statuses) == 2 and all(s == 'checked_sample' for s in statuses) and report['reference_index_complete'] and not args.source_probe:
            report['status'] = 'sample_completed'
            report['last_success_at'] = now()
        if args.source_probe:
            report['status'] = 'source_probe_only'
    except Exception as exc:
        detail = type(exc).__name__ + (': ' + str(exc) if isinstance(exc, RuntimeError) else '')
        if args.index_only:
            report['reference_index_status'] = 'error'
            report['reference_index_error'] = detail
        else:
            report['status'] = 'error'
            report['errors'].append(detail)
    finally:
        if args.index_only:
            report['reference_index_finished_at'] = now()
        else:
            report['finished_at'] = now()
        save()
        if args.publish:
            publish(state)
        db.close()
    if args.index_only and report.get('reference_index_status') == 'error':
        return 1
    print(json.dumps({k: report[k] for k in ('status', 'platforms', 'errors')}, ensure_ascii=True), flush=True)
    return 0 if report['status'] not in ('error', 'blocked') else 1


if __name__ == '__main__':
    raise SystemExit(main())
