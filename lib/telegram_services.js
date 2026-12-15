const {
  normalizePersian,
  toArabicVariant,
  toNullableNum,
} = require('./telegram_analytics');

// حافظه موقت ۵ دقیقه‌ای لیست نمادها
let cachedSymbols = null;
let lastFetchTime = 0;

// حافظه موقت ۳۰ دقیقه‌ای تاریخچه قیمت به تفکیک نماد
const historyCache = new Map();
const insCodeCache = new Map();
const HISTORY_TTL_MS = 30 * 60 * 1000;
const INSCODE_TTL_MS = 24 * 60 * 60 * 1000;

// حافظه جایگزین دیده‌بان (در صورتی که جدول telegram_watchlist هنوز در Supabase ساخته نشده باشد)
const memoryWatchlists = new Map();
const MAX_WATCHLIST_ITEMS = 15;

function getSupabaseConfig() {
  const rawUrl = String(process.env.SUPABASE_URL || '').trim();
  const key = String(
    process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY || ''
  ).trim();
  if (!rawUrl || !key) return null;
  try {
    const baseUrl = new URL(rawUrl).origin;
    const headers = { apikey: key };
    if (!key.startsWith('sb_')) {
      headers.Authorization = `Bearer ${key}`;
    }
    return { baseUrl, headers };
  } catch {
    return null;
  }
}

async function fetchAllSymbols(brsKey, forceRefresh = false) {
  const now = Date.now();
  const ttl = forceRefresh ? 15 * 1000 : 5 * 60 * 1000;
  if (cachedSymbols && now - lastFetchTime < ttl) {
    return cachedSymbols;
  }

  const brsRes = await fetch(
    `https://Api.BrsApi.ir/Tsetmc/AllSymbols.php?key=${brsKey}&type=1`,
    {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        Accept: 'application/json, text/plain, */*',
      },
      signal: AbortSignal.timeout(6500),
    }
  );

  const rawText = await brsRes.text();
  if (brsRes.ok) {
    const parsed = JSON.parse(rawText);
    if (Array.isArray(parsed)) {
      cachedSymbols = parsed;
      lastFetchTime = now;
    }
  }

  return cachedSymbols;
}

function getCachedSymbolsSnapshot() {
  return cachedSymbols;
}

