// حافظه موقت برای افزایش سرعت و جلوگیری از دانلود تکراری
let cachedSymbols = null;
let lastFetchTime = 0;

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(200).send('Bot is running');
  }

  const token = process.env.TELEGRAM_BOT_TOKEN;
  const geminiKey = process.env.GEMINI_API_KEY;
  const brsKey = process.env.BRSAPI_KEY;

  async function sendTelegramMessage(chatId, text) {
    await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text: text,
      }),
    });
  }

  function normalizePersian(str) {
    return String(str || '')
      .replace(/ي/g, 'ی')
      .replace(/ك/g, 'ک')
      .replace(/\s+/g, '')
      .trim();
  }

  try {
    const message = req.body?.message;
    if (!message || !message.text) {
      return res.status(200).json({ ok: true });
    }

    const chatId = message.chat.id;
    let userText = message.text.trim();

    if (userText === '/start') {
      await sendTelegramMessage(
        chatId,
        'سلام! به بورس‌یار هوشمند خوش آمدید 📊\n\nنام نماد مورد نظرتان در بورس تهران را بفرستید (مثلاً: فولاد، شستا، خودرو) تا قیمت لحظه‌ای امروز و تحلیل آن را دریافت کنید.'
      );
      return res.status(200).json({ ok: true });
    }

    if (userText.startsWith('/start ')) {
      userText = decodeURIComponent(userText.replace('/start ', '').trim());
    }

    // ۱. دریافت اطلاعات لحظه‌ای از BrsApi (با کش ۵ دقیقه‌ای)
    let stockData = null;
    let debugInfo = '';

    try {
      const now = Date.now();
      if (!cachedSymbols || now - lastFetchTime > 5 * 60 * 1000) {
        const brsRes = await fetch(
          `https://Api.BrsApi.ir/Tsetmc/AllSymbols.php?key=${brsKey}&type=1`,
          {
            headers: {
              'User-Agent':
                'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
              Accept: 'application/json, text/plain, */*',
            },
            signal: AbortSignal.timeout(6000),
          }
        );

        const rawText = await brsRes.text();
        if (brsRes.ok) {
          const parsed = JSON.parse(rawText);
          if (Array.isArray(parsed)) {
            cachedSymbols = parsed;
            lastFetchTime = now;
          } else {
            debugInfo = `پاسخ BrsApi آرایه نبود: ${rawText.slice(0, 150)}`;
          }
        } else {
          debugInfo = `کد خطای BrsApi: ${brsRes.status}`;
        }
      }

      if (cachedSymbols) {
        const target = normalizePersian(userText);
        stockData = cachedSymbols.find(
          (item) => normalizePersian(item.l18 || item.symbol) === target
        );
        if (!stockData) {
          debugInfo = `نماد در لیست ${cachedSymbols.length} تایی پیدا نشد.`;
        }
      }
    } catch (brsErr) {
      debugInfo = `خطای اتصال به BrsApi: ${brsErr.message}`;
    }

    if (!stockData) {
      await sendTelegramMessage(
        chatId,
        `نماد «${userText}» پیدا نشد یا دریافت قیمت لحظه‌ای با خطا مواجه شد.\n\nجزئیات: ${debugInfo}`
      );
      return res.status(200).json({ ok: true });
    }

    // ۲. ارسال اعداد لحظه‌ای امروز به Gemini برای تحلیل
    const prompt = `تو یک تحلیل‌گر حرفه‌ای بورس تهران هستی. اطلاعات لحظه‌ای و به‌روزِ تابلوی نماد «${stockData.l18}» (${stockData.l30}) به شرح زیر است:
${JSON.stringify(stockData)}

فقط بر اساس همین اعداد واقعی، یک گزارش فارسی، خوانا و ساختاریافته (حداکثر در ۸ خط) بنویس شامل:
- قیمت آخرین معامله (pl)، قیمت پایانی (pc) و درصد تغییرات آن‌ها به ریال.
- حجم معاملات (tvol) و تحلیل کوتاه تابلوخوانی (قدرت خریدار/فروشنده حقیقی و حقوقی).
- جمع‌بندی کوتاه از وضعیت امروز سهم.
قوانین: هیچ توضیح اضافه‌ای داخل پرانتز ننویس و در انتها فقط در یک خط یادآوری کن که این متن صرفاً آموزشی است و سیگنال خرید یا فروش نیست.`;

    const aiResponse = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=${geminiKey}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
        }),
      }
    );

    const aiData = await aiResponse.json();
    const analysis =
      aiData?.candidates?.[0]?.content?.parts?.[0]?.text ||
      `خطای گوگل: ${aiData?.error?.message || JSON.stringify(aiData)}`;

    await sendTelegramMessage(chatId, analysis);
    return res.status(200).json({ ok: true });
  } catch (error) {
    console.error('Error:', error);
    return res.status(200).json({ ok: true });
  }
};
