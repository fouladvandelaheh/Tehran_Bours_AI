// حافظه موقت ۳۰ دقیقه‌ای به تفکیک نماد (دیتای روزانه تاریخچه دیر تغییر می‌کند و سهمیه API حفظ می‌شود)
const historyCache = new Map();
const insCodeCache = new Map();
const CACHE_TTL_MS = 30 * 60 * 1000;
const INSCODE_TTL_MS = 24 * 60 * 60 * 1000;

const COMMON_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  Accept: 'application/json, text/plain, */*',
};

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function normalizePersian(str) {
  return String(str || '')
    .replace(/ي/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/\u200c/g, '')
    .replace(/\s+/g, '')
    .trim();
}

function toNumber(val) {
  if (val === null || val === undefined || val === '') return null;
  const cleaned = String(val).replace(/,/g, '').trim();
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : null;
}

function formatDateLabel(raw) {
  if (!raw && raw !== 0) return '';
  const s = String(raw).trim();

  // فرمت YYYYMMDD (مثلاً 20260115 میلادی یا 14041025 شمسی)
  if (/^\d{8}$/.test(s)) {
    const year = Number(s.slice(0, 4));
    if (year >= 1900 && year <= 2100) {
      const iso = `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}T12:00:00Z`;
      const d = new Date(iso);
      if (!Number.isNaN(d.getTime())) {
        try {
          return new Intl.DateTimeFormat('fa-IR-u-nu-latn', {
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
          }).format(d);
        } catch {
          return `${s.slice(0, 4)}/${s.slice(4, 6)}/${s.slice(6, 8)}`;
        }
      }
    }
    return `${s.slice(0, 4)}/${s.slice(4, 6)}/${s.slice(6, 8)}`;
  }

  // فرمت timestamp یونیکس (ثانیه یا میلی‌ثانیه)
  if (/^\d{10,13}$/.test(s)) {
    const ms = s.length === 10 ? Number(s) * 1000 : Number(s);
    const d = new Date(ms);
    if (!Number.isNaN(d.getTime())) {
      try {
        return new Intl.DateTimeFormat('fa-IR-u-nu-latn', {
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
        }).format(d);
      } catch {
        return d.toISOString().slice(0, 10);
      }
    }
  }

  // تاریخ میلادی YYYY-MM-DD یا YYYY/MM/DD -> تبدیل به تاریخ شمسی برای خوانایی بهتر
  const gregMatch = s.match(/^(19|20)\d{2}[-/](\d{1,2})[-/](\d{1,2})/);
  if (gregMatch) {
    const d = new Date(s.slice(0, 10).replace(/\//g, '-') + 'T12:00:00Z');
    if (!Number.isNaN(d.getTime())) {
      try {
        return new Intl.DateTimeFormat('fa-IR-u-nu-latn', {
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
        }).format(d);
      } catch {
        return s.slice(0, 10).replace(/-/g, '/');
      }
    }
  }

  return s.replace(/-/g, '/').slice(0, 10);
}

function extractSortKey(raw, fallbackIdx) {
  if (raw === null || raw === undefined) return fallbackIdx;
  const s = String(raw).trim();
  const digits = s.replace(/\D/g, '');
  if (digits.length >= 8) return Number(digits.slice(0, 8));
  if (/^\d+$/.test(s)) return Number(s);
  return fallbackIdx;
}

function extractArrayPayload(json) {
  if (Array.isArray(json)) return json;
  if (!json || typeof json !== 'object') return [];
  const candidates = [
    json.data,
    json.candlestick,
    json.history,
    json.result,
    json.items,
    json.closingPriceDaily,
  ];
  for (const c of candidates) {
    if (Array.isArray(c)) return c;
  }
  return [];
}

function normalizeRow(item, idx) {
  if (!item || typeof item !== 'object') return null;

  const rawDate =
    item.date_shamsi ??
    item.jdate ??
    item.date ??
    item.d ??
    item.time ??
    item.t ??
    item.sEven ??
    item.dEven ??
    item.DEven;

  const close = toNumber(
    item.close ??
      item.c ??
      item.pc ??
      item.pClosing ??
      item.PClosing ??
      item.pl ??
      item.pDrCotVal ??
      item.PDrCotVal ??
      item.close_price ??
      item.last_price
  );

  if (close === null || close <= 0) return null;

  const open = toNumber(item.open ?? item.o ?? item.pf ?? item.priceFirst ?? item.PriceFirst) ?? close;
  const high = toNumber(item.high ?? item.h ?? item.pmax ?? item.pMax ?? item.PriceMax) ?? close;
  const low = toNumber(item.low ?? item.l ?? item.pmin ?? item.pMin ?? item.PriceMin) ?? close;
  const volume =
    toNumber(item.volume ?? item.v ?? item.tvol ?? item.qTotTran5J ?? item.qTitMe ?? item.QTotTran5J) ?? 0;
  const value =
    toNumber(item.value ?? item.tval ?? item.qTotCap ?? item.iValTran ?? item.QTotCap) ?? 0;

  return {
    sortKey: extractSortKey(rawDate, idx),
    date: formatDateLabel(rawDate),
    open,
    high,
    low,
    close,
    volume,
    value,
  };
}

function sortAndDeduplicate(rows) {
  rows.sort((a, b) => a.sortKey - b.sortKey);
  const dedup = [];
  const seen = new Set();
  for (const row of rows) {
    const key = row.date || String(row.sortKey);
    if (seen.has(key)) continue;
    seen.add(key);
    dedup.push({
      date: row.date,
      open: row.open,
      high: row.high,
      low: row.low,
      close: row.close,
      volume: row.volume,
      value: row.value,
    });
  }
  return dedup;
}

async function fetchBrsEndpoint(url) {
  const res = await fetch(url, {
    headers: COMMON_HEADERS,
    signal: AbortSignal.timeout(6500),
  });

  const text = await res.text();
  let parsed = null;
  if (text && !text.trim().startsWith('<')) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = null;
    }
  }

  const upstreamError =
    parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? parsed.message_error || parsed.message || parsed.error || null
      : null;

  if (!res.ok) {
    return {
      rows: [],
      status: res.status,
      error: upstreamError || `HTTP ${res.status}`,
      stopBrs: res.status === 402 || res.status === 429 || res.status === 401 || res.status === 403,
    };
  }

  if (parsed && typeof parsed === 'object' && parsed.successful === false) {
    const code = Number(parsed.code_http) || res.status;
    return {
      rows: [],
      status: code,
      error: upstreamError || 'BrsApi unsuccessful',
      stopBrs: code === 402 || code === 429 || code === 401 || code === 403,
    };
  }

  const rawRows = extractArrayPayload(parsed);
  const rows = rawRows.map((item, idx) => normalizeRow(item, idx)).filter(Boolean);
  return { rows, status: res.status, error: null, stopBrs: false };
}

