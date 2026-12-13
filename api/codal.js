module.exports = async function handler(req, res) {
  const symbol = (req.query?.symbol || 'فولاد').trim();
  const url = `https://search.codal.ir/api/search/v2/q?Symbol=${encodeURIComponent(symbol)}&PageNumber=1`;

  try {
    const response = await fetch(url, {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        Accept: 'application/json, text/plain, */*',
        Referer: 'https://www.codal.ir/',
      },
      signal: AbortSignal.timeout(7000),
    });

    const rawText = await response.text();

    if (!response.ok) {
      return res.status(response.status).json({
        ok: false,
        status: response.status,
        message: 'کدال به درخواست ورسل خطا داد (احتمالاً بلاک یا محدودیت IP)',
        preview: rawText.slice(0, 300),
      });
    }

    const data = JSON.parse(rawText);
    const letters = (data.Letters || []).slice(0, 3).map((item) => ({
      title: item.Title,
      publishDate: item.PublishDateTime,
      url: item.Url ? `https://www.codal.ir${item.Url}` : null,
    }));

    return res.status(200).json({
      ok: true,
      symbol,
      totalFound: data.Total || 0,
      sampleLetters: letters,
    });
  } catch (error) {
    return res.status(500).json({
      ok: false,
      message: 'عدم اتصال به کدال (Timeout یا خطای شبکه)',
      error: error.message,
    });
  }
};
