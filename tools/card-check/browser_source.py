"""Public-page collector. Normal Chromium only; no captcha solving or anti-bot bypass."""
import re
from urllib.parse import quote

from playwright.sync_api import TimeoutError as BrowserTimeout


class SourceBlocked(RuntimeError):
    pass


def product_id(marketplace, url):
    pattern = r'/product/(?:[^/?]*-)?(\d+)/?' if marketplace == 'ozon' else r'/catalog/(\d+)/detail'
    match = re.search(pattern, url)
    return match.group(1) if match else None


def wait_for(page, selector):
    try:
        page.locator(selector).first.wait_for(state='attached', timeout=120000)
    except BrowserTimeout:
        body = page.locator('body').inner_text(timeout=5000).lower()
        if any(word in body for word in ['ничего не нашлось', 'ничего не найдено', 'по вашему запросу нет']):
            return False
        raise SourceBlocked('Выдача или галерея не загрузилась: блокировка, капча либо изменение сайта') from None
    return True


def search(page, marketplace, query, limit=20):
    url = ('https://www.ozon.ru/search/?text=' if marketplace == 'ozon'
           else 'https://www.wildberries.ru/catalog/0/search.aspx?search=') + quote(query)
    page.goto(url, wait_until='domcontentloaded', timeout=60000)
    selector = 'a[href*="/product/"]' if marketplace == 'ozon' else 'a[href*="/catalog/"][href*="/detail.aspx"]'
    if not wait_for(page, selector):
        return []
    for _ in range(3):
        page.mouse.wheel(0, 850)
        page.wait_for_timeout(1000)
    links = page.locator(selector).evaluate_all('''links => links.map(a => ({
        url:a.href, title:(a.innerText || a.getAttribute('aria-label') || a.querySelector('img')?.alt || '').trim()
    }))''')
    cards = {}
    for link in links:
        ident = product_id(marketplace, link['url'])
        if not ident:
            continue
        if ident not in cards:
            cards[ident] = {'id': ident, 'marketplace': marketplace, 'url': link['url'].split('?')[0], 'title': ''}
        if len(link['title']) > len(cards[ident]['title']):
            cards[ident]['title'] = link['title'][:500]
    return list(cards.values())[:limit]


def gallery(page, card, evidence):
    marketplace, ident = card['marketplace'], card['id']
    page.goto(card['url'], wait_until='domcontentloaded', timeout=60000)
    selector = '[data-widget="webGallery"] img' if marketplace == 'ozon' else f'img[src*="/{ident}/images/"]'
    if not wait_for(page, selector):
        raise SourceBlocked('Галерея карточки не загрузилась')
    page.wait_for_timeout(1500)
    title = page.locator('h1').first.inner_text(timeout=10000)
    images = page.locator(selector).evaluate_all('imgs => imgs.map(i => i.currentSrc || i.src)')
    if marketplace == 'ozon':
        images = [re.sub(r'/wc\d+/', '/wc1000/', image) for image in images]
        seller_selector = 'a[href*="/seller/"]'
    else:
        # Prefer full-size gallery images that WB actually exposed in the page.
        fullsize = [image for image in images if '/images/big/' in image]
        if fullsize:
            images = fullsize
        else:
            images = [re.sub(r'/images/c\d+x\d+/', '/images/big/', image) for image in images]
        seller_selector = 'a[href*="/seller/"]'
    sellers = page.locator(seller_selector).evaluate_all("links => links.map(a=>({name:a.innerText.trim(),url:a.href}))")
    unique = list(dict.fromkeys(image for image in images if image.startswith('https://')))
    if not unique:
        raise SourceBlocked('Пустая галерея: проверка карточки не выполнена')
    page.screenshot(path=str(evidence), full_page=False)
    return {**card, 'title': title, 'images': unique, 'seller': next((s for s in sellers if s['name']), {}),
            'gallery_scope': 'images_present_in_product_gallery_dom', 'gallery_complete': False}