async function resolveTsetmcInsCode(symbol, brsKey) {
  const cacheKey = normalizePersian(symbol);
  const cached = insCodeCache.get(cacheKey);
  if (cached && Date.now() - cached.ts < INSCODE_TTL_MS) {
    return cached.insCode;
  }

  // ۱. جست‌وجوی مستقیم در cdn.tsetmc.com
  try {
    const url = `https://cdn.tsetmc.com/api/Instrument/GetInstrumentSearch/${encodeURIComponent(symbol)}`;
    const res = await fetch(url, {
      headers: COMMON_HEADERS,
      signal: AbortSignal.timeout(4000),
    });
    if (res.ok) {
      const json = await res.json();
      const items = Array.isArray(json?.instrumentSearch) ? json.instrumentSearch : [];
      const exact =
        items.find((x) => normalizePersian(x.lVal18AFC) === cacheKey && x.lastDate > 0) ||
        items.find((x) => normalizePersian(x.lVal18AFC) === cacheKey);
      if (exact?.insCode) {
        const insCode = String(exact.insCode).trim();
        insCodeCache.set(cacheKey, { ts: Date.now(), insCode });
        return insCode;
      }
    }
  } catch (err) {
    console.error('TSETMC Search Fallback Error:', err.message);
  }

  // ۲. استخراج احتمالی کد نماد از AllSymbols (اگر برگردد)
  if (brsKey) {
    try {
      const res = await fetch(
        `https://Api.BrsApi.ir/Tsetmc/AllSymbols.php?key=${brsKey}&type=1`,
        {
          headers: COMMON_HEADERS,
          signal: AbortSignal.timeout(4500),
        }
      );
      if (res.ok) {
        const list = await res.json();
        if (Array.isArray(list)) {
          const item = list.find((s) => normalizePersian(s.l18 || s.symbol) === cacheKey);
          const candidateId = item?.id ?? item?.ins_code ?? item?.insCode ?? item?.tse_id;
          if (candidateId && /^\d{10,}$/.test(String(candidateId).trim())) {
            const insCode = String(candidateId).trim();
            insCodeCache.set(cacheKey, { ts: Date.now(), insCode });
            return insCode;
          }
        }
      }
    } catch {
      // ignore
    }
  }

  return null;
}

