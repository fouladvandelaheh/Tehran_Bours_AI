let cachedSymbolList = null;
let lastSymbolListTime = 0;
const SYMBOL_LIST_TTL_MS = 5 * 60 * 1000;

function normalizePersian(str) {
  return String(str || '')
    .replace(/ي/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/\u200c/g, '')
    .trim();
}

function toArabicVariant(str) {
  return String(str || '')
    .replace(/ی/g, 'ي')
    .replace(/ک/g, 'ك')
    .trim();
}

function toNullableNumber(val) {
  if (val === null || val === undefined || val === '') return null;
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
}

const PERSIAN_TO_LATIN_DIGITS = {
  '۰': '0', '۱': '1', '۲': '2', '۳': '3', '۴': '4',
  '۵': '5', '۶': '6', '۷': '7', '۸': '8', '۹': '9',
  '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4',
  '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9',
};

const JALALI_MONTH_NUM = {
  'فروردین': 1,
  'اردیبهشت': 2,
  'خرداد': 3,
  'تیر': 4,
  'مرداد': 5,
  'شهریور': 6,
  'مهر': 7,
  'آبان': 8,
  'آذر': 9,
  'دی': 10,
  'بهمن': 11,
  'اسفند': 12,
};

const JALALI_SEASON_MONTH = {
  'بهار': 3,
  'تابستان': 6,
  'پاییز': 9,
  'پائیز': 9,
  'زمستان': 12,
};

function toLatinDigits(str) {
  return String(str || '').replace(/[۰-۹٠-٩]/g, (d) => PERSIAN_TO_LATIN_DIGITS[d] || d);
}

function getChronologicalSortKey(row) {
  const period = toLatinDigits(normalizePersian(row?.period || ''));
  const yearMatch = period.match(/(13\d{2}|14\d{2})/);
  if (yearMatch) {
    const year = Number(yearMatch[1]);
    let month = 0;

    for (const [mName, mNum] of Object.entries(JALALI_MONTH_NUM)) {
      if (period.includes(mName)) {
        month = mNum;
        break;
      }
    }
    if (month === 0) {
      for (const [sName, sNum] of Object.entries(JALALI_SEASON_MONTH)) {
        if (period.includes(sName)) {
          month = sNum;
          break;
        }
      }
    }
    if (month === 0) {
      const qMatch = period.match(/فصل\s*([1-4])/);
      if (qMatch) month = Number(qMatch[1]) * 3;
    }

    if (month > 0) {
      const lenMatch = period.match(/(\d{1,2})\s*ماهه/);
      const pLen = lenMatch ? Number(lenMatch[1]) : 3;
      return year * 10000 + month * 100 + pLen;
    }
  }
  return Number(row?.sort_order) || 0;
}

async function fetchSupabase(url, supabaseKey) {
  const headers = { apikey: supabaseKey };
  // کلیدهای جدید سوپابیس (sb_publishable_ / sb_secret_) JWT نیستند و نباید در Authorization: Bearer ارسال شوند
  if (!supabaseKey.startsWith('sb_')) {
    headers.Authorization = `Bearer ${supabaseKey}`;
  }
  const response = await fetch(url, {
    headers,
    signal: AbortSignal.timeout(7000),
  });
  const text = await response.text();
  return { ok: response.ok, status: response.status, text };
}