// نرمال‌سازی ردیف‌های تاریخچه قیمت (هم‌راستا با api/history.js)
function formatHistoryDate(raw) {
  if (!raw && raw !== 0) return '';
  const s = String(raw).trim();
  if (/^\d{8}$/.test(s)) return `${s.slice(0, 4)}/${s.slice(4, 6)}/${s.slice(6, 8)}`;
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

function extractHistoryArray(json) {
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

function normalizeHistoryRow(item, idx) {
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

  const close = toNullableNum(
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

  const open =
    toNullableNum(item.open ?? item.o ?? item.pf ?? item.priceFirst ?? item.PriceFirst) ?? close;
  const high =
    toNullableNum(item.high ?? item.h ?? item.pmax ?? item.pMax ?? item.PriceMax) ?? close;
  const low =
    toNullableNum(item.low ?? item.l ?? item.pmin ?? item.pMin ?? item.PriceMin) ?? close;
  const volume =
    toNullableNum(item.volume ?? item.v ?? item.tvol ?? item.qTitMe ?? item.QTotTran5J) ?? 0;

  return {
    sortKey: extractSortKey(rawDate, idx),
    date: formatHistoryDate(rawDate),
    open,
    high,
    low,
    close,
    volume,
  };
}

async function resolveTsetmcInsCodeForBot(symbol) {
  const cacheKey = normalizePersian(symbol);
  const cached = insCodeCache.get(cacheKey);
  if (cached && Date.now() - cached.ts < INSCODE_TTL_MS) return cached.insCode;

  try {
    const url = `https://cdn.tsetmc.com/api/Instrument/GetInstrumentSearch/${encodeURIComponent(symbol)}`;
    const res = await fetch(url, {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        Accept: 'application/json, text/plain, */*',
      },
      signal: AbortSignal.timeout(3500),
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
  } catch {
    // ignore fallback search errors
  }
  return null;
}

async function fetchSymbolHistory(brsKey, symbol) {
  const cleanSym = String(symbol || '').replace(/ي/g, 'ی').replace(/ك/g, 'ک').trim();
  const cacheKey = normalizePersian(cleanSym);
  if (!cacheKey || !brsKey) return [];

  const cached = historyCache.get(cacheKey);
  if (cached && Date.now() - cached.ts < HISTORY_TTL_MS) {
    return cached.rows;
  }

  const encoded = encodeURIComponent(cleanSym);
  const endpoints = [
    `https://Api.BrsApi.ir/Tsetmc/Candlestick.php?key=${brsKey}&l18=${encoded}&type=1`,
    `https://Api.BrsApi.ir/Tsetmc/History.php?key=${brsKey}&type=1&l18=${encoded}`,
    `https://Api.BrsApi.ir/Tsetmc/History.php?key=${brsKey}&type=0&l18=${encoded}`,
  ];

  let normalized = [];
  for (let i = 0; i < endpoints.length; i++) {
    if (i > 0) await new Promise((r) => setTimeout(r, 350));
    try {
      const res = await fetch(endpoints[i], {
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
          Accept: 'application/json, text/plain, */*',
        },
        signal: AbortSignal.timeout(6500),
      });
      if (res.status === 402 || res.status === 429 || res.status === 401 || res.status === 403) {
        break;
      }
      if (!res.ok) continue;
      const text = await res.text();
      if (!text || text.trim().startsWith('<')) continue;
      const parsed = JSON.parse(text);
      if (parsed && typeof parsed === 'object' && parsed.successful === false) {
        if ([402, 429, 401, 403].includes(Number(parsed.code_http))) break;
        continue;
      }
      const rows = extractHistoryArray(parsed)
        .map((item, idx) => normalizeHistoryRow(item, idx))
        .filter(Boolean);
      if (rows.length >= 2) {
        normalized = rows;
        break;
      }
    } catch (err) {
      console.error('History Fetch Error:', err?.message || err);
    }
  }

  if (normalized.length < 2) {
    const insCode = await resolveTsetmcInsCodeForBot(cleanSym);
    if (insCode) {
      try {
        const res = await fetch(
          `https://cdn.tsetmc.com/api/ClosingPrice/GetClosingPriceDailyList/${encodeURIComponent(insCode)}/0`,
          {
            headers: {
              'User-Agent':
                'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
              Accept: 'application/json, text/plain, */*',
            },
            signal: AbortSignal.timeout(4000),
          }
        );
        if (res.ok) {
          const parsed = await res.json();
          const rows = extractHistoryArray(parsed)
            .map((item, idx) => normalizeHistoryRow(item, idx))
            .filter(Boolean);
          if (rows.length >= 2) normalized = rows;
        }
      } catch {
        // ignore
      }
    }
  }

  if (normalized.length > 0) {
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
      });
    }
    normalized = dedup;
    historyCache.set(cacheKey, { ts: Date.now(), rows: normalized });
  }

  return normalized;
}

async function fetchCodalAnnouncements(brsKey, symbol) {
  if (brsKey) {
    try {
      const url = `https://api.brsapi.ir/Codal/v2/Announcement.php?key=${brsKey}&l18=${encodeURIComponent(symbol)}`;
      const res = await fetch(url, {
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
          Accept: 'application/json, text/plain, */*',
        },
        signal: AbortSignal.timeout(5500),
      });
      if (res.ok) {
        const json = await res.json();
        if (json?.successful && Array.isArray(json.data) && json.data.length > 0) {
          return json.data.slice(0, 5).map((item) => ({
            title: String(item.title || '').trim(),
            date: String(item.date_publish || item.date_send || '').trim(),
            time: String(item.time_publish || item.time_send || '').trim(),
            link: item.link || item.link_pdf || null,
          }));
        }
      }
    } catch (err) {
      console.error('BrsApi Codal Error:', err?.message || err);
    }
  }

  try {
    const url = `https://search.codal.ir/api/search/v2/q?Symbol=${encodeURIComponent(symbol)}&PageNumber=1`;
    const res = await fetch(url, {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        Accept: 'application/json, text/plain, */*',
        Referer: 'https://www.codal.ir/',
      },
      signal: AbortSignal.timeout(5500),
    });
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data?.Letters) && data.Letters.length > 0) {
        return data.Letters.slice(0, 5).map((item) => ({
          title: String(item.Title || '').trim(),
          date: String(item.PublishDateTime || '').trim(),
          time: '',
          link: item.Url ? `https://www.codal.ir${item.Url}` : null,
        }));
      }
    }
  } catch (err) {
    console.error('Direct Codal Error:', err?.message || err);
  }

  return [];
}

