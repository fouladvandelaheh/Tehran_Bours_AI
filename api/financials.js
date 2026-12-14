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
    }));

    const monthly = normalizedRows.filter((r) => r.report_type === 'monthly');
    const quarterly = normalizedRows.filter((r) => r.report_type === 'quarterly');
    const hasProduction = monthly.some((r) => r.production !== null && r.production > 0);

    return res.status(200).json({
      symbol,
      hasData: monthly.length > 0 || quarterly.length > 0,
      hasProduction,
      monthly,
      quarterly,
    });
  } catch (err) {
    return res.status(500).json({
      error: err.message || 'خطای ناشناخته سرور',
    });
  }
};