async function getAvailableSymbols(baseUrl, supabaseKey) {
  const now = Date.now();
  if (cachedSymbolList && now - lastSymbolListTime < SYMBOL_LIST_TTL_MS) {
    return cachedSymbolList;
  }

  const unique = new Set();
  const pageSize = 1000;
  let offset = 0;

  // دریافت لیست نمادهای دارای گزارش مالی در سوپابیس (پشتیبانی از بیش از ۱۰۰۰ ردیف)
  while (offset < 25000) {
    const url = `${baseUrl}/rest/v1/financial_reports?select=symbol&order=symbol.asc&limit=${pageSize}&offset=${offset}`;
    const res = await fetchSupabase(url, supabaseKey);
    if (!res.ok) break;
    const rows = JSON.parse(res.text);
    if (!Array.isArray(rows) || rows.length === 0) break;
    for (const r of rows) {
      if (r && r.symbol) unique.add(normalizePersian(r.symbol));
    }
    if (rows.length < pageSize) break;
    offset += pageSize;
  }

  cachedSymbolList = Array.from(unique);
  lastSymbolListTime = now;
  return cachedSymbolList;
}

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 's-maxage=300, stale-while-revalidate=600');

  try {
    const rawUrl = (process.env.SUPABASE_URL || '').trim();
    const supabaseKey = (process.env.SUPABASE_ANON_KEY || '').trim();

    if (!rawUrl || !supabaseKey) {
      return res.status(500).json({
        error: 'متغیرهای SUPABASE_URL یا SUPABASE_ANON_KEY در ورسل تنظیم نشده‌اند.',
      });
    }

    // استخراج دامنه اصلی سوپابیس برای جلوگیری از تکرار /rest/v1
    const baseUrl = new URL(rawUrl).origin;

    // حالت لیست نمادهای دارای نمودار بنیادی در دیتابیس
    if (req.query?.list === '1') {
      const symbols = await getAvailableSymbols(baseUrl, supabaseKey);
      return res.status(200).json({
        total: symbols.length,
        symbols,
      });
    }

    const rawSymbol = req.query && req.query.symbol ? String(req.query.symbol) : '';
    const symbol = normalizePersian(rawSymbol);

    if (!symbol) {
      return res.status(400).json({ error: 'نام نماد ارسال نشده است.' });
    }

    const url = `${baseUrl}/rest/v1/financial_reports?symbol=eq.${encodeURIComponent(symbol)}&order=sort_order.asc`;
    let supaRes = await fetchSupabase(url, supabaseKey);

    if (!supaRes.ok) {
      return res.status(supaRes.status).json({
        error: 'خطا از سمت Supabase',
        status: supaRes.status,
        details: supaRes.text,
      });
    }

    let rows = JSON.parse(supaRes.text);

    // در صورت عدم تطابق با حروف فارسی، بررسی نسخه عربی ی/ک در دیتابیس
    if (Array.isArray(rows) && rows.length === 0) {
      const arabicSymbol = toArabicVariant(symbol);
      if (arabicSymbol !== symbol) {
        const fallbackUrl = `${baseUrl}/rest/v1/financial_reports?symbol=eq.${encodeURIComponent(arabicSymbol)}&order=sort_order.asc`;
        const fallbackRes = await fetchSupabase(fallbackUrl, supabaseKey);
        if (fallbackRes.ok) {
          rows = JSON.parse(fallbackRes.text);
        }
      }
    }

    const normalizedRows = (Array.isArray(rows) ? rows : []).map((r) => ({
      ...r,
      revenue: toNullableNumber(r.revenue),
      production: toNullableNumber(r.production),
      net_profit: toNullableNumber(r.net_profit),
      production_unit: r.production_unit ? String(r.production_unit).trim() : null,
    }));

    const monthly = normalizedRows
      .filter((r) => r.report_type === 'monthly')
      .sort((a, b) => getChronologicalSortKey(a) - getChronologicalSortKey(b));
    const quarterly = normalizedRows
      .filter((r) => r.report_type === 'quarterly')
      .sort((a, b) => getChronologicalSortKey(a) - getChronologicalSortKey(b));
    const hasProduction = monthly.some((r) => r.production !== null && r.production > 0);
    const productionUnit =
      monthly.find((r) => r.production !== null && r.production > 0 && r.production_unit)
        ?.production_unit || null;

    return res.status(200).json({
      symbol,
      hasData: monthly.length > 0 || quarterly.length > 0,
      hasProduction,
      productionUnit,
      monthly,
      quarterly,
    });
  } catch (err) {
    return res.status(500).json({
      error: err.message || 'خطای ناشناخته سرور',
    });
  }
};