const PERSIAN_TO_LATIN_DIGITS = {
  '۰': '0', '۱': '1', '۲': '2', '۳': '3', '۴': '4',
  '۵': '5', '۶': '6', '۷': '7', '۸': '8', '۹': '9',
  '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4',
  '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9',
};
const JALALI_MONTH_NUM = {
  'فروردین': 1, 'اردیبهشت': 2, 'خرداد': 3, 'تیر': 4, 'مرداد': 5, 'شهریور': 6,
  'مهر': 7, 'آبان': 8, 'آذر': 9, 'دی': 10, 'بهمن': 11, 'اسفند': 12,
};
const JALALI_SEASON_MONTH = { 'بهار': 3, 'تابستان': 6, 'پاییز': 9, 'پائیز': 9, 'زمستان': 12 };

function getFinancialSortKey(row) {
  const period = String(row?.period || '')
    .replace(/ي/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/[۰-۹٠-٩]/g, (d) => PERSIAN_TO_LATIN_DIGITS[d] || d);
  const ym = period.match(/(13\d{2}|14\d{2})/);
  if (ym) {
    const year = Number(ym[1]);
    let month = 0;
    for (const [mName, mNum] of Object.entries(JALALI_MONTH_NUM)) {
      if (period.includes(mName)) { month = mNum; break; }
    }
    if (!month) {
      for (const [sName, sNum] of Object.entries(JALALI_SEASON_MONTH)) {
        if (period.includes(sName)) { month = sNum; break; }
      }
    }
    if (!month) {
      const qm = period.match(/فصل\s*([1-4])/);
      if (qm) month = Number(qm[1]) * 3;
    }
    if (month > 0) {
      const lm = period.match(/(\d{1,2})\s*ماهه/);
      return year * 10000 + month * 100 + (lm ? Number(lm[1]) : 3);
    }
  }
  return Number(row?.sort_order) || 0;
}

async function fetchSupabaseFinancials(symbol) {
  const cfg = getSupabaseConfig();
  if (!cfg) return { configured: false, monthly: [], quarterly: [] };

  async function queryBySym(sym) {
    const url = `${cfg.baseUrl}/rest/v1/financial_reports?symbol=eq.${encodeURIComponent(sym)}&order=sort_order.asc`;
    const res = await fetch(url, { headers: cfg.headers, signal: AbortSignal.timeout(6000) });
    if (!res.ok) return [];
    const rows = await res.json();
    return Array.isArray(rows) ? rows : [];
  }

  try {
    const normSym = normalizePersian(symbol);
    let rows = await queryBySym(normSym);
    if (rows.length === 0) {
      const arabicSym = toArabicVariant(normSym);
      if (arabicSym !== normSym) rows = await queryBySym(arabicSym);
    }

    const normalized = rows.map((r) => ({
      period: String(r.period || '').trim(),
      report_type: r.report_type,
      revenue: toNullableNum(r.revenue),
      production: toNullableNum(r.production),
      net_profit: toNullableNum(r.net_profit),
      sort_order: Number(r.sort_order) || 0,
    }));

    return {
      configured: true,
      monthly: normalized
        .filter((r) => r.report_type === 'monthly')
        .sort((a, b) => getFinancialSortKey(a) - getFinancialSortKey(b)),
      quarterly: normalized
        .filter((r) => r.report_type === 'quarterly')
        .sort((a, b) => getFinancialSortKey(a) - getFinancialSortKey(b)),
    };
  } catch (err) {
    console.error('Supabase Financials Error:', err?.message || err);
    return { configured: true, error: true, monthly: [], quarterly: [] };
  }
}

// مدیریت دیده‌بان شخصی کاربران (Supabase با Fallback حافظه موقت)
function getMemoryList(chatId) {
  const key = String(chatId);
  if (!memoryWatchlists.has(key)) memoryWatchlists.set(key, []);
  return memoryWatchlists.get(key);
}

async function getWatchlist(chatId) {
  const cfg = getSupabaseConfig();
  if (cfg) {
    try {
      const url = `${cfg.baseUrl}/rest/v1/telegram_watchlist?chat_id=eq.${encodeURIComponent(String(chatId))}&select=symbol&order=created_at.asc`;
      const res = await fetch(url, { headers: cfg.headers, signal: AbortSignal.timeout(5000) });
      if (res.ok) {
        const rows = await res.json();
        if (Array.isArray(rows)) {
          return {
            symbols: rows.map((r) => String(r.symbol || '').trim()).filter(Boolean),
            isMemoryFallback: false,
          };
        }
      }
    } catch (err) {
      console.error('Watchlist Get Error:', err?.message || err);
    }
  }

  return {
    symbols: [...getMemoryList(chatId)],
    isMemoryFallback: true,
  };
}

