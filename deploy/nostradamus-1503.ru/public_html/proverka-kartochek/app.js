const $ = id => document.getElementById(id);
let objects = [], report = null, generation = 0;
document.querySelectorAll('[data-tab]').forEach(button => button.addEventListener('click', () => {
  document.querySelectorAll('[data-tab]').forEach(b => { b.classList.toggle('active', b === button); b.setAttribute('aria-selected', String(b === button)); });
  ['monitor', 'check', 'mechanics'].forEach(id => $(id).hidden = id !== button.dataset.tab);
}));
function resetResults() {
  generation++;
  objects.forEach(URL.revokeObjectURL); objects = []; report = null;
  $('results').replaceChildren(); $('export').disabled = true;
  $('compare').disabled = false;
}
['references', 'candidates'].forEach(id => $(id).addEventListener('change', () => {
  resetResults(); $(id + '-count').textContent = `Выбрано файлов: ${$(id).files.length}`;
  $('status').textContent = 'Нажмите «Сравнить фотографии», чтобы проверить новые файлы.';
}));
['card-url', 'seller'].forEach(id => $(id).addEventListener('input', () => {
  // Metadata must belong to the same comparison run as the images.
  if (report || $('compare').disabled) { resetResults(); $('status').textContent = 'Данные карточки изменились. Выполните сравнение заново.'; }
}));
function validateFiles(files) {
  if (!files.length || files.length > 40) throw new Error('Выберите от 1 до 40 изображений с каждой стороны.');
  for (const file of files) if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 15 * 1024 * 1024) throw new Error('Разрешены JPEG, PNG и WebP до 15 МБ.');
}
async function readImage(file) {
  const url = URL.createObjectURL(file); objects.push(url);
  const img = new Image(); img.src = url; await img.decode();
  if (img.naturalWidth * img.naturalHeight > 50000000) throw new Error('Изображение слишком большое: максимум 50 мегапикселей.');
  const canvas = document.createElement('canvas'); canvas.width = 33; canvas.height = 32;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  function sample(mirror) {
    context.setTransform(1, 0, 0, 1, 0, 0); context.clearRect(0, 0, 33, 32);
    if (mirror) context.setTransform(-1, 0, 0, 1, 33, 0);
    context.drawImage(img, 0, 0, 33, 32);
    return CardCompare.signature(context.getImageData(0, 0, 33, 32).data, 33, 32);
  }
  const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer())), b => b.toString(16).padStart(2, '0')).join('');
  return { file, url, normal: sample(false), mirror: sample(true), digest };
}
function addText(parent, tag, value, className) {
  const element = document.createElement(tag); element.textContent = value; if (className) element.className = className; parent.append(element); return element;
}
$('compare').addEventListener('click', async () => {
  resetResults(); const run = generation;
  try {
    const referenceFiles = [...$('references').files], candidateFiles = [...$('candidates').files];
    validateFiles(referenceFiles); validateFiles(candidateFiles);
    const cardUrl = $('card-url').value.trim(), seller = $('seller').value.trim();
    if (cardUrl) {
      const url = new URL(cardUrl);
      const host = url.hostname.toLowerCase();
      if (url.protocol !== 'https:' || !['ozon.ru', 'wildberries.ru'].some(domain => host === domain || host.endsWith('.' + domain))) throw new Error('Укажите HTTPS-ссылку на карточку Ozon или Wildberries.');
    }
    $('compare').disabled = true; $('status').textContent = 'Подготавливаем изображения…';
    const references = [], candidates = [];
    for (const file of referenceFiles) { references.push(await readImage(file)); if (run !== generation) return; }
    for (const file of candidateFiles) { candidates.push(await readImage(file)); if (run !== generation) return; }
    const matches = [];
    for (const candidate of candidates) {
      const ranked = references.map(reference => {
        const exact = reference.digest === candidate.digest;
        const normal = CardCompare.similarity(reference.normal, candidate.normal);
        const mirror = CardCompare.similarity(reference.normal, candidate.mirror);
        const score = exact ? 100 : normal === null ? null : Math.max(normal, mirror);
        return { reference, candidate, exact, score, mirrored: !exact && mirror > normal };
      }).sort((a, b) => (b.score ?? -1) - (a.score ?? -1));
      matches.push(ranked[0]);
    }
    report = { version: 1, algorithm: 'sha256+dhash+rgb-v1', created_at: new Date().toISOString(), card_url: cardUrl, seller, scope: 'manual_uploaded_files', references: references.length, candidates: candidates.length, results: [] };
    for (const match of matches) {
      const { reference, candidate, exact, score, mirrored } = match;
      const verdict = exact ? 'Файлы идентичны' : score === null ? 'Недостаточно деталей для сравнения' : score >= 92 ? 'Высокая визуальная близость — проверьте вручную' : score >= 80 ? 'Есть сходство — проверьте вручную' : 'Убедительное сходство не найдено';
      const article = document.createElement('article'); article.className = 'result';
      addText(article, 'h3', verdict); addText(article, 'p', score === null ? 'Одно из изображений почти однотонное.' : `Визуальная близость: ${score}/100${mirrored ? ' · зеркальное отражение' : ''}`, 'score');
      const pair = document.createElement('div'); pair.className = 'pair'; article.append(pair);
      for (const [label, item] of [['Наш эталон', reference], ['Фото кандидата', candidate]]) {
        const figure = document.createElement('figure'), img = document.createElement('img'); img.src = item.url; img.alt = label; figure.append(img); addText(figure, 'figcaption', `${label}: ${item.file.name}`); pair.append(figure);
      }
      addText(article, 'p', 'Показан ближайший эталон среди загруженных. Окончательное решение принимает человек.');
      $('results').append(article);
      report.results.push({ reference: reference.file.name, candidate: candidate.file.name, reference_sha256: reference.digest, candidate_sha256: candidate.digest, score, mirrored, exact, verdict, review_status: 'not_reviewed' });
    }
    $('export').disabled = false; $('status').textContent = `Проверено ${candidates.length} фото по ${references.length} эталонам. Это ручная проверка файлов, а не обход выдачи маркетплейса.`;
  } catch (error) {
    if (run !== generation) return;
    resetResults(); $('status').textContent = error instanceof Error ? error.message : 'Не удалось прочитать изображение.';
  } finally { if (run === generation) $('compare').disabled = false; }
});
$('export').addEventListener('click', () => {
  if (!report) return;
  const url = URL.createObjectURL(new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a'); link.href = url; link.download = 'card-content-check.json'; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
});
$('clear').addEventListener('click', () => {
  resetResults(); ['references', 'candidates', 'card-url', 'seller'].forEach(id => $(id).value = '');
  ['references', 'candidates'].forEach(id => $(id + '-count').textContent = 'Файлы не выбраны');
  $('status').textContent = 'Файлы и результаты очищены.';
});
