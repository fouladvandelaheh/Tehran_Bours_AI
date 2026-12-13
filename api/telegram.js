export default async function handler(req, res) {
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

  // یکسان‌سازی حروف فارسی و عربی برای جست‌وجوی دقیق نماد
  function normalizePersian(str) {
    return String(str || '')
      .replace(/ي/g, 'ی')
      .replace(/ك/g, 'ک')
      .replace(/\s+/g, '')
      .trim();
  }

  try {
    const message = req.body.message;
    if (!message || !message.text) {
      return res.status(200).json({ ok: true });
    }

    const chatId = message.chat.id;
    let userText = message.text.trim();

    if (userText === '/start') {
      await sendTelegramMessage(
        chatId,
        'سلام! به بورس‌یار هوشمند خوش آمدید 📊\n\nنام نماد مورد نظرتان در بورس تهران را بفرستید (مثلاً: فولاد، شستا، خودرو) تا قیمت لحظه‌ای و تحلیل هوش مصنوعی آن را دریافت کنید.'
      );
      return res.status(200).json({ ok: true });
    }

    if (userText.startsWith('/start ')) {
      userText = decodeURIComponent(userText.replace('/start ', '').trim());
    }

    // ۱. دریافت اطلاعات لحظه‌ای از BrsApi
    // ۱. دریافت اطلاعات لحظه‌ای از BrsApi
    let stockData = null;
    let debugInfo = '';

    try {
      const brsRes = await fetch(
        `https://BrsApi.ir/Api/Tsetmc/AllSymbols.php?key=${brsKey}&type=1`,
        {
          headers: {
            'User-Agent':
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
            Accept: 'application/json, text/plain, */*',
          },
        }
      );

      const rawText = await brsRes.text();
      if (brsRes.ok) {
        const allSymbols = JSON.parse(rawText);
        const target = normalizePersian(userText);
        if (Array.isArray(allSymbols)) {
          stockData = allSymbols.find(
            (item) => normalizePersian(item.l18 || item.symbol) === target
          );
          if (!stockData) {
            debugInfo = `تعداد نمادها: ${allSymbols.length} | نمونه اول: ${JSON.stringify(allSymbols[0]).slice(0, 150)}`;
          }
        } else {
          debugInfo = `پاسخ آرایه نبود: ${rawText.slice(0, 200)}`;
        }
      } else {
        debugInfo = `کد خطا: ${brsRes.status} | متن: ${rawText.slice(0, 200)}`;
      }
    } catch (brsErr) {
      debugInfo = `خطای اتصال: ${brsErr.message}`;
    }

    if (!stockData) {
      await sendTelegramMessage(
        chatId,
        `نماد «${userText}» پیدا نشد.\n\nوضعیت BrsApi:\n${debugInfo}`
      );
      return res.status(200).json({ ok: true });
    }

      await sendTelegramMessage(
        chatId,
        `نماد «${userText}» در لیست لحظه‌ای بورس پیدا نشد. لطفاً نام نماد را دقیق وارد کنید (مثلاً: فولاد، خودرو، شپنا).`
      );
      return res.status(200).json({ ok: true });
    }

    // ۲. ارسال دیتای دقیق تابلوی سهم به Gemini برای تحلیل
    const prompt = `تو یک تحلیل‌گر حرفه‌ای بورس تهران هستی. اطلاعات لحظه‌ای تابلوی نماد «${stockData.l18}» (${stockData.l30}) از سایت TSETMC به شرح زیر است:
${JSON.stringify(stockData)}

بر اساس همین اعداد واقعی، یک گزارش فارسی، خوانا و ساختاریافته (حداکثر در ۱۰ خط) بنویس که شامل موارد زیر باشد:
1. قیمت آخرین معامله (pl)، قیمت پایانی (pc)، درصد تغییرات و زمان آخرین آپدیت (time) به ریال.
2. وضعیت حجم معاملات (tvol) و تحلیل کوتاه تابلوخوانی (نسبت خرید و فروش حقیقی و حقوقی و صف خرید/فروش اگر وجود دارد).
3. یک جمع‌بندی کوتاه و شفاف از وضعیت امروز سهم.
در انتها یادآوری کن که این متن صرفاً آموزشی است و سیگنال خرید یا فروش نیست.`;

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
}
