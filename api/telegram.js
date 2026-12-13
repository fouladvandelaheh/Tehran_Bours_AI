export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(200).send('Bot is running');
  }

  const token = process.env.TELEGRAM_BOT_TOKEN;
  const geminiKey = process.env.GEMINI_API_KEY;

  // تابع کمکی برای ارسال پیام به تلگرام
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
    const message = req.body.message;
    if (!message || !message.text) {
      return res.status(200).json({ ok: true });
    }

    const chatId = message.chat.id;
    let userText = message.text.trim();

    // اگر کاربر فقط /start زد، پیام خوش‌آمدگویی بفرست
    if (userText === '/start') {
      await sendTelegramMessage(
        chatId,
        'سلام! به بورس‌یار هوشمند خوش آمدید 📊\n\nنام نماد مورد نظرتان در بورس تهران را بفرستید (مثلاً: فولاد، شستا، خودرو) تا تحلیل هوش مصنوعی آن را دریافت کنید.'
      );
      return res.status(200).json({ ok: true });
    }

    // اگر کاربر از دکمه‌های سایت آمد (مثلاً /start فولاد)
    if (userText.startsWith('/start ')) {
      userText = decodeURIComponent(userText.replace('/start ', '').trim());
    }

    // درخواست تحلیل از هوش مصنوعی Gemini
    const prompt = `تو یک دستیار هوشمند تحلیل بورس تهران هستی. کاربر درباره نماد یا موضوع "${userText}" سوال پرسیده است.
یک تحلیل کوتاه، ساختاریافته و خوانا به زبان فارسی (حداکثر در ۸ خط) شامل معرفی کوتاه شرکت، جایگاه در صنعت و نکات مهمی که سرمایه‌گذار باید در تابلوخوانی و بنیادی بررسی کند بنویس.
در انتها یادآوری کن که این متن صرفاً آموزشی است و سیگنال خرید یا فروش نیست.`;

    const aiResponse = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${geminiKey}`,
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
      'متأسفانه در حال حاضر امکان دریافت تحلیل وجود ندارد. لطفاً کمی بعد دوباره تلاش کنید.';

    await sendTelegramMessage(chatId, analysis);
    return res.status(200).json({ ok: true });
  } catch (error) {
    console.error('Error:', error);
    return res.status(200).json({ ok: true });
  }
}