async function addToWatchlist(chatId, symbol) {
  const cleanSym = String(symbol || '').trim();
  const normSym = normalizePersian(cleanSym);
  if (!normSym) return { ok: false, reason: 'invalid' };

  const current = await getWatchlist(chatId);
  const exists = current.symbols.some((s) => normalizePersian(s) === normSym);
  if (exists) {
    return { ok: true, alreadyExists: true, symbols: current.symbols, isMemoryFallback: current.isMemoryFallback };
  }
  if (current.symbols.length >= MAX_WATCHLIST_ITEMS) {
    return { ok: false, reason: 'limit', max: MAX_WATCHLIST_ITEMS, symbols: current.symbols };
  }

  const cfg = getSupabaseConfig();
  if (cfg && !current.isMemoryFallback) {
    try {
      const url = `${cfg.baseUrl}/rest/v1/telegram_watchlist`;
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          ...cfg.headers,
          'Content-Type': 'application/json',
          Prefer: 'resolution=ignore-duplicates,return=minimal',
        },
        body: JSON.stringify({ chat_id: Number(chatId), symbol: cleanSym }),
        signal: AbortSignal.timeout(5000),
      });
      if (res.ok) {
        return {
          ok: true,
          added: true,
          symbols: [...current.symbols, cleanSym],
          isMemoryFallback: false,
        };
      }
    } catch (err) {
      console.error('Watchlist Add Error:', err?.message || err);
    }
  }

  const mem = getMemoryList(chatId);
  if (!mem.some((s) => normalizePersian(s) === normSym)) mem.push(cleanSym);
  return { ok: true, added: true, symbols: [...mem], isMemoryFallback: true };
}

async function removeFromWatchlist(chatId, symbol) {
  const cleanSym = String(symbol || '').trim();
  const normSym = normalizePersian(cleanSym);
  if (!normSym) return { ok: false };

  const current = await getWatchlist(chatId);
  const matchedExact = current.symbols.find((s) => normalizePersian(s) === normSym);

  const cfg = getSupabaseConfig();
  if (cfg && !current.isMemoryFallback && matchedExact) {
    try {
      const url = `${cfg.baseUrl}/rest/v1/telegram_watchlist?chat_id=eq.${encodeURIComponent(String(chatId))}&symbol=eq.${encodeURIComponent(matchedExact)}`;
      const res = await fetch(url, {
        method: 'DELETE',
        headers: cfg.headers,
        signal: AbortSignal.timeout(5000),
      });
      if (res.ok) {
        return {
          ok: true,
          removed: true,
          symbols: current.symbols.filter((s) => normalizePersian(s) !== normSym),
          isMemoryFallback: false,
        };
      }
    } catch (err) {
      console.error('Watchlist Delete Error:', err?.message || err);
    }
  }

  const mem = getMemoryList(chatId);
  const idx = mem.findIndex((s) => normalizePersian(s) === normSym);
  if (idx !== -1) mem.splice(idx, 1);
  return { ok: true, removed: idx !== -1, symbols: [...mem], isMemoryFallback: true };
}

async function toggleWatchlist(chatId, symbol) {
  const normSym = normalizePersian(symbol);
  const current = await getWatchlist(chatId);
  const exists = current.symbols.some((s) => normalizePersian(s) === normSym);
  if (exists) {
    const res = await removeFromWatchlist(chatId, symbol);
    return { ...res, watched: false };
  }
  const res = await addToWatchlist(chatId, symbol);
  return { ...res, watched: Boolean(res.ok) };
}

function cleanAiText(text) {
  return String(text || '')
    .replace(/\*\*/g, '')
    .replace(/^#+\s*/gm, '')
    .replace(/<\/?[a-z][^>]*>/gi, '')
    .trim();
}

async function callGemini(geminiKey, prompt) {
  if (!geminiKey) return null;
  try {
    const aiResponse = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=${geminiKey}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: {
            maxOutputTokens: 350,
            temperature: 0.35,
          },
        }),
        signal: AbortSignal.timeout(9000),
      }
    );
    if (!aiResponse.ok) {
      console.error('Gemini HTTP Error:', aiResponse.status);
      return null;
    }
    const aiData = await aiResponse.json();
    const parts = aiData?.candidates?.[0]?.content?.parts || [];
    const text = parts.map((p) => p.text || '').join('\n').trim();
    return text ? cleanAiText(text) : null;
  } catch (err) {
    console.error('Gemini Error:', err?.message || err);
    return null;
  }
}

module.exports = {
  fetchAllSymbols,
  getCachedSymbolsSnapshot,
  fetchSymbolHistory,
  fetchCodalAnnouncements,
  fetchSupabaseFinancials,
  getWatchlist,
  addToWatchlist,
  removeFromWatchlist,
  toggleWatchlist,
  callGemini,
};
