module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(200).send('Bot is running');
  }

  const token = process.env.TELEGRAM_BOT_TOKEN;
  const geminiKey = process.env.GEMINI_API_KEY;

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

  try {
    const message = req.body?.message;
    if (!message || !message.text) {
      return res.status(200).json({ ok: true });
    }

    const chatId = message.chat.id;
    let userText = message.text.trim();

    // پاسخ به دستور /start
    if (userText === '/start') {
      await sendTelegramMessage(
        chatId,
        'سلام! به بورس‌یار هوشمند خوش آمدید 📊\n\nنام نماد مورد نظرتان در بورس تهران را بفرستید (مثلاً: فولاد، شستا، خودرو) تا آخرین قیمت و تحلیل هوش مصنوعی آن را دریافت کنید.'
      );
      return res.status(200).json({ ok: true });
    }

    // اگر کاربر از دکمه‌های سایت وارد ربات شد
    if (userText.startsWith('/start ')) {
      userText = decodeURIComponent(userText.replace('/start ', '').trim());
    }

    // درخواست تحلیل به همراه جست‌وجوی گوگل برای پیدا کردن قیمت روز
    const prompt = `تو یک دستیار هوشمند تحلیل بورس تهران هستی. کاربر درباره نماد "${userText}" سوال پرسیده است.
ابتدا آخرین قیمت معامله یا قیمت پایانی این نماد در بورس تهران (به ریال) را در اینترنت جست‌وجو کن و دقیقاً با ذکر تاریخ آن، در خط اول بنویس.
سپس یک تحلیل کوتاه، خوانا و ساختاریافته به زبان فارسی (حداکثر در ۷ خط) شامل وضعیت اخیر سهم، جایگاه شرکت در صنعت و نکات مهم تابلوخوانی و بنیادی بنویس.
در انتها یادآوری کن که این متن صرفاً آموزشی است و سیگنال خرید یا فروش نیست.`;

    const aiResponse = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=${geminiKey}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          tools: [{ google_search: {} }],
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
