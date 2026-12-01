(function () {
  const node = id => document.getElementById(id);
  const labels = {running:'Выполняется',blocked:'Обход заблокирован площадкой',error:'Ошибка запуска',partial:'Частичная проверка',sample_completed:'Проверена заданная выборка',source_probe_only:'Проба доступа к выдаче',not_started:'Ожидается запуск',checked_sample:'Выборка просмотрена',waiting_schedule:'Ожидается следующий обход',reference_indexed:'Эталоны проиндексированы',indexing_references:'Индексируем эталонные фото'};
  const text = (tag, value) => { const el = document.createElement(tag); el.textContent = value; return el; };
  function time(value) { return value ? new Date(value).toLocaleString('ru-RU') : 'Успешных обходов ещё не было'; }
  function link(url, label) {
    const a = text('a', label);
    try { const u = new URL(url); if (u.protocol !== 'https:' || !['ozon.ru','wildberries.ru'].some(d => u.hostname === d || u.hostname.endsWith('.'+d))) return text('span',label); a.href = u.href; } catch { return text('span',label); }
    a.target = '_blank'; a.rel = 'noopener'; return a;
  }
  async function load() {
    const output = node('monitor-results');
    try {
      node('monitor-status').textContent = 'Загружаем отчёт…';
      const response = await fetch('api.php', {credentials:'same-origin', cache:'no-store'});
      if (response.status === 401) { node('monitor-status').textContent = 'Отчёты закрыты. Войдите в админку Nostradamus и нажмите «Обновить отчёт».'; node('monitor-login').hidden = false; return; }
      if (!response.ok) throw new Error('Не удалось загрузить отчёт');
      node('monitor-login').hidden = true;
      const data = await response.json();
      output.replaceChildren();
      const stale = !data.finished_at && data.started_at && Date.now()-Date.parse(data.started_at) > 50*60*1000;
      node('monitor-status').textContent = stale ? 'Запуск не завершился вовремя. Данные ниже относятся к незавершённой проверке.' : labels[data.status] || (data.status === 'empty_result' ? 'Площадка не показала карточек' : data.status);
      const stats = document.createElement('article');
      stats.append(text('h3','База и последний обход'));
      stats.append(text('p',`Источник отчёта: ${data.source === 'codex_browser' ? 'браузер Codex на вашем компьютере' : data.source === 'direct_chromium' ? 'Chromium на VPS' : 'нет данных'}.`));
      stats.append(text('p',`Наших карточек: ${data.reference_cards ?? 0} · Эталонных фото проиндексировано: ${data.reference_images_indexed ?? 0} / ${data.reference_images_total ?? 0}`));
      if (data.reference_index_status) stats.append(text('p',`Индексация эталонов: ${{complete:'готово',partial:'выполняется по частям',running:'выполняется',error:'ошибка'}[data.reference_index_status] || data.reference_index_status}.`));
      if (data.reference_index_error) stats.append(text('p',data.reference_index_error));
      stats.append(text('p',`Отчёт обновлён: ${data.updated_at ? time(data.updated_at) : 'нет данных'}. Последний успешный обход выборки: ${time(data.last_success_at)}.`));
      stats.append(text('p',data.schedule || data.message || 'Планировщик готовится к запуску.'));
      for (const [market, p] of Object.entries(data.platforms || {})) {
        stats.append(text('h3',`${market.toUpperCase()}: ${labels[p.status] || p.status}`));
        stats.append(text('p',`Запросов: ${p.queries_checked ?? 0} · Найдено карточек: ${p.cards_discovered ?? 0} · Сравнено карточек: ${p.cards_checked ?? 0} · Фото: ${p.images_checked ?? 0} · Ошибок фото: ${p.image_errors ?? 0}`));
        if (p.error) stats.append(text('p',p.error));
      }
      for (const error of data.errors || []) stats.append(text('p',error));
      if (data.coverage_note) stats.append(text('p',data.coverage_note));
      output.append(stats);
      const matches = data.matches || [];
      output.append(text('h2',`Совпадения для ручного подтверждения: ${matches.length}`));
      if (!matches.length) output.append(text('p',data.status === 'sample_completed' ? 'В проверенной выборке совпадений с текущим порогом не найдено.' : 'Совпадений пока не сохранено. Это не означает отсутствия копирования: проверьте состояние обхода и полноту индексации выше.'));
      for (const match of matches) {
        const article = document.createElement('article'); article.className = 'result';
        article.append(text('h3',match.candidate.title || 'Подозрительная карточка'));
        article.append(text('p',`Визуальная близость: ${match.score}/100 · ${match.reason === 'identical_file' ? 'идентичный файл' : match.reason === 'mirror' ? 'зеркальная копия' : 'сходство перцептивных хешей'} · требуется подтверждение`));
        const pair = document.createElement('div'); pair.className = 'pair';
        for (const [label, file] of [['Наш эталон',match.reference_image],['Фото другой карточки',match.candidate_image]]) {
          const figure = document.createElement('figure'), img = document.createElement('img');
          img.src = 'api.php?image=' + encodeURIComponent(file); img.alt = label; img.loading = 'lazy'; figure.append(img,text('figcaption',label)); pair.append(figure);
        }
        article.append(pair,link(match.candidate.url,'Открыть чужую карточку'),text('p',`Продавец: ${match.candidate.seller?.name || 'не удалось определить'}`),link(match.reference.url,'Открыть наш эталон'),text('p',`Впервые обнаружено: ${time(match.first_seen)}. Последнее наблюдение: ${time(match.last_seen)}.`));
        output.append(article);
      }
    } catch (error) { node('monitor-status').textContent = error.message; }
  }
  node('monitor-refresh').addEventListener('click',load);
  load();
})();
