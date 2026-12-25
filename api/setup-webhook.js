export default async function handler(req, res) {
  if (req.method !== "GET") return res.status(405).json({ ok: false, error: "Method not allowed" });

  const setupSecret = process.env.WEBHOOK_SETUP_SECRET;
  if (!setupSecret || req.headers.authorization !== `Bearer ${setupSecret}`) {
    return res.status(401).json({ ok: false, error: "Unauthorized" });
  }

  const token = process.env.TELEGRAM_BOT_TOKEN;
  const webhookSecret = process.env.TELEGRAM_WEBHOOK_SECRET;
  if (!token || !webhookSecret) {
    return res.status(500).json({ ok: false, error: "Telegram bot or webhook secret is not configured" });
  }

  const baseUrl = (process.env.MUMBAI_MALIK_BASE_URL || "https://mumbai-malik-mu.vercel.app").replace(/\/$/, "");
  const webhookUrl = `${baseUrl}/api/telegram`;
  try {
    const response = await fetch(`https://api.telegram.org/bot${token}/setWebhook`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        url: webhookUrl,
        secret_token: webhookSecret,
        allowed_updates: ["chat_join_request"]
      })
    });
    const data = await response.json();
    return res.status(response.ok && data.ok ? 200 : 502).json({
      ok: Boolean(data.ok),
      description: data.description || null,
      webhook: webhookUrl
    });
  } catch (error) {
    console.error("Mumbai Malik webhook setup error:", error);
    return res.status(500).json({ ok: false, error: "Webhook setup failed" });
  }
}
