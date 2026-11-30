"""Read-only reference import. Secrets remain in the existing API project's .env files."""
from __future__ import annotations

import argparse
import json
import os
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

import requests
from dotenv import dotenv_values


def post(session, url, headers, body):
    for attempt in range(5):
        response = session.post(url, headers=headers, json=body, timeout=(15, 90), allow_redirects=False)
        if response.status_code == 429 or response.status_code >= 500:
            if attempt == 4:
                raise RuntimeError(f"API HTTP {response.status_code}; retry limit reached")
            time.sleep(min(60, 2 ** (attempt + 1)))
            continue
        if not response.ok or response.is_redirect:
            # Do not print headers, token values or response bodies.
            raise RuntimeError(f"API HTTP {response.status_code}")
        return response.json()
    raise RuntimeError("API unavailable")


def ozon(session, credentials, probe=False):
    client_id, key = credentials.get('OZON_CLIENT_ID'), credentials.get('OZON_API_KEY')
    if not client_id or not key:
        raise RuntimeError('OZON_CLIENT_ID / OZON_API_KEY missing')
    headers = {'Client-Id': client_id, 'Api-Key': key}
    cursor, seen = '', set()
    while True:
        data = post(session, 'https://api-seller.ozon.ru/v3/product/list', headers,
                    {'filter': {'visibility': 'ALL'}, 'limit': 1 if probe else 100, 'last_id': cursor})
        result = data.get('result', {})
        items = result.get('items', [])
        if probe:
            print(f'Ozon: access OK; probe items={len(items)}')
            return
        if not items:
            return
        details = post(session, 'https://api-seller.ozon.ru/v3/product/info/list', headers,
                       {'product_id': [item['product_id'] for item in items]})
        if len(details.get('items', [])) != len(items):
            raise RuntimeError('Ozon: incomplete product info response')
        for card in details.get('items', []):
            photos = card.get('images') or []
            primary = card.get('primary_image') or []
            if isinstance(primary, str):
                primary = [primary]
            images = list(dict.fromkeys([u for u in primary + photos if isinstance(u, str) and u.startswith('https://')]))
            sku = card.get('sku')
            yield {'marketplace': 'ozon', 'id': str(card['id']), 'sku': str(sku or ''),
                   'offer_id': card.get('offer_id', ''), 'title': card.get('name', ''),
                   'url': f'https://www.ozon.ru/product/{sku}/' if sku else '', 'images': images}
        next_cursor = result.get('last_id')
        if not next_cursor:
            if len(items) < 100:
                return
            raise RuntimeError('Ozon: pagination cursor missing')
        if next_cursor in seen:
            raise RuntimeError('Ozon: repeated pagination cursor')
        seen.add(next_cursor)
        cursor = next_cursor
        time.sleep(1)


def wb(session, credentials, probe=False):
    token = credentials.get('WB_TOKEN')
    if not token:
        raise RuntimeError('WB_TOKEN missing')
    cursor, seen = {'limit': 1 if probe else 100}, set()
    while True:
        data = post(session, 'https://content-api.wildberries.ru/content/v2/get/cards/list',
                    {'Authorization': token}, {'settings': {'cursor': cursor, 'filter': {'withPhoto': -1}}})
        if data.get('error'):
            raise RuntimeError('WB: API returned an error')
        cards = data.get('cards', [])
        if probe:
            print(f'WB: access OK; probe items={len(cards)}')
            return
        for card in cards:
            images = [p.get('big') or p.get('c516x688') for p in card.get('photos', [])]
            yield {'marketplace': 'wb', 'id': str(card['nmID']), 'offer_id': card.get('vendorCode', ''),
                   'title': card.get('title', ''), 'brand': card.get('brand', ''),
                   'url': f"https://www.wildberries.ru/catalog/{card['nmID']}/detail.aspx",
                   'images': list(dict.fromkeys(u for u in images if isinstance(u, str) and u.startswith('https://')))}
        if len(cards) < 100:
            return
        nxt = data.get('cursor', {})
        marker = (nxt.get('updatedAt'), nxt.get('nmID'))
        if not all(marker) or marker in seen:
            raise RuntimeError('WB: invalid or repeated pagination cursor')
        seen.add(marker)
        cursor = {'limit': 100, 'updatedAt': marker[0], 'nmID': marker[1]}
        time.sleep(1)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--api-project', required=True, type=Path, help='Existing Честный/Api directory')
    parser.add_argument('--marketplace', choices=['ozon', 'wb', 'all'], default='all')
    parser.add_argument('--probe', action='store_true', help='Check access, do not export catalog')
    parser.add_argument('--output', type=Path, help='Private output path outside repository')
    args = parser.parse_args()
    repo = Path(__file__).resolve().parents[2]
    if not args.probe:
        if not args.output:
            parser.error('--output is required for an export')
        target = args.output.resolve()
        if target.is_relative_to(repo):
            parser.error('Store reference exports outside the repository and public_html')
    credentials = {**dotenv_values(args.api_project / '.env'),
                   **dotenv_values(args.api_project / 'OZON' / '.env'), **os.environ}
    cards, failures = [], []
    with requests.Session() as session:
        for name, fetch in [('ozon', ozon), ('wb', wb)]:
            if args.marketplace not in ('all', name):
                continue
            try:
                batch = list(fetch(session, credentials, args.probe))
                cards.extend(batch)
                if not args.probe:
                    print(f'{name}: {len(batch)} cards; {sum(len(c["images"]) for c in batch)} image links')
            except (requests.RequestException, ValueError, RuntimeError, KeyError, TypeError) as exc:
                # No response payloads, URLs with query strings, or tokens in logs.
                detail = str(exc) if isinstance(exc, RuntimeError) else type(exc).__name__
                failures.append(name)
                print(f'{name}: failed ({detail})', file=sys.stderr)
    if failures:
        print('Incomplete import. Output was not written.', file=sys.stderr)
        return 1
    if not args.probe:
        payload = {'version': 1, 'imported_at': datetime.now(timezone.utc).isoformat(),
                   'purpose': 'reference_catalog', 'complete': True, 'cards': cards}
        target.parent.mkdir(parents=True, exist_ok=True)
        temporary = target.with_suffix(target.suffix + '.tmp')
        temporary.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding='utf-8')
        temporary.replace(target)
        print('Reference catalog saved. Image files are not downloaded by this utility.')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
