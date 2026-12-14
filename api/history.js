// حافظه موقت ۱۰ دقیقه‌ای به تفکیک نماد برای سرعت بالا و کاهش مصرف سهمیه API
const historyCache = new Map();
const CACHE_TTL_MS = 10 * 60 * 1000;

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

  // فرمت YYYYMMDD (مثلاً 20260115 یا 14041025)
  if (/^\d{8}$/.test(s)) {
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
  const candidates = [json.data, json.candlestick, json.history, json.result, json.items];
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
  const volume = toNumber(item.volume ?? item.v ?? item.tvol ?? item.qTitMe ?? item.QTotTran5J) ?? 0;
  const value = toNumber(item.value ?? item.tval ?? item.iValTran ?? item.QTotCap) ?? 0;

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

async function fetchBrsEndpoint(url) {
  const res = await fetch(url, {
    headers: {
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      Accept: 'application/json, text/plain, */*',
    },
    signal: AbortSignal.timeout(7000),
  });

  if (!res.ok) return [];
  const text = await res.text();
  if (!text || text.trim().startsWith('<')) return [];

  const parsed = JSON.parse(text);
  const rows = extractArrayPayload(parsed);
  return rows
    .map((item, idx) => normalizeRow(item, idx))
    .filter(Boolean);
}

async function getSymbolHistory(brsKey, symbol) {
  const cacheKey = normalizePersian(symbol);
  const cached = historyCache.get(cacheKey);
  if (cached && Date.now() - cached.ts < CACHE_TTL_MS) {
    return cached.rows;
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
  for (const url of endpoints) {
    try {
      const rows = await fetchBrsEndpoint(url);
      if (rows.length >= 2) {
        normalized = rows;
        break;
      }
    } catch (err) {
      console.error('History endpoint error:', err.message);
    }
  }

  if (normalized.length > 0) {
    // مرتب‌سازی صعودی بر اساس تاریخ و حذف تاریخ‌های تکراری
    normalized.sort((a, b) => a.sortKey - b.sortKey);
    const dedup = [];
    const seen = new Set();
    for (const row of normalized) {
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
    normalized = dedup;
    historyCache.set(cacheKey, { ts: Date.now(), rows: normalized });
  }

  return normalized;
}

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 's-maxage=300, stale-while-revalidate=600');

  try {
    const brsKey = (process.env.BRSAPI_KEY || '').trim();
    const rawSymbol = req.query?.symbol ? String(req.query.symbol).trim() : '';
    const days = Math.min(Math.max(Number(req.query?.days) || 60, 10), 365);

    if (!brsKey) {
      return res.status(500).json({
        hasData: false,
        error: 'متغیر BRSAPI_KEY در تنظیمات سرور وجود ندارد.',
      });
    }

    if (!rawSymbol) {
      return res.status(400).json({
        hasData: false,
        error: 'نام نماد ارسال نشده است.',
      });
    }

    const symbol = rawSymbol.replace(/ي/g, 'ی').replace(/ك/g, 'ک').trim();
    const allRows = await getSymbolHistory(brsKey, symbol);
    const sliced = allRows.slice(-days);

    let changePercent = null;
    if (sliced.length >= 2 && sliced[0].close > 0) {
      changePercent = Number(
        (((sliced[sliced.length - 1].close - sliced[0].close) / sliced[0].close) * 100).toFixed(2)
      );
    }

    return res.status(200).json({
      symbol,
      hasData: sliced.length >= 2,
      days,
      totalAvailable: allRows.length,
      changePercent,
      history: sliced,
    });
  } catch (err) {
    console.error('History API Error:', err);
    return res.status(500).json({
      hasData: false,
      error: err.message || 'خطا در دریافت تاریخچه قیمت نماد',
    });
  }
};
