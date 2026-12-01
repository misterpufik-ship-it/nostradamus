"""Image fingerprints and guarded downloads for marketplace CDN images."""
import hashlib
import io
import ipaddress
import socket
from urllib.parse import urlsplit

import numpy as np
import requests
from PIL import Image, ImageOps

Image.MAX_IMAGE_PIXELS = 40000000
ALLOWED_DOMAINS = ('ozone.ru', 'ozonusercontent.com', 'wbbasket.ru', 'wbstatic.net', 'wildberries.ru', 'geobasket.ru')


def allowed_url(url):
    parts = urlsplit(url)
    host = (parts.hostname or '').lower()
    if parts.scheme != 'https' or parts.port not in (None, 443) or parts.username or parts.password:
        raise ValueError('Invalid image URL')
    if not any(host == domain or host.endswith('.' + domain) for domain in ALLOWED_DOMAINS):
        raise ValueError('Image host is not a marketplace CDN')
    addresses = socket.getaddrinfo(host, 443)
    if not addresses or any(not ipaddress.ip_address(a[4][0]).is_global for a in addresses):
        raise ValueError('Non-public image address')
    return url


def download(url):
    for _ in range(4):
        allowed_url(url)
        with requests.get(url, timeout=(10, 35), allow_redirects=False, stream=True) as response:
            if response.is_redirect:
                from urllib.parse import urljoin
                url = urljoin(url, response.headers['Location'])
                continue
            response.raise_for_status()
            data = bytearray()
            for chunk in response.iter_content(65536):
                data.extend(chunk)
                if len(data) > 12000000:
                    raise ValueError('Image exceeds 12 MB')
            return bytes(data)
    raise ValueError('Too many image redirects')


def signature(image):
    image = image.convert('RGB')
    gray = np.asarray(image.convert('L').resize((32, 32)), dtype=float)
    # DCT-II, explicitly constructed to avoid a scipy dependency.
    x, k = np.arange(32), np.arange(8)[:, None]
    basis = np.cos(np.pi * (2 * x + 1) * k / 64)
    dct = basis @ gray @ basis.T
    values = dct.flatten()[1:]
    bits = values > np.median(values)
    phash = sum(int(bit) << i for i, bit in enumerate(bits))
    small = np.asarray(image.convert('L').resize((17, 16)), dtype=float)
    bits = (small[:, :-1] > small[:, 1:]).flatten()
    dhash = sum(int(bit) << i for i, bit in enumerate(bits))
    return {'p': hex(phash), 'd': hex(dhash), 'variance': float(gray.var())}


def prepare(data, directory):
    digest = hashlib.sha256(data).hexdigest()
    with Image.open(io.BytesIO(data)) as original:
        if original.width * original.height > 20000000:
            raise ValueError('Image exceeds 20 megapixels')
        original.draft('RGB', (1600, 1600))
        original.thumbnail((1600, 1600))
        image = ImageOps.exif_transpose(original).convert('RGBA')
        background = Image.new('RGBA', image.size, 'white')
        background.alpha_composite(image)
        image = background.convert('RGB')
        result = {'sha256': digest, 'normal': signature(image), 'mirror': signature(ImageOps.mirror(image))}
        image.thumbnail((700, 700))
        directory.mkdir(parents=True, exist_ok=True)
        image.save(directory / f'{digest}.jpg', quality=86)
    return result


def similarity(reference, candidate):
    if reference['sha256'] == candidate['sha256']:
        return 100, 'identical_file'
    a = reference['normal']
    if a['variance'] < 60:
        return None, 'low_detail'
    best = (0, '')
    for mode in ('normal', 'mirror'):
        b = candidate[mode]
        if b['variance'] < 60:
            continue
        pd = (int(a['p'], 16) ^ int(b['p'], 16)).bit_count()
        dd = (int(a['d'], 16) ^ int(b['d'], 16)).bit_count()
        # Both independent hashes must agree before raising a candidate.
        score = round(100 * (1 - .6 * pd / 63 - .4 * dd / 256))
        if pd > 8 or dd > 45:
            score = min(score, 84)
        if score > best[0]:
            best = (score, mode)
    return best
