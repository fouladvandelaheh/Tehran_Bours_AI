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

function toNum(val, fallback = 0) {
  if (val === null || val === undefined || val === '') return fallback;
  const n = Number(String(val).replace(/,/g, '').trim());
  return Number.isFinite(n) ? n : fallback;
}

function formatStockItem(item) {
  const pl = toNum(item.pl ?? item.last_price);
  const pc = toNum(item.pc ?? item.close_price);
  const pcp = toNum(item.pcp ?? item.plp);
  const plp = toNum(item.plp ?? item.pcp);
  const tvol = toNum(item.tvol ?? item.volume);
  const tval = toNum(item.tval ?? item.value);
  const tno = toNum(item.tno ?? item.count);
  const pf = toNum(item.pf ?? item.open_price);
  const py = toNum(item.py ?? item.yesterday_price);
  const pmin = toNum(item.pmin ?? item.min_price);
  const pmax = toNum(item.pmax ?? item.max_price);
  const eps = item.eps !== undefined && item.eps !== null && item.eps !== '' ? toNum(item.eps, null) : null;
  const pe = item.pe !== undefined && item.pe !== null && item.pe !== '' ? toNum(item.pe, null) : null;

  const buyIVol = toNum(
    item.Buy_I_Volume ?? item.buy_i_volume ?? item.buy_i_vol ?? item.bvol_i ?? item.b_i_vol
  );
  const buyNVol = toNum(
    item.Buy_N_Volume ?? item.buy_n_volume ?? item.buy_n_vol ?? item.bvol_n ?? item.b_n_vol
  );
  const sellIVol = toNum(
    item.Sell_I_Volume ?? item.sell_i_volume ?? item.sell_i_vol ?? item.svol_i ?? item.s_i_vol
  );
  const sellNVol = toNum(
    item.Sell_N_Volume ?? item.sell_n_volume ?? item.sell_n_vol ?? item.svol_n ?? item.s_n_vol
  );
  const buyICount = toNum(
    item.Buy_CountI ?? item.buy_count_i ?? item.buy_i_count ?? item.bcount_i ?? item.b_i_count
  );
  const buyNCount = toNum(
    item.Buy_CountN ?? item.buy_count_n ?? item.buy_n_count ?? item.bcount_n ?? item.b_n_count
  );
  const sellICount = toNum(
    item.Sell_CountI ?? item.sell_count_i ?? item.sell_i_count ?? item.scount_i ?? item.s_i_count
  );
  const sellNCount = toNum(
    item.Sell_CountN ?? item.sell_count_n ?? item.sell_n_count ?? item.scount_n ?? item.s_n_count
  );

  return {
    symbol: item.l18 || item.symbol || '',
    name: item.l30 || item.name || '',
    pl,
    pc,
    pcp,
    plp,
    pf,
    py,
    pmin,
    pmax,
    tvol,
    tval,
    tno,
    eps,
    pe,
    clientType: {
      buyIVol,
      buyNVol,
      sellIVol,
      sellNVol,
      buyICount,
      buyNCount,
      sellICount,
      sellNCount,
    },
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

    // حالت ۰: لیست سبک تمام نمادهای بازار برای جست‌وجوی خودکار (Autocomplete)
    if (req.query?.list === '1') {
      res.setHeader('Cache-Control', 's-maxage=300, stale-while-revalidate=600');
      const compact = symbols
        .filter((item) => item && (item.l18 || item.symbol))
        .map((item) => ({
          s: item.l18 || item.symbol,
          n: item.l30 || item.name || '',
        }));
      return res.status(200).json({
        total: compact.length,
        symbols: compact,
      });
    }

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
          plp: stock.plp,
          pf: stock.pf,
          py: stock.py,
          pmin: stock.pmin,
          pmax: stock.pmax,
          tvol: stock.tvol,
          tval: stock.tval,
          tno: stock.tno,
          eps: stock.eps,
          pe: stock.pe,
          clientType: stock.clientType,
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
      totalSymbols: symbols.length,
      featured,
    });
  } catch (err) {
    console.error('Market API Error:', err);
    return res.status(500).json({
      error: err.message || 'خطا در برقراری ارتباط با سرور بورس',
    });
  }
};
