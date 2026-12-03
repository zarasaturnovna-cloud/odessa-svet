(() => {
  const JSON_URL = 'https://raw.githubusercontent.com/Baskerville42/outage-data-ua/main/data/odesa.json';
  const SVITLO_PROXY_URL = 'https://dtek-api.svitlo-proxy.workers.dev/';
  const MRKAKTUZ_URL = 'https://raw.githubusercontent.com/mrkaktuz/outages-data/data/dtek-oem.json';
  const SVITLOBOT_BASE = 'https://raw.githubusercontent.com/Svitlobot-official/timetables/main/odesa/';
  const WEB_APP_URL = 'https://script.google.com/macros/s/AKfycbw8FMXWBuPnsY_EmxycA__NlXuMm0xduFKk2MJU7hufI3G0oQ5SlwaOgR_Wn3aNt0o3/exec';
  const WEATHER_URL = 'https://api.open-meteo.com/v1/forecast?latitude=46.4825&longitude=30.7233&current=temperature_2m,apparent_temperature,weather_code,wind_speed_10m,is_day&daily=sunrise,sunset,temperature_2m_max,temperature_2m_min&timezone=Europe%2FKyiv&forecast_days=1';
  const MARINE_URL = 'https://marine-api.open-meteo.com/v1/marine?latitude=46.4825&longitude=30.7233&current=wave_height,sea_surface_temperature&timezone=Europe%2FKyiv';

  const KYIV_TZ = 'Europe/Kyiv';
  const RU_DAYS = ['Воскресенье', 'Понедельник', 'Вторник', 'Среда', 'Четверг', 'Пятница', 'Суббота'];
  const PLACE_EMOJIS = ['🏠', '🏢', '👩‍🦰', '☕', '🏋️', '🎓', '🛒', '❤️'];

  const tg = window.Telegram && window.Telegram.WebApp ? window.Telegram.WebApp : null;

  const state = {
    tab: 'light',
    data: null,
    isOfflineCache: false,
    group: 'GPV6.2',
    dayMode: 'today',
    favorites: ['GPV6.2'],
    places: [],
    tasks: [],
    crowd: {},
    weather: null,
    alert: null,
    ecoMode: false,
    selectedHour: null,
    quoteIdx: 0,
    lastSlotRenderKey: '',
    clientId: '',
    editingPlaceId: null,
    editingPlaceEmoji: '🏠',
    editingPlaceGroup: 'GPV6.2'
  };

  function pad2(n) { return String(n).padStart(2, '0'); }

  function getKyivNowParts(dateObj = new Date()) {
    const fmt = new Intl.DateTimeFormat('en-GB', {
      timeZone: KYIV_TZ,
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
      hour12: false
    });
    const parts = Object.fromEntries(fmt.formatToParts(dateObj).map(p => [p.type, p.value]));
    const hour = Number(parts.hour === '24' ? 0 : parts.hour);
    const minute = Number(parts.minute);
    const second = Number(parts.second);
    const dateStr = `${parts.year}-${parts.month}-${parts.day}`;
    const dispDate = `${parts.day}.${parts.month}.${parts.year}`;
    const utcDay = new Date(Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day))).getUTCDay();
    const dow = utcDay === 0 ? 7 : utcDay;
    return { dateStr, dispDate, hour, minute, second, dow, weekdayRu: RU_DAYS[utcDay] };
  }

  function getTomorrowParts(todayParts) {
    const [y, m, d] = todayParts.dateStr.split('-').map(Number);
    return getKyivNowParts(new Date(Date.UTC(y, m - 1, d + 1, 12, 0, 0)));
  }

  function slotToTime(s) {
    if (s === 48) return '24:00';
    const idx = ((s % 48) + 48) % 48;
    return `${pad2(Math.floor(idx / 2))}:${idx % 2 === 0 ? '00' : '30'}`;
  }

  function formatDur(mins) {
    const m = Math.max(0, Math.round(mins));
    const h = Math.floor(m / 60);
    const r = m % 60;
    if (h > 0 && r > 0) return `${h} ч ${r} мин`;
    if (h > 0) return `${h} ч`;
    return `${r} мин`;
  }

  function parseAgeMin(isoOrDate) {
    if (!isoOrDate) return 9999;
    const d = new Date(isoOrDate);
    return isNaN(d.getTime()) ? 9999 : Math.max(0, Math.round((Date.now() - d.getTime()) / 60000));
  }

  function haptic(style = 'light') {
    try { tg?.HapticFeedback?.impactOccurred(style); } catch (e) {}
  }

  function showToast(msg) {
    const el = document.getElementById('toast');
    el.textContent = msg;
    el.classList.add('show');
    setTimeout(() => el.classList.remove('show'), 2300);
  }

  // ===== Хранилище =====
  function ensureClientId() {
    let cid = '';
    try { cid = localStorage.getItem('odessa_svet_cid') || ''; } catch (e) {}
    if (!cid) {
      cid = 'w_' + Math.random().toString(36).slice(2, 10);
      try { localStorage.setItem('odessa_svet_cid', cid); } catch (e) {}
    }
    state.clientId = cid;
  }

  function loadSavedPrefs(cb) {
    ensureClientId();
    let local = {};
    try { local = JSON.parse(localStorage.getItem('odessa_svet_prefs') || '{}'); } catch (e) {}
    if (local.group) state.group = local.group;
    if (Array.isArray(local.favorites) && local.favorites.length) state.favorites = local.favorites;
    if (Array.isArray(local.places)) state.places = local.places;
    if (Array.isArray(local.tasks)) state.tasks = local.tasks;
    if (typeof local.ecoMode === 'boolean') state.ecoMode = local.ecoMode;

    if (tg && tg.CloudStorage) {
      tg.CloudStorage.getItems(['group', 'favorites', 'places'], (err, vals) => {
        if (!err && vals) {
          if (vals.group) state.group = vals.group;
          if (vals.favorites) {
            try {
              const fav = JSON.parse(vals.favorites);
              if (Array.isArray(fav) && fav.length) state.favorites = fav;
            } catch (e) {}
          }
          if (vals.places) {
            try {
              const pl = JSON.parse(vals.places);
              if (Array.isArray(pl)) state.places = pl;
            } catch (e) {}
          }
        }
        ensureDefaultPlace();
        cb();
      });
    } else {
      ensureDefaultPlace();
      cb();
    }
  }

  function ensureDefaultPlace() {
    if (!Array.isArray(state.places) || state.places.length === 0) {
      state.places = [{ id: 'home', name: 'Дом', emoji: '🏠', group: state.group }];
    }
  }

  function savePrefs() {
    const payload = {
      group: state.group,
      favorites: state.favorites,
      places: state.places,
      tasks: state.tasks,
      ecoMode: state.ecoMode
    };
    try { localStorage.setItem('odessa_svet_prefs', JSON.stringify(payload)); } catch (e) {}
    if (tg && tg.CloudStorage) {
      try {
        tg.CloudStorage.setItem('group', state.group);
        tg.CloudStorage.setItem('favorites', JSON.stringify(state.favorites));
        tg.CloudStorage.setItem('places', JSON.stringify(state.places.slice(0, 12)));
      } catch (e) {}
    }
  }

  function parseLaunchParams() {
    const params = new URLSearchParams(window.location.search);
    const g = params.get('group');
    const d = params.get('day');
    if (g) state.group = g.startsWith('GPV') ? g : 'GPV' + g;
    if (d === 'tomorrow' || d === 'today') state.dayMode = d;

    const sp = tg?.initDataUnsafe?.start_param;
    if (sp) {
      if (sp.includes('tomorrow')) state.dayMode = 'tomorrow';
      const m = sp.match(/(\d+[_.]\d+)/);
      if (m) state.group = 'GPV' + m[1].replace('_', '.');
    }
    if (!state.favorites.includes(state.group)) {
      state.favorites.unshift(state.group);
      state.favorites = state.favorites.slice(0, 5);
    }
  }

  // ===== Графики + Мульти-источник + Офлайн кэш + Резерв Svitlobot =====
  function dateStrToNoonTs(dateStr) {
    const p = String(dateStr || '').split('-');
    if (p.length !== 3) return '';
    return String(Math.floor(Date.UTC(Number(p[0]), Number(p[1]) - 1, Number(p[2]), 12, 0, 0) / 1000));
  }

  function parseKyivDotDateMs(str) {
    const m = String(str || '').trim().match(/^(\d{2})\.(\d{2})\.(\d{4})\s+(\d{2}):(\d{2})/);
    if (!m) return 0;
    const dd = Number(m[1]), mm = Number(m[2]), yy = Number(m[3]), hh = Number(m[4]), mi = Number(m[5]);
    const targetAsUtc = Date.UTC(yy, mm - 1, dd, hh, mi, 0);
    const probe = getKyivNowParts(new Date(targetAsUtc));
    const kp = probe.dateStr.split('-');
    const kyivAsUtc = Date.UTC(Number(kp[0]), Number(kp[1]) - 1, Number(kp[2]), probe.hour, probe.minute, 0);
    return targetAsUtc - (kyivAsUtc - targetAsUtc);
  }

  function formatIsoKyivShort(isoOrMs) {
    const d = new Date(isoOrMs);
    if (Number.isNaN(d.getTime())) return '';
    const p = getKyivNowParts(d);
    return `${p.dispDate} ${pad2(p.hour)}:${pad2(p.minute)}`;
  }

  function slotsToHourMap(slots) {
    const map = {};
    for (let h = 0; h < 24; h++) {
      const s1 = slots[h * 2], s2 = slots[h * 2 + 1];
      if (s1 === 'on' && s2 === 'on') map[String(h + 1)] = 'yes';
      else if (s1 === 'off' && s2 === 'off') map[String(h + 1)] = 'no';
      else if (s1 === 'off' && s2 === 'on') map[String(h + 1)] = 'first';
      else if (s1 === 'on' && s2 === 'off') map[String(h + 1)] = 'second';
      else if (s1 === 'maybe' && s2 === 'on') map[String(h + 1)] = 'mfirst';
      else if (s1 === 'on' && s2 === 'maybe') map[String(h + 1)] = 'msecond';
      else map[String(h + 1)] = 'maybe';
    }
    return map;
  }

  function parseSvitloProxy(raw) {
    if (!raw) return null;
    const body = typeof raw.body === 'string' ? JSON.parse(raw.body) : raw.body;
    if (!body || !Array.isArray(body.regions)) return null;
    const region = body.regions.find(r => r && (r.cpu === 'odeska-oblast' || String(r.cpu || '').includes('odes')));
    if (!region || !region.schedule || typeof region.schedule !== 'object') return null;

    const factData = {};
    const schNames = {};
    Object.keys(region.schedule).forEach(slug => {
      const gKey = slug.startsWith('GPV') ? slug : `GPV${slug}`;
      schNames[gKey] = gKey.replace(/^GPV/, '');
      const byDate = region.schedule[slug];
      if (!byDate || typeof byDate !== 'object') return;
      Object.keys(byDate).forEach(dateStr => {
        const slotMap = byDate[dateStr];
        if (!slotMap || typeof slotMap !== 'object') return;
        const slots = [];
        let known = 0;
        for (let h = 0; h < 24; h++) {
          const hh = pad2(h);
          [slotMap[`${hh}:00`], slotMap[`${hh}:30`]].forEach(code => {
            const n = Number(code);
            if (n === 1) { slots.push('on'); known++; }
            else if (n === 2) { slots.push('off'); known++; }
            else slots.push('maybe');
          });
        }
        if (known < 24) return;
        const dayKey = dateStrToNoonTs(dateStr);
        if (!dayKey) return;
        if (!factData[dayKey]) factData[dayKey] = {};
        factData[dayKey][gKey] = slotsToHourMap(slots);
      });
    });

    const tsNum = Number(raw.timestamp || 0);
    const fetchedAtMs = tsNum > 1e12 ? tsNum : (tsNum > 1e9 ? tsNum * 1000 : Date.now());
    const updIso = new Date(fetchedAtMs).toISOString();
    const emergency = Boolean(region.emergency);
    return {
      lastUpdated: updIso,
      dataAgeMin: parseAgeMin(updIso),
      sourceUpdatedMs: 0,
      fetchedAtMs,
      sourceOrder: 2,
      emergency,
      ok: true,
      source: 'ДТЭК (SvitloLive)',
      fact: { update: formatIsoKyivShort(fetchedAtMs), data: factData },
      preset: { sch_names: schNames, data: {} },
      attentionText: emergency ? 'В Одеській області діють екстрені відключення електроенергії (ДТЭК)' : '',
      cachedAtMs: Date.now()
    };
  }

  function parseMrkaktuz(raw) {
    if (!raw || !raw.schedules || typeof raw.schedules !== 'object') return null;
    const slugs = (Array.isArray(raw.groups) && raw.groups.length) ? raw.groups : Object.keys(raw.schedules);
    if (!slugs.length) return null;

    const gKeys = [];
    const schNames = {};
    const painted = {};
    const factDates = new Set();

    slugs.forEach(slug => {
      const gKey = slug.startsWith('GPV') ? slug : `GPV${slug}`;
      gKeys.push(gKey);
      schNames[gKey] = gKey.replace(/^GPV/, '');
      const intervals = Array.isArray(raw.schedules[slug]?.intervals) ? raw.schedules[slug].intervals : [];
      intervals.forEach(iv => {
        if (!iv || iv.origin !== 'fact') return;
        const startMs = Date.parse(iv.start);
        const endMs = Date.parse(iv.end);
        if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs <= startMs) return;
        const status = iv.kind === 'off' ? 'off' : ((iv.kind === 'possible' || iv.kind === 'maybe') ? 'maybe' : 'on');
        for (let t = startMs, guard = 0; t < endMs && guard < 96; t += 1800000, guard++) {
          const info = getKyivNowParts(new Date(t));
          const slotIdx = info.hour * 2 + (info.minute >= 30 ? 1 : 0);
          factDates.add(info.dateStr);
          if (status !== 'on') {
            if (!painted[info.dateStr]) painted[info.dateStr] = {};
            if (!painted[info.dateStr][gKey]) painted[info.dateStr][gKey] = {};
            painted[info.dateStr][gKey][slotIdx] = status;
          }
        }
      });
    });

    const factData = {};
    factDates.forEach(dateStr => {
      const dayKey = dateStrToNoonTs(dateStr);
      if (!dayKey) return;
      factData[dayKey] = {};
      gKeys.forEach(gKey => {
        const dayPainted = painted[dateStr]?.[gKey] || {};
        const slots = [];
        for (let i = 0; i < 48; i++) slots.push(dayPainted[i] || 'on');
        factData[dayKey][gKey] = slotsToHourMap(slots);
      });
    });

    const updIso = String(raw.updatedAt || '');
    const srcUpd = String(raw.status?.sourceUpdatedAt || '').trim();
    const sourceUpdatedMs = parseKyivDotDateMs(srcUpd);
    const fetchedParsed = Date.parse(updIso);
    const fetchedAtMs = !Number.isNaN(fetchedParsed) ? fetchedParsed : sourceUpdatedMs;

    return {
      lastUpdated: updIso,
      dataAgeMin: parseAgeMin(updIso),
      sourceUpdatedMs,
      fetchedAtMs,
      sourceOrder: 1,
      emergency: false,
      ok: raw.status ? raw.status.ok !== false : true,
      source: 'ДТЭК (OEM)',
      fact: { update: srcUpd || formatIsoKyivShort(updIso), data: factData },
      preset: { sch_names: schNames, data: {} },
      attentionText: '',
      cachedAtMs: Date.now()
    };
  }

  function parseBaskerville(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const factUpdate = raw.fact?.update || raw.fact?.updateFact || '';
    const sourceUpdatedMs = parseKyivDotDateMs(factUpdate);
    const fetchedParsed = Date.parse(raw.lastUpdated || '');
    return {
      lastUpdated: raw.lastUpdated || '',
      dataAgeMin: parseAgeMin(raw.lastUpdated),
      sourceUpdatedMs,
      fetchedAtMs: !Number.isNaN(fetchedParsed) ? fetchedParsed : sourceUpdatedMs,
      sourceOrder: 3,
      emergency: false,
      ok: raw.lastUpdateStatus ? raw.lastUpdateStatus.ok !== false : true,
      source: 'ДТЭК',
      fact: raw.fact || {},
      preset: raw.preset || {},
      attentionText: raw.attention?.text || '',
      cachedAtMs: Date.now()
    };
  }

  function hasFactDate(candidate, dateStr) {
    const dk = resolveFactKey(candidate?.fact?.data, dateStr);
    return Boolean(dk && candidate.fact.data[dk] && Object.keys(candidate.fact.data[dk]).length > 0);
  }

  function dayDigest(candidate, dateStr) {
    const dk = resolveFactKey(candidate?.fact?.data, dateStr);
    if (!dk || !candidate.fact.data[dk]) return '';
    return Object.keys(candidate.fact.data[dk]).sort().map(g => `${g}:${extractSlots(candidate.fact.data[dk][g]).join('')}`).join('|');
  }

  function schedulesMatch(a, b, dates) {
    return dates.every(d => {
      if (!d) return true;
      const ha = hasFactDate(a, d), hb = hasFactDate(b, d);
      return ha === hb && (!ha || dayDigest(a, d) === dayDigest(b, d));
    });
  }

  function pickBestSchedule(candidates, todayStr, tmrwStr) {
    const usable = candidates.filter(c => c?.fact?.data && Object.keys(c.fact.data).length > 0);
    if (!usable.length) return null;
    const ranked = usable.slice().sort((a, b) => {
      const aT = hasFactDate(a, tmrwStr) ? 1 : 0, bT = hasFactDate(b, tmrwStr) ? 1 : 0;
      if (aT !== bT) return bT - aT;
      const aD = hasFactDate(a, todayStr) ? 1 : 0, bD = hasFactDate(b, todayStr) ? 1 : 0;
      if (aD !== bD) return bD - aD;
      const aOk = a.ok !== false ? 1 : 0, bOk = b.ok !== false ? 1 : 0;
      if (aOk !== bOk) return bOk - aOk;
      if (a.sourceUpdatedMs > 0 && b.sourceUpdatedMs > 0 && Math.abs(a.sourceUpdatedMs - b.sourceUpdatedMs) >= 60000) {
        return b.sourceUpdatedMs - a.sourceUpdatedMs;
      }
      if (!schedulesMatch(a, b, [todayStr, tmrwStr])) {
        const diff = (b.fetchedAtMs || 0) - (a.fetchedAtMs || 0);
        if (Math.abs(diff) >= 300000) return diff;
      }
      return (a.sourceOrder || 9) - (b.sourceOrder || 9);
    });

    const winner = { ...ranked[0] };
    const baskerville = candidates.find(c => c?.sourceOrder === 3);
    const svitloProxy = candidates.find(c => c?.sourceOrder === 2);
    if (baskerville) {
      if (!Object.keys(winner.preset?.sch_names || {}).length || !Object.keys(winner.preset?.data || {}).length) {
        winner.preset = baskerville.preset || winner.preset;
      }
      if (!winner.attentionText && baskerville.attentionText) {
        winner.attentionText = baskerville.attentionText;
      }
    }
    if (svitloProxy?.emergency && !/екстрені|аварійні|не діють/i.test(winner.attentionText || '')) {
      winner.attentionText = svitloProxy.attentionText;
    }
    return winner;
  }

  async function fetchJsonWithTimeout(url, timeoutMs = 8000) {
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
    try {
      const res = await fetch(url, ctrl ? { signal: ctrl.signal } : undefined);
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return await res.json();
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  function normalizeGroupList(data) {
    let keys = Object.keys(data?.preset?.sch_names || {});
    if (!keys.length && data?.fact?.data) {
      const firstDay = Object.keys(data.fact.data)[0];
      if (firstDay) keys = Object.keys(data.fact.data[firstDay]);
    }
    keys = keys.filter(k => k.startsWith('GPV'));
    if (!keys.length) {
      for (let i = 1; i <= 6; i++) keys.push(`GPV${i}.1`, `GPV${i}.2`);
    }
    return keys.sort((a, b) => {
      const ma = a.match(/(\d+)\.(\d+)/);
      const mb = b.match(/(\d+)\.(\d+)/);
      if (!ma || !mb) return a.localeCompare(b);
      return (Number(ma[1]) - Number(mb[1])) || (Number(ma[2]) - Number(mb[2]));
    });
  }

  function resolveFactKey(factData, targetDateStr) {
    if (!factData) return null;
    for (const k of Object.keys(factData)) {
      const ts = Number(k);
      if (!Number.isNaN(ts)) {
        if (getKyivNowParts(new Date(ts * 1000)).dateStr === targetDateStr) return k;
      }
    }
    return null;
  }

  function extractSlots(dayGroupObj) {
    const slots = [];
    for (let h = 1; h <= 24; h++) {
      const v = String(dayGroupObj?.[String(h)] || 'yes');
      if (v === 'yes') slots.push('on', 'on');
      else if (v === 'no') slots.push('off', 'off');
      else if (v === 'maybe') slots.push('maybe', 'maybe');
      else if (v === 'first') slots.push('off', 'on');
      else if (v === 'second') slots.push('on', 'off');
      else if (v === 'mfirst') slots.push('maybe', 'on');
      else if (v === 'msecond') slots.push('on', 'maybe');
      else slots.push('maybe', 'maybe');
    }
    return slots;
  }

  function convertSvitlobotSlots(daySlots) {
    const map = {};
    for (let h = 0; h < 24; h++) {
      const v = Number(daySlots?.[h] ?? 0);
      if (v === 0) map[String(h + 1)] = 'yes';
      else if (v === 1) map[String(h + 1)] = 'no';
      else if (v === 2) map[String(h + 1)] = 'first';
      else if (v === 3) map[String(h + 1)] = 'second';
      else map[String(h + 1)] = 'maybe';
    }
    return map;
  }

  async function fetchSvitlobotBackup(groupKey) {
    const slug = groupKey.replace(/^GPV/, '');
    const res = await fetch(`${SVITLOBOT_BASE}${encodeURIComponent(slug)}.json?v=${Math.floor(Date.now() / 60000)}`);
    if (!res.ok) throw new Error('Svitlobot HTTP ' + res.status);
    const raw = await res.json();
    const factData = {};
    (raw.days || []).forEach(day => {
      if (!day?.date || !Array.isArray(day.slots)) return;
      const [y, m, d] = day.date.split('-').map(Number);
      const ts = Math.floor(Date.UTC(y, m - 1, d, 0, 0, 0) / 1000) - 7200;
      factData[String(ts)] = { [groupKey]: convertSvitlobotSlots(day.slots) };
    });
    const updIso = raw.source_updated_at || raw.updated_at || '';
    return {
      lastUpdated: updIso,
      dataAgeMin: parseAgeMin(updIso),
      source: 'Svitlobot (резерв)',
      fact: { update: updIso ? new Date(updIso).toLocaleString('uk-UA') : 'резерв', data: factData },
      preset: { data: {} },
      attentionText: '',
      cachedAtMs: Date.now()
    };
  }

  function hydrateScheduleFromCache() {
    try {
      const raw = localStorage.getItem('odessa_svet_cache_v3') || localStorage.getItem('odessa_svet_cache_v2');
      if (!raw) return false;
      const parsed = JSON.parse(raw);
      if (parsed && parsed.fact) {
        state.data = parsed;
        state.isOfflineCache = true;
        renderAll();
        return true;
      }
    } catch (e) {}
    return false;
  }

  async function loadSchedule(manual = false) {
    const btn = document.getElementById('btn-refresh');
    if (manual) btn.classList.add('spinning');
    const bust = manual ? Date.now() : Math.floor(Date.now() / 60000);
    try {
      const settled = await Promise.allSettled([
        fetchJsonWithTimeout(`${SVITLO_PROXY_URL}?v=${bust}`),
        fetchJsonWithTimeout(`${MRKAKTUZ_URL}?v=${bust}`),
        fetchJsonWithTimeout(`${JSON_URL}?v=${bust}`)
      ]);
      const parsers = [parseSvitloProxy, parseMrkaktuz, parseBaskerville];
      const candidates = [];
      settled.forEach((item, idx) => {
        if (item.status !== 'fulfilled') return;
        try {
          const parsed = parsers[idx](item.value);
          if (parsed) candidates.push(parsed);
        } catch (e) {}
      });

      const todayParts = getKyivNowParts();
      const tmrwParts = getTomorrowParts(todayParts);
      let nextData = pickBestSchedule(candidates, todayParts.dateStr, tmrwParts.dateStr);
      if (!nextData) throw new Error('Все основные источники недоступны');

      state.data = nextData;
      state.isOfflineCache = false;
      try { localStorage.setItem('odessa_svet_cache_v3', JSON.stringify(nextData)); } catch (e) {}
      renderAll();
      if (manual) showToast(`✨ График обновлён (${nextData.source})`);
    } catch (err) {
      try {
        const backup = await fetchSvitlobotBackup(state.group);
        state.data = backup;
        state.isOfflineCache = false;
        try { localStorage.setItem('odessa_svet_cache_v3', JSON.stringify(backup)); } catch (e) {}
        renderAll();
        if (manual) showToast('📡 Подключён резервный источник');
      } catch (e2) {
        if (state.data) {
          state.isOfflineCache = true;
          renderAll();
          if (manual) showToast('⚠️ Офлайн: показан сохранённый кэш');
        } else {
          showToast('⚠️ Не удалось загрузить данные');
        }
      }
    } finally {
      btn.classList.remove('spinning');
    }
  }

  // ===== Погода + Море + Тревоги + Крауд + Задачи с ботом =====
  function describeWmo(code, isDay) {
    const c = Number(code);
    if (c === 0) return { icon: isDay ? '☀️' : '🌙', label: 'ясно', kind: 'clear' };
    if (c === 1 || c === 2) return { icon: isDay ? '🌤' : '☁️', label: 'малооблачно', kind: 'clear' };
    if (c === 3) return { icon: '☁️', label: 'пасмурно', kind: 'cloud' };
    if (c === 45 || c === 48) return { icon: '🌫', label: 'туман', kind: 'fog' };
    if ((c >= 51 && c <= 67) || (c >= 80 && c <= 82)) return { icon: '🌧', label: 'дождь', kind: 'rain' };
    if ((c >= 71 && c <= 77) || c === 85 || c === 86) return { icon: '❄️', label: 'снег', kind: 'snow' };
    if (c >= 95) return { icon: '⛈', label: 'гроза', kind: 'rain' };
    return { icon: '🌤', label: 'переменно', kind: 'cloud' };
  }

  async function loadCityWeatherAndSea() {
    try {
      const cached = JSON.parse(localStorage.getItem('odessa_weather_cache_v1') || 'null');
      if (cached && Date.now() - cached.updatedAtMs < 900000) {
        state.weather = cached;
        renderCityStrip();
        return;
      }
    } catch (e) {}

    try {
      const [wRes, mRes] = await Promise.all([fetch(WEATHER_URL), fetch(MARINE_URL).catch(() => null)]);
      if (!wRes.ok) return;
      const w = await wRes.json();
      const cur = w.current || {};
      const daily = w.daily || {};
      const wmo = describeWmo(cur.weather_code, Number(cur.is_day) === 1);
      const obj = {
        temp: cur.temperature_2m,
        feelsLike: cur.apparent_temperature,
        windKmh: cur.wind_speed_10m,
        icon: wmo.icon,
        desc: wmo.label,
        kind: wmo.kind,
        isDay: Number(cur.is_day) === 1,
        sunrise: daily.sunrise?.[0]?.slice(11, 16) || '',
        sunset: daily.sunset?.[0]?.slice(11, 16) || '',
        seaTemp: null,
        waveHeight: null,
        updatedAtMs: Date.now()
      };
      if (mRes && mRes.ok) {
        const m = await mRes.json();
        obj.seaTemp = m.current?.sea_surface_temperature ?? null;
        obj.waveHeight = m.current?.wave_height ?? null;
      }
      state.weather = obj;
      try { localStorage.setItem('odessa_weather_cache_v1', JSON.stringify(obj)); } catch (e) {}
      renderCityStrip();
    } catch (e) {}
  }

  async function loadMetaFromGas() {
    try {
      const res = await fetch(`${WEB_APP_URL}?api=meta&v=${Date.now()}`);
      if (!res.ok) return;
      const data = await res.json();
      if (data && data.ok) {
        if (data.weather && !state.weather) state.weather = data.weather;
        if (data.alert) state.alert = data.alert;
        if (data.crowd) state.crowd = data.crowd;
        renderCityStrip();
        renderCrowdCard();
      }
    } catch (e) {}
  }

  async function callMiniAppApi(payload) {
    const res = await fetch(`${WEB_APP_URL}?api=miniapp`, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(Object.assign({}, payload, {
        initData: tg?.initData || '',
        clientId: state.clientId
      }))
    });
    return await res.json();
  }

  async function syncTasksFromBot() {
    if (!tg?.initData) return;
    try {
      const res = await callMiniAppApi({ action: 'get_tasks' });
      if (res && res.ok && Array.isArray(res.tasks)) {
        state.tasks = res.tasks;
        savePrefs();
        renderTasksPanel();
        document.getElementById('tasks-sync-hint').textContent = '☁️ Синхронизировано с ботом (напомнит при включении)';
      }
    } catch (e) {}
  }

  // ===== Слоты и рендер =====
  function getDaySlots(groupKey, mode) {
    const nowParts = getKyivNowParts();
    const tmrwParts = getTomorrowParts(nowParts);
    const target = mode === 'tomorrow' ? tmrwParts : nowParts;
    const factKey = resolveFactKey(state.data?.fact?.data, target.dateStr);

    if (factKey && state.data.fact.data[factKey]?.[groupKey]) {
      return { slots: extractSlots(state.data.fact.data[factKey][groupKey]), isPreset: false, parts: target };
    }
    const presetObj = state.data?.preset?.data?.[groupKey]?.[String(target.dow)];
    if (presetObj) {
      return { slots: extractSlots(presetObj), isPreset: true, parts: target };
    }
    return { slots: null, isPreset: false, parts: target };
  }

  function getGroupLiveStatus(groupKey) {
    const nowParts = getKyivNowParts();
    const { slots } = getDaySlots(groupKey, 'today');
    if (!slots) return 'on';
    const idx = Math.min(47, Math.floor((nowParts.hour * 60 + nowParts.minute) / 30));
    return slots[idx];
  }

  function mergeIntervals(slots) {
    const res = [];
    let start = 0;
    for (let i = 1; i <= slots.length; i++) {
      if (i === slots.length || slots[i] !== slots[start]) {
        res.push({ status: slots[start], start, end: i });
        start = i;
      }
    }
    return res;
  }

  function polarToXY(cx, cy, r, deg) {
    const rad = (deg * Math.PI) / 180;
    return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) };
  }

  function describeArc(cx, cy, r, startDeg, endDeg) {
    const s = polarToXY(cx, cy, r, startDeg);
    const e = polarToXY(cx, cy, r, endDeg);
    const largeArc = endDeg - startDeg <= 180 ? '0' : '1';
    return `M ${s.x.toFixed(2)} ${s.y.toFixed(2)} A ${r} ${r} 0 ${largeArc} 1 ${e.x.toFixed(2)} ${e.y.toFixed(2)}`;
  }

  function renderDial(slots, curSlot, isToday, nowFractionDeg) {
    const svg = document.getElementById('dial-svg');
    const cx = 140, cy = 140, r = 108;
    let html = `
      <defs>
        <filter id="goldGlow" x="-30%" y="-30%" width="160%" height="160%">
          <feGaussianBlur stdDeviation="2.6" result="blur"/>
          <feMerge><feMergeNode in="blur"/><feMergeNode in="SourceGraphic"/></feMerge>
        </filter>
      </defs>
    `;

    const step = 360 / 48;
    const gap = 1.4;
    for (let i = 0; i < 48; i++) {
      const startDeg = -90 + i * step + gap / 2;
      const endDeg = -90 + (i + 1) * step - gap / 2;
      const st = slots[i];

      let stroke = 'rgba(15, 23, 42, 0.72)';
      let filterAttr = '';
      if (st === 'on') {
        stroke = '#ffd166';
        filterAttr = state.ecoMode ? '' : 'filter="url(#goldGlow)"';
      } else if (st === 'maybe') {
        stroke = '#fb923c';
      }

      const opacity = isToday && i < curSlot ? (st === 'on' ? 0.36 : 0.45) : 1;
      html += `<path d="${describeArc(cx, cy, r, startDeg, endDeg)}" fill="none" stroke="${stroke}" stroke-width="14" stroke-linecap="butt" opacity="${opacity}" ${st === 'on' && (!isToday || i >= curSlot) ? filterAttr : ''}/>`;
    }

    [{ txt: '00', deg: -90 }, { txt: '06', deg: 0 }, { txt: '12', deg: 90 }, { txt: '18', deg: 180 }].forEach(l => {
      const p = polarToXY(cx, cy, r + 21, l.deg);
      html += `<text x="${p.x.toFixed(1)}" y="${(p.y + 4).toFixed(1)}" text-anchor="middle" fill="rgba(255,255,255,0.55)" font-size="11" font-weight="700">${l.txt}</text>`;
    });

    if (isToday) {
      const p = polarToXY(cx, cy, r, nowFractionDeg);
      html += `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="8" fill="#ffffff" stroke="#0f172a" stroke-width="2.5"/>`;
    }
    svg.innerHTML = html;
  }

  function renderCityStrip() {
    const wEl = document.getElementById('city-weather-text');
    const aEl = document.getElementById('city-alert-pill');

    if (state.weather) {
      const w = state.weather;
      const seaPart = w.seaTemp !== null && w.seaTemp !== undefined ? ` · 🌊 ${Number(w.seaTemp).toFixed(1)}°C` : '';
      wEl.textContent = `${w.icon} ${Math.round(w.temp)}°C (${w.desc})${seaPart}`;
    } else {
      wEl.textContent = '🌊 Одесса';
    }

    if (state.alert) {
      aEl.classList.toggle('active', Boolean(state.alert.active));
      aEl.textContent = state.alert.active ? '🔴 Тревога!' : '🟢 Спокойно';
    } else {
      aEl.classList.remove('active');
      aEl.textContent = '⚪️ Тревоги';
    }
  }

  function renderCrowdCard() {
    const infoEl = document.getElementById('crowd-info');
    const summary = state.crowd?.[state.group];
    const grp = state.group.replace(/^GPV/, '');
    if (summary && summary.total > 0 && summary.status) {
      const stTxt = summary.status === 'on' ? 'свет ЕСТЬ 💡' : 'света НЕТ 🕯';
      infoEl.innerHTML = '';
      const strong = document.createElement('strong');
      strong.textContent = `👥 По факту в ${grp}: ${stTxt}`;
      const sub = document.createTextNode(` (${summary.total} отм., ${summary.lastAtStr})`);
      infoEl.appendChild(strong);
      infoEl.appendChild(sub);
    } else {
      infoEl.innerHTML = '';
      const strong = document.createElement('strong');
      strong.textContent = `👥 По факту (${grp}):`;
      infoEl.appendChild(strong);
      infoEl.appendChild(document.createTextNode(' отметьте, если график расходится'));
    }
  }

  function renderAll() {
    renderCityStrip();
    renderCrowdCard();
    renderPlacesPanel();
    renderTasksPanel();

    if (!state.data) return;
    const nowParts = getKyivNowParts();
    const todayRes = getDaySlots(state.group, 'today');
    const tmrwRes = getDaySlots(state.group, 'tomorrow');
    const activeRes = state.dayMode === 'tomorrow' ? tmrwRes : todayRes;

    document.getElementById('tab-today').classList.toggle('active', state.dayMode === 'today');
    document.getElementById('tab-tomorrow').classList.toggle('active', state.dayMode === 'tomorrow');

    const grpLabel = state.group.replace(/^GPV/, '');
    document.getElementById('date-subtitle').textContent =
      `${activeRes.parts.weekdayRu}, ${activeRes.parts.dispDate} • Гр. ${grpLabel}`;
    document.getElementById('day-badge').textContent =
      (state.dayMode === 'tomorrow' ? 'Завтра' : 'Сегодня') + (activeRes.isPreset ? ' (шаблон)' : '');

    const att = state.data.attentionText || '';
    const lowAtt = att.toLowerCase();
    const isEmergency = lowAtt.includes('екстрені') || lowAtt.includes('аварійні') || lowAtt.includes('не діють');
    const bannerEl = document.getElementById('alert-banner');
    if (att && isEmergency) {
      bannerEl.textContent = '🚨 ДТЭК предупреждает: ' + att.replace(/\s+/g, ' ').slice(0, 200);
      bannerEl.classList.add('visible');
    } else {
      bannerEl.classList.remove('visible');
    }

    renderFavChips();

    const slots = activeRes.slots;
    if (!slots) {
      document.getElementById('hero-pill').textContent = '🕒 Ожидание';
      document.getElementById('hero-timer').textContent = '--:--';
      document.getElementById('hero-sub').textContent = 'График на этот день ещё готовится';
      document.getElementById('dial-svg').innerHTML = '';
      document.getElementById('hour-grid').innerHTML = '';
      document.getElementById('intervals-list').innerHTML = '<div class="iv-row">Официальный график ещё не опубликован.</div>';
      return;
    }

    const nowMins = nowParts.hour * 60 + nowParts.minute;
    const curSlot = Math.min(47, Math.floor(nowMins / 30));
    const curStatus = todayRes.slots ? todayRes.slots[curSlot] : 'on';

    document.body.classList.remove('mode-on', 'mode-off', 'mode-maybe');
    document.body.classList.add(`mode-${curStatus}`);
    if (tg) {
      const hdrColor = state.ecoMode ? '#000000' : (curStatus === 'on' ? '#0b2545' : (curStatus === 'off' ? '#060b16' : '#1e1633'));
      try { tg.setHeaderColor(hdrColor); tg.setBackgroundColor(hdrColor); } catch (e) {}
    }

    const nowFracDeg = -90 + ((nowMins + nowParts.second / 60) / 1440) * 360;
    state.lastSlotRenderKey = `${nowParts.dateStr}:${nowMins}`;
    renderDial(slots, curSlot, state.dayMode === 'today', nowFracDeg);
    updateLiveTimer();

    const onSlots = slots.filter(s => s === 'on').length;
    const offSlots = slots.filter(s => s === 'off').length;
    document.getElementById('m-light').textContent = formatDur(onSlots * 30);
    document.getElementById('m-off').textContent = formatDur(offSlots * 30);
    document.getElementById('m-group').textContent = grpLabel;

    renderHourGrid(slots, curSlot, state.dayMode === 'today');
    renderIntervals(slots, curSlot, state.dayMode === 'today');
    updateQuote(curStatus);

    const metaParts = [];
    const upd = state.data.fact?.update || '';
    metaParts.push((state.data.source || 'ДТЭК') + (upd ? ` от ${upd}` : ''));
    if (state.isOfflineCache) metaParts.push('⚠️ офлайн-кэш');
    if ((state.data.dataAgeMin || 0) > 180) metaParts.push('⏳ уст.');
    document.getElementById('footer-meta').textContent = metaParts.join(' • ');
  }

  function updateLiveTimer() {
    if (!state.data) return;
    const nowParts = getKyivNowParts();
    const curMinuteKey = `${nowParts.dateStr}:${nowParts.hour * 60 + nowParts.minute}`;
    if (state.lastSlotRenderKey && curMinuteKey !== state.lastSlotRenderKey) {
      renderAll();
      return;
    }

    const todayRes = getDaySlots(state.group, 'today');
    const tmrwRes = getDaySlots(state.group, 'tomorrow');
    if (!todayRes.slots) return;

    const nowSecOfDay = nowParts.hour * 3600 + nowParts.minute * 60 + nowParts.second;
    const curSlot = Math.min(47, Math.floor(nowSecOfDay / 1800));
    const pillEl = document.getElementById('hero-pill');
    const timerEl = document.getElementById('hero-timer');
    const subEl = document.getElementById('hero-sub');

    if (state.dayMode === 'tomorrow') {
      const tSlots = tmrwRes.slots || [];
      const onPct = Math.round((tSlots.filter(s => s === 'on').length / 48) * 100);
      pillEl.textContent = tmrwRes.isPreset ? '📋 Шаблон завтра' : '📅 График завтра';
      timerEl.textContent = `${onPct}%`;
      subEl.textContent = 'со светом завтра за сутки';
      return;
    }

    const curStatus = todayRes.slots[curSlot];
    const combined = todayRes.slots.concat(tmrwRes.slots || []);
    let nextIdx = -1;
    for (let j = curSlot + 1; j < combined.length; j++) {
      if (combined[j] !== curStatus) { nextIdx = j; break; }
    }

    pillEl.textContent = curStatus === 'on' ? '☀️ Свет есть' : (curStatus === 'off' ? '🕯 Пауза' : '🌤 Серая зона');

    if (nextIdx === -1) {
      timerEl.textContent = '24:00+';
      subEl.textContent = curStatus === 'on' ? 'До конца суток без отключений 🎉' : 'Ждём обновления графика';
    } else {
      const diffSec = Math.max(0, nextIdx * 1800 - nowSecOfDay);
      timerEl.textContent = `${pad2(Math.floor(diffSec / 3600))}:${pad2(Math.floor((diffSec % 3600) / 60))}:${pad2(diffSec % 60)}`;
      const targetTime = slotToTime(nextIdx % 48) + (nextIdx >= 48 ? ' (завтра)' : '');
      if (curStatus === 'on') subEl.textContent = (combined[nextIdx] === 'off' ? 'до отключения в ' : 'до серой зоны в ') + targetTime;
      else if (curStatus === 'off') subEl.textContent = `свет вернётся в ${targetTime} ✨`;
      else subEl.textContent = `изменение в ${targetTime}`;
    }
  }

  function renderFavChips() {
    const bar = document.getElementById('fav-bar');
    bar.innerHTML = '';
    state.favorites.forEach(g => {
      const btn = document.createElement('button');
      btn.className = 'fav-chip' + (g === state.group ? ' active' : '');
      const dot = document.createElement('span');
      dot.className = 'status-dot ' + getGroupLiveStatus(g);
      const lbl = document.createElement('span');
      lbl.textContent = g.replace(/^GPV/, '');
      btn.appendChild(dot);
      btn.appendChild(lbl);
      btn.onclick = () => selectGroup(g);
      bar.appendChild(btn);
    });

    const addBtn = document.createElement('button');
    addBtn.className = 'fav-chip';
    addBtn.textContent = '＋ Ещё';
    addBtn.onclick = openGroupSheet;
    bar.appendChild(addBtn);
  }

  function renderHourGrid(slots, curSlot, isToday) {
    const grid = document.getElementById('hour-grid');
    grid.innerHTML = '';
    const curHour = Math.floor(curSlot / 2);

    for (let h = 0; h < 24; h++) {
      const cell = document.createElement('div');
      cell.className = 'hour-cell' + (isToday && h === curHour ? ' is-now' : '') + (state.selectedHour === h ? ' selected' : '');
      const halves = document.createElement('div');
      halves.className = 'hour-halves';
      const h1 = document.createElement('div'); h1.className = 'half ' + slots[h * 2];
      const h2 = document.createElement('div'); h2.className = 'half ' + slots[h * 2 + 1];
      halves.appendChild(h1); halves.appendChild(h2);
      const num = document.createElement('div'); num.className = 'hour-num'; num.textContent = pad2(h);
      cell.appendChild(halves); cell.appendChild(num);
      cell.onclick = () => {
        haptic('light');
        state.selectedHour = h;
        renderHourGrid(slots, curSlot, isToday);
        updateInspector(slots, h);
      };
      grid.appendChild(cell);
    }
    updateInspector(slots, state.selectedHour !== null ? state.selectedHour : (isToday ? curHour : 12));
  }

  function updateInspector(slots, h) {
    const el = document.getElementById('hour-inspector');
    const mapTxt = { on: '☀️ свет есть', off: '🕯 пауза', maybe: '🌤 возможно' };
    const s1 = slots[h * 2], s2 = slots[h * 2 + 1];
    const left = document.createElement('span');
    left.textContent = `${pad2(h)}:00 – ${pad2(h + 1)}:00`;
    left.style.fontWeight = '700';
    const right = document.createElement('span');
    right.textContent = s1 === s2 ? mapTxt[s1] : `${pad2(h)}:00 ${mapTxt[s1]} • ${pad2(h)}:30 ${mapTxt[s2]}`;
    el.innerHTML = '';
    el.appendChild(left);
    el.appendChild(right);
  }

  function renderIntervals(slots, curSlot, isToday) {
    const ivs = mergeIntervals(slots);
    const list = document.getElementById('intervals-list');
    list.innerHTML = '';

    const startFrom = isToday ? curSlot : 0;
    let bestOn = null;
    ivs.filter(iv => iv.status === 'on' && iv.end > startFrom).forEach(iv => {
      const effStart = Math.max(iv.start, startFrom);
      const len = iv.end - effStart;
      if (!bestOn || len > bestOn.len) bestOn = { start: effStart, end: iv.end, len };
    });

    const bestEl = document.getElementById('best-window');
    if (bestOn && bestOn.len >= 4) {
      bestEl.style.display = 'flex';
      bestEl.textContent = `⚡ Лучшее окно со светом: ${slotToTime(bestOn.start)} – ${slotToTime(bestOn.end)} (${formatDur(bestOn.len * 30)})`;
    } else {
      bestEl.style.display = 'none';
    }

    const offAndMaybe = ivs.filter(iv => iv.status !== 'on');
    if (offAndMaybe.length === 0) {
      const row = document.createElement('div');
      row.className = 'iv-row';
      row.textContent = '🎉 Ни одного отключения! Целый день со светом!';
      list.appendChild(row);
      return;
    }

    offAndMaybe.forEach(iv => {
      const row = document.createElement('div'); row.className = 'iv-row';
      const left = document.createElement('div'); left.className = 'iv-left';
      left.textContent = (iv.status === 'off' ? '🔌 ' : '🌫 ') + `${slotToTime(iv.start)} – ${slotToTime(iv.end)}`;
      const dur = document.createElement('div'); dur.className = 'iv-dur';
      dur.textContent = formatDur((iv.end - iv.start) * 30);
      row.appendChild(left); row.appendChild(dur);
      list.appendChild(row);
    });
  }

  function updateQuote(status) {
    const P = window.SVET_PHRASES || { quotes: { on: ['Одесса сияет ✨'] }, roasts: [] };
    const pool = status === 'off' && P.roasts?.length && state.quoteIdx % 2 === 1
      ? P.roasts
      : (P.quotes[status] || P.quotes.on);
    document.getElementById('quote-text').textContent = pool[state.quoteIdx % pool.length];
  }

  // ===== Вкладка «Мои места» =====
  function renderPlacesPanel() {
    const container = document.getElementById('places-list');
    container.innerHTML = '';
    const nowParts = getKyivNowParts();
    const nowPct = ((nowParts.hour * 60 + nowParts.minute) / 1440) * 100;
    const curSlot = Math.min(47, Math.floor((nowParts.hour * 60 + nowParts.minute) / 30));

    state.places.forEach(place => {
      const card = document.createElement('div');
      card.className = 'place-card' + (place.group === state.group ? ' active-place' : '');

      const head = document.createElement('div');
      head.className = 'place-head';

      const left = document.createElement('div');
      const title = document.createElement('div');
      title.className = 'place-title';
      const st = getGroupLiveStatus(place.group);
      const dot = document.createElement('span');
      dot.className = 'status-dot ' + st;
      const nameSpan = document.createElement('span');
      nameSpan.textContent = `${place.emoji} ${place.name} · ${place.group.replace(/^GPV/, '')}`;
      title.appendChild(dot);
      title.appendChild(nameSpan);

      const res = state.data ? getDaySlots(place.group, 'today') : { slots: null };
      let nextTxt = st === 'on' ? 'Сейчас свет есть' : (st === 'off' ? 'Сейчас пауза' : 'Серая зона');
      if (res.slots) {
        for (let j = curSlot + 1; j < res.slots.length; j++) {
          if (res.slots[j] !== res.slots[curSlot]) {
            nextTxt += ` · до ${slotToTime(j)}`;
            break;
          }
        }
      }
      const sub = document.createElement('div');
      sub.className = 'place-sub';
      sub.textContent = nextTxt;
      left.appendChild(title);
      left.appendChild(sub);

      const btns = document.createElement('div');
      btns.className = 'place-actions';

      const openBtn = document.createElement('button');
      openBtn.className = 'mini-pill-btn';
      openBtn.textContent = 'Открыть';
      openBtn.onclick = () => {
        selectGroup(place.group);
        switchTab('light');
      };

      const editBtn = document.createElement('button');
      editBtn.className = 'mini-pill-btn';
      editBtn.textContent = '✏️';
      editBtn.onclick = () => openPlaceModal(place);

      btns.appendChild(openBtn);
      if (state.places.length > 1) {
        const delBtn = document.createElement('button');
        delBtn.className = 'mini-pill-btn';
        delBtn.textContent = '🗑';
        delBtn.onclick = () => {
          state.places = state.places.filter(p => p.id !== place.id);
          savePrefs();
          renderPlacesPanel();
        };
        btns.appendChild(editBtn);
        btns.appendChild(delBtn);
      } else {
        btns.appendChild(editBtn);
      }

      head.appendChild(left);
      head.appendChild(btns);
      card.appendChild(head);

      if (res.slots) {
        const bar = document.createElement('div');
        bar.className = 'timeline-bar';
        res.slots.forEach(s => {
          const seg = document.createElement('div');
          seg.className = 'tl-seg ' + s;
          bar.appendChild(seg);
        });
        const needle = document.createElement('div');
        needle.className = 'tl-needle';
        needle.style.left = nowPct.toFixed(2) + '%';
        bar.appendChild(needle);
        card.appendChild(bar);

        const ticks = document.createElement('div');
        ticks.className = 'timeline-ticks';
        ['00:00', '06:00', '12:00', '18:00', '24:00'].forEach(t => {
          const sp = document.createElement('span'); sp.textContent = t; ticks.appendChild(sp);
        });
        card.appendChild(ticks);
      }
      container.appendChild(card);
    });
  }

  function openPlaceModal(existingPlace) {
    state.editingPlaceId = existingPlace ? existingPlace.id : null;
    state.editingPlaceEmoji = existingPlace ? existingPlace.emoji : '📍';
    state.editingPlaceGroup = existingPlace ? existingPlace.group : state.group;
    document.getElementById('place-modal-title').textContent = existingPlace ? 'Редактировать место' : 'Новое место';
    document.getElementById('place-name-input').value = existingPlace ? existingPlace.name : '';

    const emojiRow = document.getElementById('place-emoji-row');
    emojiRow.innerHTML = '';
    PLACE_EMOJIS.forEach(em => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'emoji-btn' + (em === state.editingPlaceEmoji ? ' active' : '');
      b.textContent = em;
      b.onclick = () => {
        state.editingPlaceEmoji = em;
        emojiRow.querySelectorAll('.emoji-btn').forEach(x => x.classList.toggle('active', x.textContent === em));
      };
      emojiRow.appendChild(b);
    });

    const grid = document.getElementById('place-groups-grid');
    grid.innerHTML = '';
    normalizeGroupList(state.data).forEach(g => {
      const tile = document.createElement('div');
      tile.className = 'group-tile' + (g === state.editingPlaceGroup ? ' active' : '');
      tile.textContent = g.replace(/^GPV/, '');
      tile.style.justifyContent = 'center';
      tile.style.fontWeight = '700';
      tile.onclick = () => {
        state.editingPlaceGroup = g;
        grid.querySelectorAll('.group-tile').forEach(x => x.classList.remove('active'));
        tile.classList.add('active');
      };
      grid.appendChild(tile);
    });
    document.getElementById('place-backdrop').classList.add('open');
  }

  // ===== Вкладка «Дела на свет» =====
  function renderTasksPanel() {
    const list = document.getElementById('tasks-list');
    list.innerHTML = '';
    const undoneCount = state.tasks.filter(t => !t.done).length;
    const badge = document.getElementById('nav-tasks-badge');
    badge.textContent = String(undoneCount);
    badge.classList.toggle('hidden', undoneCount === 0);

    document.getElementById('btn-clear-done-tasks').classList.toggle('hidden', !state.tasks.some(t => t.done));

    if (state.tasks.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'iv-row';
      empty.textContent = 'Пока пусто. Запишите то, что хочется не забыть сразу после включения света!';
      list.appendChild(empty);
      return;
    }

    state.tasks.forEach(t => {
      const row = document.createElement('div');
      row.className = 'task-row' + (t.done ? ' done' : '');

      const chk = document.createElement('button');
      chk.type = 'button';
      chk.className = 'task-check';
      chk.textContent = t.done ? '✓' : '';
      chk.onclick = () => toggleTask(t.id);

      const txt = document.createElement('div');
      txt.className = 'task-text';
      txt.textContent = t.text;

      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'task-del';
      del.textContent = '🗑';
      del.onclick = () => deleteTask(t.id);

      row.appendChild(chk);
      row.appendChild(txt);
      row.appendChild(del);
      list.appendChild(row);
    });
  }

  async function addTask(text) {
    const clean = text.replace(/\s+/g, ' ').trim().slice(0, 120);
    if (!clean) return;
    haptic('light');
    if (tg?.initData) {
      try {
        const res = await callMiniAppApi({ action: 'add_task', text: clean });
        if (res && res.ok) {
          state.tasks = res.tasks;
          savePrefs();
          renderTasksPanel();
          return;
        }
      } catch (e) {}
    }
    state.tasks.push({ id: Math.random().toString(36).slice(2, 8), text: clean, done: false, ts: Date.now() });
    savePrefs();
    renderTasksPanel();
  }

  async function toggleTask(taskId) {
    haptic('light');
    if (tg?.initData) {
      try {
        const res = await callMiniAppApi({ action: 'toggle_task', taskId });
        if (res && res.ok) {
          state.tasks = res.tasks;
          savePrefs();
          renderTasksPanel();
          return;
        }
      } catch (e) {}
    }
    state.tasks = state.tasks.map(t => t.id === taskId ? Object.assign({}, t, { done: !t.done }) : t);
    savePrefs();
    renderTasksPanel();
  }

  async function deleteTask(taskId) {
    haptic('light');
    if (tg?.initData) {
      try {
        const res = await callMiniAppApi({ action: 'delete_task', taskId });
        if (res && res.ok) {
          state.tasks = res.tasks;
          savePrefs();
          renderTasksPanel();
          return;
        }
      } catch (e) {}
    }
    state.tasks = state.tasks.filter(t => t.id !== taskId);
    savePrefs();
    renderTasksPanel();
  }

  async function clearDoneTasks() {
    haptic('medium');
    if (tg?.initData) {
      try {
        const res = await callMiniAppApi({ action: 'clear_done' });
        if (res && res.ok) {
          state.tasks = res.tasks;
          savePrefs();
          renderTasksPanel();
          return;
        }
      } catch (e) {}
    }
    state.tasks = state.tasks.filter(t => !t.done);
    savePrefs();
    renderTasksPanel();
  }

  // ===== Модалка групп и Погоды =====
  function openGroupSheet() {
    haptic('light');
    const grid = document.getElementById('groups-grid');
    grid.innerHTML = '';
    normalizeGroupList(state.data).forEach(g => {
      const tile = document.createElement('div');
      tile.className = 'group-tile' + (g === state.group ? ' active' : '');
      const left = document.createElement('div');
      left.className = 'group-tile-left';
      const dot = document.createElement('span'); dot.className = 'status-dot ' + getGroupLiveStatus(g);
      const lbl = document.createElement('span'); lbl.textContent = g.replace(/^GPV/, '');
      left.appendChild(dot); left.appendChild(lbl);

      const star = document.createElement('span');
      star.className = 'star-btn';
      const isFav = state.favorites.includes(g);
      star.textContent = isFav ? '★' : '☆';
      star.style.color = isFav ? '#ffd166' : 'rgba(255,255,255,0.45)';
      star.onclick = (e) => {
        e.stopPropagation();
        haptic('medium');
        if (state.favorites.includes(g)) {
          if (state.favorites.length > 1) state.favorites = state.favorites.filter(x => x !== g);
        } else {
          state.favorites.push(g);
          if (state.favorites.length > 6) state.favorites.shift();
        }
        savePrefs();
        openGroupSheet();
        renderFavChips();
      };
      tile.appendChild(left); tile.appendChild(star);
      tile.onclick = () => { selectGroup(g); document.getElementById('sheet-backdrop').classList.remove('open'); };
      grid.appendChild(tile);
    });
    document.getElementById('sheet-backdrop').classList.add('open');
  }

  function openCityModal() {
    const body = document.getElementById('city-modal-body');
    body.innerHTML = '';

    const addBox = (title, text) => {
      const row = document.createElement('div');
      row.className = 'iv-row';
      row.style.flexDirection = 'column';
      row.style.alignItems = 'flex-start';
      row.style.gap = '4px';
      const t = document.createElement('strong'); t.textContent = title;
      const v = document.createElement('span'); v.style.fontSize = '13px'; v.style.color = 'var(--muted)'; v.textContent = text;
      row.appendChild(t); row.appendChild(v);
      body.appendChild(row);
    };

    if (state.weather) {
      const w = state.weather;
      addBox(`${w.icon} Погода в Одессе`, `${Math.round(w.temp)}°C (ощущается ${Math.round(w.feelsLike)}°C), ветер ${Math.round(w.windKmh)} км/ч · рассвет ${w.sunrise}, закат ${w.sunset}`);
      if (w.seaTemp !== null && w.seaTemp !== undefined) {
        addBox('🌊 Чёрное море', `Температура воды: ${Number(w.seaTemp).toFixed(1)}°C${w.waveHeight !== null ? `, волна ~${Number(w.waveHeight).toFixed(1)} м` : ''}`);
      }
      const quip = window.SVET_PHRASES?.weatherQuip(w);
      if (quip) addBox('💬 Настроение', quip);
    } else {
      addBox('🌤 Погода', 'Данные погоды ещё загружаются...');
    }

    if (state.alert) {
      addBox(state.alert.active ? '🔴 Воздушная тревога' : '🟢 Тревоги: спокойно',
        state.alert.active ? `В Одесской области тревога (обн. ${state.alert.changed})` : `В Одесской области отбой (${state.alert.changed})`);
    }
    document.getElementById('city-backdrop').classList.add('open');
  }

  function selectGroup(g) {
    haptic('light');
    state.group = g;
    state.selectedHour = null;
    if (!state.favorites.includes(g)) {
      state.favorites.unshift(g);
      state.favorites = state.favorites.slice(0, 6);
    }
    savePrefs();
    renderAll();
  }

  function switchTab(tab) {
    haptic('light');
    state.tab = tab;
    document.querySelectorAll('.tab-panel').forEach(p => p.classList.remove('active'));
    document.getElementById('panel-' + tab).classList.add('active');
    document.querySelectorAll('.nav-btn').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
  }

  function applyEcoMode() {
    document.body.classList.toggle('eco-mode', state.ecoMode);
    document.getElementById('btn-eco').classList.toggle('eco-active', state.ecoMode);
    if (tg) {
      try {
        const hdr = state.ecoMode ? '#000000' : (document.body.classList.contains('mode-off') ? '#060b16' : '#0b2545');
        tg.setHeaderColor(hdr); tg.setBackgroundColor(hdr);
      } catch (e) {}
    }
  }

  // ===== Адаптивный Canvas-фон с экономией батареи =====
  function initSkyCanvas() {
    const canvas = document.getElementById('sky-canvas');
    const ctx = canvas.getContext('2d');
    let w, h, lastDraw = 0;
    const particles = Array.from({ length: 36 }, () => ({
      x: Math.random(),
      y: Math.random() * 0.85,
      r: Math.random() * 1.5 + 0.6,
      phase: Math.random() * Math.PI * 2,
      speed: 0.02 + Math.random() * 0.03
    }));

    function resize() {
      w = canvas.width = window.innerWidth;
      h = canvas.height = window.innerHeight;
    }
    window.addEventListener('resize', resize);
    resize();

    function draw(ts) {
      requestAnimationFrame(draw);
      if (document.hidden || state.ecoMode) return;
      if (ts - lastDraw < 50) return; // ~20 FPS экономит заряд
      lastDraw = ts;

      ctx.clearRect(0, 0, w, h);
      const isOff = document.body.classList.contains('mode-off');
      const kind = state.weather?.kind || 'clear';

      particles.forEach(p => {
        p.phase += p.speed;
        if (kind === 'rain') {
          p.y = (p.y + 0.025) % 0.9;
          ctx.strokeStyle = 'rgba(186, 230, 253, 0.35)';
          ctx.beginPath();
          ctx.moveTo(p.x * w, p.y * h);
          ctx.lineTo(p.x * w - 2, p.y * h + 10);
          ctx.stroke();
          return;
        }
        if (kind === 'snow') {
          p.y = (p.y + 0.005) % 0.9;
          ctx.beginPath();
          ctx.arc((p.x + Math.sin(p.phase) * 0.01) * w, p.y * h, p.r * 1.4, 0, Math.PI * 2);
          ctx.fillStyle = 'rgba(241, 245, 249, 0.55)';
          ctx.fill();
          return;
        }
        const alpha = (Math.sin(p.phase) * 0.5 + 0.5) * (isOff ? 0.85 : 0.25);
        ctx.beginPath();
        ctx.arc(p.x * w, p.y * h, p.r, 0, Math.PI * 2);
        ctx.fillStyle = isOff ? `rgba(224, 242, 254, ${alpha})` : `rgba(255, 236, 179, ${alpha})`;
        ctx.fill();
      });
    }
    requestAnimationFrame(draw);
  }

  function applySafeAreas() {
    if (!tg) return;
    const sa = tg.safeAreaInset || {};
    const csa = tg.contentSafeAreaInset || {};
    const top = (sa.top || 0) + (csa.top || 0);
    const bottom = (sa.bottom || 0) + (csa.bottom || 0);
    if (top > 0) document.documentElement.style.setProperty('--safe-top', top + 'px');
    if (bottom > 0) document.documentElement.style.setProperty('--safe-bottom', bottom + 'px');
  }

  function setupHomeScreenButton() {
    if (!tg?.checkHomeScreenStatus || !tg?.addToHomeScreen) return;
    try {
      tg.checkHomeScreenStatus(status => {
        const btn = document.getElementById('btn-homescreen');
        if (status === 'missed' || status === 'unknown') {
          btn.classList.remove('hidden');
          btn.onclick = () => { haptic('medium'); tg.addToHomeScreen(); };
        }
      });
      tg.onEvent('homeScreenAdded', () => {
        document.getElementById('btn-homescreen').classList.add('hidden');
        showToast('🎉 Иконка добавлена на экран!');
      });
    } catch (e) {}
  }

  // ===== События UI =====
  document.getElementById('tab-today').onclick = () => { haptic('light'); state.dayMode = 'today'; state.selectedHour = null; renderAll(); };
  document.getElementById('tab-tomorrow').onclick = () => { haptic('light'); state.dayMode = 'tomorrow'; state.selectedHour = null; renderAll(); };
  document.getElementById('btn-refresh').onclick = () => { haptic('light'); loadSchedule(true); loadMetaFromGas(); loadCityWeatherAndSea(); };
  document.getElementById('btn-all-groups').onclick = openGroupSheet;
  document.getElementById('city-strip').onclick = openCityModal;

  document.getElementById('btn-eco').onclick = () => {
    haptic('light');
    state.ecoMode = !state.ecoMode;
    savePrefs();
    applyEcoMode();
    renderAll();
    showToast(state.ecoMode ? '🔋 Включён OLED-режим экономии' : '✨ Полная графика включена');
  };

  document.querySelectorAll('.nav-btn').forEach(btn => {
    btn.onclick = () => switchTab(btn.dataset.tab);
  });

  document.getElementById('btn-add-place').onclick = () => openPlaceModal(null);
  document.getElementById('btn-save-place').onclick = () => {
    const name = document.getElementById('place-name-input').value.trim() || 'Место';
    if (state.editingPlaceId) {
      state.places = state.places.map(p => p.id === state.editingPlaceId
        ? { id: p.id, name, emoji: state.editingPlaceEmoji, group: state.editingPlaceGroup }
        : p);
    } else {
      state.places.push({
        id: 'p_' + Math.random().toString(36).slice(2, 8),
        name,
        emoji: state.editingPlaceEmoji,
        group: state.editingPlaceGroup
      });
    }
    savePrefs();
    document.getElementById('place-backdrop').classList.remove('open');
    renderPlacesPanel();
    showToast('📍 Место сохранено');
  };

  document.getElementById('task-form').onsubmit = (e) => {
    e.preventDefault();
    const inp = document.getElementById('task-input');
    const val = inp.value;
    if (!val.trim()) return;
    inp.value = '';
    addTask(val);
  };
  document.getElementById('btn-clear-done-tasks').onclick = clearDoneTasks;

  ['btn-vote-on', 'btn-vote-off'].forEach(id => {
    document.getElementById(id).onclick = async () => {
      haptic('medium');
      const status = id === 'btn-vote-on' ? 'on' : 'off';
      try {
        const res = await callMiniAppApi({ action: 'vote', group: state.group, status });
        if (res && res.ok && res.crowd) {
          state.crowd = res.crowd;
          renderCrowdCard();
          showToast(status === 'on' ? '💡 Отмечено: свет ЕСТЬ!' : '🕯 Отмечено: света НЕТ');
        }
      } catch (e) {
        showToast('⚠️ Нет связи для отправки отметки');
      }
    };
  });

  ['sheet-backdrop', 'place-backdrop', 'city-backdrop'].forEach(id => {
    document.getElementById(id).onclick = (e) => {
      if (e.target.id === id) document.getElementById(id).classList.remove('open');
    };
  });

  document.getElementById('quote-card').onclick = () => {
    haptic('light');
    state.quoteIdx++;
    updateQuote(getGroupLiveStatus(state.group));
  };
  document.getElementById('mood-tap').onclick = () => {
    haptic('medium');
    state.quoteIdx++;
    updateQuote(getGroupLiveStatus(state.group));
    showToast('🌊 Одесса держится и троллит темноту!');
  };

  document.getElementById('btn-share').onclick = async () => {
    haptic('light');
    const res = getDaySlots(state.group, state.dayMode);
    if (!res.slots) return;
    const grpLabel = state.group.replace(/^GPV/, '');
    const offIvs = mergeIntervals(res.slots).filter(i => i.status === 'off');
    const txt = [
      `🌊 Одесса • Группа ${grpLabel} (${state.dayMode === 'tomorrow' ? 'Завтра' : 'Сегодня'}, ${res.parts.dispDate})`,
      offIvs.length ? '🔌 Отключения:\n' + offIvs.map(i => `• ${slotToTime(i.start)} – ${slotToTime(i.end)}`).join('\n') : '☀️ Без отключений!'
    ].join('\n');
    try { await navigator.clipboard.writeText(txt); showToast('📋 График скопирован!'); }
    catch (e) { if (navigator.share) navigator.share({ text: txt }).catch(() => {}); }
  };

  // Свайп Сегодня / Завтра (не срабатывает на горизонтальных скроллах, модалках и других вкладках)
  let touchStartX = 0;
  let touchStartY = 0;
  let touchAllowed = false;
  document.addEventListener('touchstart', e => {
    const target = e.target;
    const modalOpen = document.querySelector('.sheet-backdrop.open') !== null;
    const blockedTarget = target && target.closest && target.closest('.fav-bar, .hour-grid, .places-scroll, input, button');
    touchAllowed = state.tab === 'light' && !modalOpen && !blockedTarget;
    touchStartX = e.changedTouches[0].screenX;
    touchStartY = e.changedTouches[0].screenY;
  }, { passive: true });
  document.addEventListener('touchend', e => {
    if (!touchAllowed) return;
    const dx = e.changedTouches[0].screenX - touchStartX;
    const dy = e.changedTouches[0].screenY - touchStartY;
    if (Math.abs(dx) > 75 && Math.abs(dx) > Math.abs(dy) * 1.4) {
      state.dayMode = dx < 0 ? 'tomorrow' : 'today';
      state.selectedHour = null;
      haptic('light');
      renderAll();
    }
  }, { passive: true });

  // Старт!
  (function bootstrap() {
    initSkyCanvas();
    if (navigator.serviceWorker) {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }
    if (tg) {
      tg.ready();
      tg.expand();
      applySafeAreas();
      tg.onEvent('safeAreaChanged', applySafeAreas);
      tg.onEvent('contentSafeAreaChanged', applySafeAreas);
      tg.onEvent('fullscreenChanged', applySafeAreas);
      if (['android', 'ios'].includes(tg.platform) && tg.isVersionAtLeast?.('8.0') && tg.requestFullscreen) {
        try { tg.requestFullscreen(); } catch (e) {}
      }
      setupHomeScreenButton();
    }

    loadSavedPrefs(() => {
      parseLaunchParams();
      applyEcoMode();
      hydrateScheduleFromCache();
      loadSchedule(false);
      loadCityWeatherAndSea();
      loadMetaFromGas();
      syncTasksFromBot();
      setInterval(updateLiveTimer, 1000);
      setInterval(() => loadSchedule(false), 180000);
      setInterval(loadMetaFromGas, 90000);
    });
  })();
})();