async function fetchTsetmcHistory(symbol, brsKey) {
  const insCode = await resolveTsetmcInsCode(symbol, brsKey);
  if (!insCode) return [];

  // ۱. اندپوینت JSON روزانه cdn.tsetmc.com
  try {
    const url = `https://cdn.tsetmc.com/api/ClosingPrice/GetClosingPriceDailyList/${encodeURIComponent(insCode)}/0`;
    const res = await fetch(url, {
      headers: COMMON_HEADERS,
      signal: AbortSignal.timeout(4500),
    });
    if (res.ok) {
      const json = await res.json();
      const rawRows = extractArrayPayload(json);
      const rows = rawRows.map((item, idx) => normalizeRow(item, idx)).filter(Boolean);
      if (rows.length >= 2) return rows;
    }
  } catch (err) {
    console.error('TSETMC CDN Daily Fallback Error:', err.message);
  }

  // ۲. اندپوینت متنی InstTradeHistory (تعدیل‌شده)
  try {
    const url = `https://members.tsetmc.com/tsev2/data/InstTradeHistory.aspx?i=${encodeURIComponent(insCode)}&Top=365&A=1`;
    const res = await fetch(url, {
      headers: COMMON_HEADERS,
      signal: AbortSignal.timeout(4500),
    });
    if (res.ok) {
      const text = await res.text();
      if (text && text.includes('@')) {
        const rows = [];
        const lines = text.split(';');
        for (let idx = 0; idx < lines.length; idx++) {
          const parts = lines[idx].trim().split('@');
          if (parts.length < 9) continue;
          const rawDate = parts[0];
          const high = toNumber(parts[1]);
          const low = toNumber(parts[2]);
          const close = toNumber(parts[3]);
          const open = toNumber(parts[5]) ?? close;
          const value = toNumber(parts[7]) ?? 0;
          const volume = toNumber(parts[8]) ?? 0;
          if (!close || close <= 0) continue;
          rows.push({
            sortKey: extractSortKey(rawDate, idx),
            date: formatDateLabel(rawDate),
            open,
            high: high ?? close,
            low: low ?? close,
            close,
            volume,
            value,
          });
        }
        if (rows.length >= 2) return rows;
      }
    }
  } catch (err) {
    console.error('TSETMC Legacy Fallback Error:', err.message);
  }

  return [];
}

