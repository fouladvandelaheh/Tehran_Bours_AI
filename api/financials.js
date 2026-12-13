module.exports = async function handler(req, res) {
  try {
    const rawUrl = (process.env.SUPABASE_URL || '').trim();
    const supabaseKey = (process.env.SUPABASE_ANON_KEY || '').trim();
    const rawSymbol = (req.query && req.query.symbol) ? String(req.query.symbol) : '';
    const symbol = rawSymbol
      .replace(/ي/g, 'ی')
      .replace(/ك/g, 'ک')
      .trim();

    if (!rawUrl || !supabaseKey) {
      return res.status(500).json({
        error: 'متغیرهای SUPABASE_URL یا SUPABASE_ANON_KEY در ورسل تنظیم نشده‌اند.',
      });
    }

    if (!symbol) {
      return res.status(400).json({ error: 'نام نماد ارسال نشده است.' });
    }

    // استخراج دامنه اصلی سوپابیس برای جلوگیری از تکرار /rest/v1
    const baseUrl = new URL(rawUrl).origin;
    const url = `${baseUrl}/rest/v1/financial_reports?symbol=eq.${encodeURIComponent(symbol)}&order=sort_order.asc`;

    const response = await fetch(url, {
      headers: {
        apikey: supabaseKey,
        Authorization: `Bearer ${supabaseKey}`,
      },
    });

    const text = await response.text();
    if (!response.ok) {
      return res.status(response.status).json({
        error: 'خطا از سمت Supabase',
        status: response.status,
        details: text,
      });
    }

    const rows = JSON.parse(text);
    const monthly = rows.filter((r) => r.report_type === 'monthly');
    const quarterly = rows.filter((r) => r.report_type === 'quarterly');

    return res.status(200).json({
      symbol,
      hasData: rows.length > 0,
      monthly,
      quarterly,
    });
  } catch (err) {
    return res.status(500).json({
      error: err.message || 'خطای ناشناخته سرور',
    });
  }
};
