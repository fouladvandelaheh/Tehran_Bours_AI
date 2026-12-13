async function getCodalAnnouncements(symbol, brsApiKey) {
  const cleanSymbol = String(symbol || '').replace(/ي/g, 'ی').replace(/ك/g, 'ک').trim();

  // ۱. اولویت اول: خواندن از Supabase (رایگان و بدون محدودیت)
  try {
    const rawUrl = (process.env.SUPABASE_URL || '').trim();
    const supabaseKey = (process.env.SUPABASE_ANON_KEY || '').trim();
    if (rawUrl && supabaseKey) {
      const baseUrl = new URL(rawUrl).origin;
      const dbUrl = `${baseUrl}/rest/v1/codal_announcements?symbol=eq.${encodeURIComponent(cleanSymbol)}&order=id.desc&limit=5`;
      const dbRes = await fetch(dbUrl, {
        headers: { apikey: supabaseKey, Authorization: `Bearer ${supabaseKey}` },
        signal: AbortSignal.timeout(5000),
      });
      if (dbRes.ok) {
        const rows = await dbRes.json();
        if (Array.isArray(rows) && rows.length > 0) {
          return rows.map((r) => ({
            title: r.title,
            date: r.publish_date || '',
            url: r.url || '',
          }));
        }
      }
    }
  } catch (_) {}

  // ۲. اولویت دوم (پشتیبان): دریافت از BrsApi در صورت خالی بودن دیتابیس
  try {
    const url = `https://api.brsapi.ir/Codal/v2/Announcement.php?key=${brsApiKey}&l18=${encodeURIComponent(cleanSymbol)}`;
    const res = await fetch(url, { signal: AbortSignal.timeout(10000) });
    if (!res.ok) return [];
    const json = await res.json();
    if (!json.successful || !Array.isArray(json.data)) return [];
    return json.data.slice(0, 5).map((item) => ({
      title: item.title || item.Title || '',
      date: item.date_publish || item.PublishDateTime || '',
      url: item.url || item.Url || '',
    }));
  } catch (_) {
    return [];
  }
}

async function getStockData(symbol, brsApiKey) {
  const url = `https://BrsApi.ir/Api/Tsetmc/Symbol.php?key=${brsApiKey}&l18=${encodeURIComponent(symbol)}`;
  const res = await fetch(url, { signal: AbortSignal.timeout(10000) });
  if (!res.ok) throw new Error(`خطا در دریافت اطلاعات نماد (${res.status})`);
  const data = await res.json();

  if (!data || (!data.l18 && !data.symbol)) {
    throw new Error('نماد مورد نظر یافت نشد.');
  }

  return {
    raw: data,
    summary: {
      symbol: data.l18 || symbol,
      name: data.l30 || '',
      pl: Number(data.pl || 0),
      pc: Number(data.pc || 0),
      pcp: Number(data.pcp || 0),
      tvol: Number(data.tvol || 0),
    },
  };
}

async function getGeminiAnalysis(stockRaw, codalList, geminiKey) {
  if (!geminiKey) return 'کلید هوش مصنوعی تنظیم نشده است.';

  const codalText =
    codalList.length > 0
      ? codalList.map((c) => `- ${c.title} (${c.date})`).join('\n')
      : 'هیچ اطلاعیه جدیدی ثبت نشده است.';

  const prompt = `به عنوان تحلیل‌گر بورس تهران، بر اساس داده‌های زیر یک تحلیل کوتاه، دقیق و فارسی در ۶ بند (وضعیت قیمت، حجم و ارزش معاملات، تابلوخوانی و قدرت حقیقی/حقوقی، وضعیت صف، وضعیت کدال، جمع‌بندی) بنویس و در انتها یادآوری کن که تحلیل آموزشی است.

داده‌های تابلو:
${JSON.stringify(stockRaw)}

اطلاعیه‌های کدال:
${codalText}`;

  try {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-lite:generateContent?key=${geminiKey}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { temperature: 0.3, maxOutputTokens: 1024 },
      }),
      signal: AbortSignal.timeout(20000),
    });

    if (!res.ok) return 'تحلیل هوش مصنوعی موقتاً در دسترس نیست.';
    const json = await res.json();
    return json?.candidates?.[0]?.content?.parts?.[0]?.text || 'پاسخی از هوش مصنوعی دریافت نشد.';
  } catch (_) {
    return 'خطا در ارتباط با سرویس تحلیل هوش مصنوعی.';
  }
}

module.exports = async function handler(req, res) {
  try {
    const brsApiKey = (process.env.BRSAPI_KEY || '').trim();
    const geminiKey = (process.env.GEMINI_API_KEY || '').trim();
    const rawSymbol = req.query && req.query.symbol ? String(req.query.symbol) : '';
    const symbol = rawSymbol.replace(/ي/g, 'ی').replace(/ك/g, 'ک').trim();

    if (!symbol) {
      return res.status(400).json({ error: 'نام نماد ارسال نشده است.' });
    }
    if (!brsApiKey) {
      return res.status(500).json({ error: 'متغیر BRSAPI_KEY در ورسل تنظیم نشده است.' });
    }

    const [stockResult, codal] = await Promise.all([
      getStockData(symbol, brsApiKey),
      getCodalAnnouncements(symbol, brsApiKey),
    ]);

    const analysis = await getGeminiAnalysis(stockResult.raw, codal, geminiKey);

    return res.status(200).json({
      stock: stockResult.summary,
      codal,
      analysis,
    });
  } catch (err) {
    return res.status(500).json({
      error: err.message || 'خطای داخلی سرور',
    });
  }
};