async function getSymbolHistory(brsKey, symbol) {
  const cacheKey = normalizePersian(symbol);
  const cached = historyCache.get(cacheKey);
  if (cached && Date.now() - cached.ts < CACHE_TTL_MS) {
    return {
      rows: cached.rows,
      source: cached.source,
      upstreamStatus: 200,
      upstreamError: null,
    };
  }

  const encoded = encodeURIComponent(symbol);
  const endpoints = [
    // ۱. نمودار شمعی تعدیل‌شده روزانه
    `https://Api.BrsApi.ir/Tsetmc/Candlestick.php?key=${brsKey}&l18=${encoded}&type=1`,
    // ۲. تاریخچه قیمت و حجم روزانه (تعدیل‌شده / خام)
    `https://Api.BrsApi.ir/Tsetmc/History.php?key=${brsKey}&type=1&l18=${encoded}`,
    `https://Api.BrsApi.ir/Tsetmc/History.php?key=${brsKey}&type=0&l18=${encoded}`,
  ];

  let normalized = [];
  let source = null;
  let lastStatus = null;
  let lastError = null;

  for (let i = 0; i < endpoints.length; i++) {
    if (i > 0) await sleep(350); // رعایت فاصله ۳۰۰ میلی‌ثانیه‌ای مجاز BrsApi
    try {
      const result = await fetchBrsEndpoint(endpoints[i]);
      lastStatus = result.status;
      lastError = result.error;
      if (result.rows.length >= 2) {
        normalized = result.rows;
        source = 'brsapi';
        break;
      }
      if (result.stopBrs) {
        break; // توقف فوری در خطای 402/429 برای جلوگیری از هدررفت سهمیه
      }
    } catch (err) {
      lastError = err.message;
      console.error('History endpoint error:', err.message);
    }
  }

  // منبع جایگزین: TSETMC رسمی در صورت محدودیت یا خطای BrsApi
  if (normalized.length < 2) {
    const tsetmcRows = await fetchTsetmcHistory(symbol, brsKey);
    if (tsetmcRows.length >= 2) {
      normalized = tsetmcRows;
      source = 'tsetmc';
      lastError = null;
    }
  }

  if (normalized.length >= 2) {
    normalized = sortAndDeduplicate(normalized);
    historyCache.set(cacheKey, { ts: Date.now(), rows: normalized, source });
  }

  return {
    rows: normalized,
    source,
    upstreamStatus: lastStatus,
    upstreamError: lastError,
  };
}

module.exports = async function handler(req, res) {
  try {
    const brsKey = (process.env.BRSAPI_KEY || '').trim();
    const rawSymbol = req.query?.symbol ? String(req.query.symbol).trim() : '';
    const days = Math.min(Math.max(Number(req.query?.days) || 60, 10), 365);

    if (!brsKey) {
      res.setHeader('Cache-Control', 'no-store');
      return res.status(500).json({
        hasData: false,
        error: 'متغیر BRSAPI_KEY در تنظیمات سرور وجود ندارد.',
      });
    }

    if (!rawSymbol) {
      res.setHeader('Cache-Control', 'no-store');
      return res.status(400).json({
        hasData: false,
        error: 'نام نماد ارسال نشده است.',
      });
    }

    const symbol = rawSymbol.replace(/ي/g, 'ی').replace(/ك/g, 'ک').trim();
    const result = await getSymbolHistory(brsKey, symbol);
    const allRows = result.rows;
    const sliced = allRows.slice(-days);
    const hasData = sliced.length >= 2;

    // فقط پاسخ‌های معتبر کش شوند؛ پاسخ‌های خالی یا خطادار هرگز در CDN کش نمی‌شوند
    if (hasData) {
      res.setHeader('Cache-Control', 's-maxage=900, stale-while-revalidate=3600');
    } else {
      res.setHeader('Cache-Control', 'no-store');
    }

    let changePercent = null;
    if (hasData && sliced[0].close > 0) {
      changePercent = Number(
        (((sliced[sliced.length - 1].close - sliced[0].close) / sliced[0].close) * 100).toFixed(2)
      );
    }

    return res.status(200).json({
      symbol,
      hasData,
      source: result.source,
      upstreamStatus: hasData ? 200 : result.upstreamStatus,
      reason: hasData ? null : result.upstreamError || 'اطلاعات تاریخچه قیمت موقتاً در دسترس نیست.',
      days,
      totalAvailable: allRows.length,
      changePercent,
      history: sliced,
    });
  } catch (err) {
    res.setHeader('Cache-Control', 'no-store');
    console.error('History API Error:', err);
    return res.status(500).json({
      hasData: false,
      error: err.message || 'خطا در دریافت تاریخچه قیمت نماد',
    });
  }
};
