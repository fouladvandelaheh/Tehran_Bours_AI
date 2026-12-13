// حافظه موقت ۵ دقیقه‌ای برای سرعت بالا
let cachedSymbols = null;
let lastFetchTime = 0;

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(200).send('Bot is running');
  }

  const token = process.env.TELEGRAM_BOT_TOKEN;
  const geminiKey = process.env.GEMINI_API_KEY;
  const brsKey = process.env.BRSAPI_KEY;

  // دکمه‌های شیشه‌ای زیر پیام‌ها
  const quickButtons = {
    inline_keyboard: [
      [
        { text: '📊 فولاد', callback_data: 'فولاد' },
        { text: '🚗 خودرو', callback_data: 'خودرو' },
        { text: '🏢 شستا', callback_data: 'شستا' },
      ],
      [
        { text: '🟠 فملی', callback_data: 'فملی' },
        { text: '⛽ شپنا', callback_data: 'شپنا' },
        { text: '🏦 وبملت', callback_data: 'وبملت' },
      ],
    ],
  };

  async function sendTelegramMessage(chatId, text, showButtons = true) {
    const payload = {
      chat_id: chatId,
      text: text,
      parse_mode: 'HTML',
    };
    if (showButtons) {
      payload.reply_markup = quickButtons;
    }

    const tgRes = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    // اگر به هر دلیلی تگ‌های HTML خطا داد، پیام را به‌صورت ساده بفرست
    if (!tgRes.ok) {
      delete payload.parse_mode;
      await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
    }
  }

  function normalizePersian(str) {
    return String(str || '')
      .replace(/ي/g, 'ی')
      .replace(/ك/g, 'ک')
      .replace(/\s+/g, '')
      .trim();
  }

  try {
    let chatId = null;
    let userText = '';

    // تشخیص پیام متنی معمولی یا کلیک روی دکمه شیشه‌ای
    if (req.body?.callback_query) {
      const cb = req.body.callback_query;
      chatId = cb.message.chat.id;
      userText = cb.data.trim();

      // برداشتن حالت لودینگ از روی دکمه شیشه‌ای
      await fetch(`https://api.telegram.org/bot${token}/answerCallbackQuery`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ callback_query_id: cb.id }),
      });
    } else if (req.body?.message?.text) {
      chatId = req.body.message.chat.id;
      userText = req.body.message.text.trim();
    } else {
      return res.status(200).json({ ok: true });
    }

    // پاسخ به دستور /start
    if (userText === '/start') {
      await sendTelegramMessage(
        chatId,
        '<b>سلام! به بورس‌یار هوشمند خوش آمدید 📊</b>\n\nنام نماد مورد نظرتان در بورس تهران را بنویسید یا یکی از نمادهای پرطرفدار زیر را انتخاب کنید تا <b>قیمت لحظه‌ای و تحلیل تابلوخوانی</b> آن را دریافت کنید:'
      );
      return res.status(200).json({ ok: true });
    }

    if (userText.startsWith('/start ')) {
      userText = decodeURIComponent(userText.replace('/start ', '').trim());
    }

    // ۱. دریافت اطلاعات لحظه‌ای از BrsApi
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
            debugInfo = `پاسخ BrsApi نامعتبر بود.`;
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
          debugInfo = `نماد در لیست بورس پیدا نشد.`;
        }
      }
    } catch (brsErr) {
      debugInfo = `خطای اتصال به سرور بورس: ${brsErr.message}`;
    }

    if (!stockData) {
      await sendTelegramMessage(
        chatId,
        `❌ نماد <b>«${userText}»</b> پیدا نشد.\nلطفاً نام نماد را دقیق وارد کنید یا از دکمه‌های زیر استفاده کنید.\n\n<i>جزئیات: ${debugInfo}</i>`
      );
      return res.status(200).json({ ok: true });
    }

    // ۲. ارسال دیتای لحظه‌ای به Gemini با فرمت HTML برای زیبایی در تلگرام
    const prompt = `تو یک تحلیل‌گر حرفه‌ای بورس تهران هستی. اطلاعات لحظه‌ای تابلوی نماد «${stockData.l18}» (${stockData.l30}) به شرح زیر است:
${JSON.stringify(stockData)}

فقط بر اساس همین اعداد واقعی، یک گزارش فارسی، شیک و خوانا (حداکثر در ۸ خط) با قالب دقیق زیر بنویس:
- برای بولد کردن تیترها فقط از تگ <b>متن</b> استفاده کن و به هیچ عنوان از علامت ** یا # استفاده نکن.
- ساختار پیام این‌طور باشد:
📊 <b>تحلیل لحظه‌ای نماد ${stockData.l18}</b> (${stockData.l30})

💰 <b>قیمت‌ها:</b> آخرین معامله (pl) و قیمت پایانی (pc) با درصد تغییرات به ریال
📈 <b>حجم و تابلوخوانی:</b> حجم معاملات (tvol) و تحلیل کوتاه قدرت خریدار/فروشنده حقیقی و حقوقی
🎯 <b>جمع‌بندی امروز:</b> یک جمله شفاف از وضعیت فعلی سهم

⚠️ <i>این تحلیل صرفاً آموزشی است و سیگنال خرید یا فروش محسوب نمی‌شود.</i>`;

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

    await sendTelegramMessage(chatId, analysis, true);
    return res.status(200).json({ ok: true });
  } catch (error) {
    console.error('Error:', error);
    return res.status(200).json({ ok: true });
  }
};
