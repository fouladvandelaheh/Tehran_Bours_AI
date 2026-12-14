// حافظه موقت ۵ دقیقه‌ای برای سرعت بالای سایت
let cachedSymbols = null;
let lastFetchTime = 0;

function normalizePersian(str) {
  return String(str || '')
    .replace(/ي/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/\s+/g, '')
    .trim();
}

function formatStockItem(item) {
  const pl = Number(item.pl ?? item.last_price ?? 0);
  const pc = Number(item.pc ?? item.close_price ?? 0);
  const pcp = Number(item.pcp ?? item.plp ?? 0);
  const tvol = Number(item.tvol ?? item.volume ?? 0);

  return {
    symbol: item.l18 || item.symbol || '',
    name: item.l30 || item.name || '',
    pl,
    pc,
    pcp,
    tvol,
    raw: item,
  };
}

async function getSymbols(brsKey) {
  const now = Date.now();
  if (cachedSymbols && now - lastFetchTime < 5 * 60 * 1000) {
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
      signal: AbortSignal.timeout(7000),
    }
  );

  if (!brsRes.ok) {
    throw new Error(`خطای دریافت اطلاعات بورس (کد ${brsRes.status})`);
  }

  const parsed = await brsRes.json();
  if (!Array.isArray(parsed)) {
    throw new Error('فرمت پاسخ سرور بورس نامعتبر بود.');
  }

  cachedSymbols = parsed;
  lastFetchTime = now;
  return cachedSymbols;
}

async function getCodalAnnouncements(brsKey, symbol) {
  try {
    const url = `https://api.brsapi.ir/Codal/v2/Announcement.php?key=${brsKey}&l18=${encodeURIComponent(symbol)}`;
    const res = await fetch(url, {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        Accept: 'application/json, text/plain, */*',
      },
      signal: AbortSignal.timeout(6000),
    });

    if (!res.ok) return [];
    const json = await res.json();
    if (!json.successful || !Array.isArray(json.data)) return [];

    return json.data.slice(0, 5).map((item) => ({
      title: item.title || '',
      code: item.code || '',
      date: item.date_publish || item.date_send || '',
      time: item.time_publish || item.time_send || '',
      link: item.link || null,
      pdf: item.link_pdf || null,
    }));
  } catch (err) {
    console.error('Codal Fetch Error:', err.message);
    return [];
  }
}

module.exports = async function handler(req, res) {
  const brsKey = process.env.BRSAPI_KEY;
  const geminiKey = process.env.GEMINI_API_KEY;

  try {
    const symbols = await getSymbols(brsKey);
    const querySymbol = (req.query?.symbol || '').trim();

    // حالت ۱: تحلیل کامل نماد (تابلوخوانی + کدال)
    if (querySymbol) {
      const target = normalizePersian(querySymbol);
      const found = symbols.find(
        (item) => normalizePersian(item.l18 || item.symbol) === target
      );

      if (!found) {
        return res.status(404).json({
          error: `نماد «${querySymbol}» در لیست بورس تهران پیدا نشد. لطفاً فقط نام دقیق نماد را وارد کنید.`,
        });
      }

      const stock = formatStockItem(found);
      const codalList = await getCodalAnnouncements(brsKey, stock.symbol);

      const codalSummaryForAi =
        codalList.length > 0
          ? codalList.map((c, i) => `${i + 1}. [${c.date}] ${c.title} (کد: ${c.code})`).join('\n')
          : 'اطلاعیه جدیدی در دسترس نیست.';

      const prompt = `تو یک تحلیل‌گر حرفه‌ای بورس تهران هستی. اطلاعات لحظه‌ای تابلوی نماد «${stock.symbol}» (${stock.name}) و آخرین اطلاعیه‌های کدال آن به شرح زیر است:

اطلاعات تابلوی بورس:
${JSON.stringify(found)}

آخرین اطلاعیه‌های کدال:
${codalSummaryForAi}

فقط بر اساس همین داده‌های واقعی، یک گزارش فارسی، خوانا و ساختاریافته (حداکثر در ۹ خط) بنویس شامل:
- وضعیت قیمت آخرین معامله و قیمت پایانی و درصد تغییرات آن‌ها
- تحلیل کوتاه حجم معاملات و تابلوخوانی (قدرت خریدار و فروشنده حقیقی و حقوقی)
- وضعیت کدال: بررسی کوتاه آخرین اطلاعیه‌های منتشرشده شرکت (اگر اطلاعیه‌ای وجود دارد)
- جمع‌بندی شفاف از وضعیت امروز سهم

قوانین: از علامت‌های مارک‌داون مثل ** یا # استفاده نکن. متن ساده، تمیز و با ایموجی‌های مرتب بنویس. در خط آخر یادآوری کن این تحلیل صرفاً آموزشی است و سیگنال خرید یا فروش نیست.`;

      const aiResponse = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=${geminiKey}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: {
              maxOutputTokens: 1500,
              temperature: 0.4,
            },
          }),
        }
      );

      const aiData = await aiResponse.json();
      const parts = aiData?.candidates?.[0]?.content?.parts || [];
      const analysis =
        parts.map((p) => p.text || '').join('\n').trim() ||
        'در حال حاضر امکان دریافت تحلیل هوش مصنوعی وجود ندارد.';

      return res.status(200).json({
        stock: {
          symbol: stock.symbol,
          name: stock.name,
          pl: stock.pl,
          pc: stock.pc,
          pcp: stock.pcp,
          tvol: stock.tvol,
        },
        codal: codalList,
        analysis,
      });
    }

    // حالت ۲: دریافت قیمت لحظه‌ای نمادهای شاخص‌ساز برای نوار زنده و کارت‌ها
    const featuredNames = ['فولاد', 'شستا', 'خودرو', 'شپنا', 'وبملت', 'فملی', 'خساپا', 'وتجارت'];
    const featured = featuredNames
      .map((name) => {
        const target = normalizePersian(name);
        const item = symbols.find(
          (s) => normalizePersian(s.l18 || s.symbol) === target
        );
        if (!item) return null;
        const formatted = formatStockItem(item);
        return {
          symbol: formatted.symbol,
          name: formatted.name,
          pl: formatted.pl,
          pc: formatted.pc,
          pcp: formatted.pcp,
          tvol: formatted.tvol,
        };
      })
      .filter(Boolean);

    return res.status(200).json({
      updatedAt: new Date().toISOString(),
      featured,
    });
  } catch (err) {
    console.error('Market API Error:', err);
    return res.status(500).json({
      error: err.message || 'خطا در برقراری ارتباط با سرور بورس',
    });
  }
};
