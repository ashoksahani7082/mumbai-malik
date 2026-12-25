async function redisCommand(command) {
  const url = process.env.KV_REST_API_URL;
  const token = process.env.KV_REST_API_TOKEN;
  if (!url || !token) throw new Error("Redis environment variables are not configured");
  const response = await fetch(url, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify(command)
  });
  const data = await response.json();
  if (!response.ok || data.error) throw new Error(data.error || "Redis command failed");
  return data.result;
}

async function getAttribution(inviteLink) {
  if (!inviteLink) return null;
  const raw = await redisCommand(["GET", `invite:${inviteLink}`]);
  if (!raw) return null;
  try { return JSON.parse(raw); } catch { return null; }
}

async function sendSubscribe(attribution, request) {
  const pixelId = process.env.META_PIXEL_ID || "1170945385299518";
  const accessToken = process.env.META_CAPI_ACCESS_TOKEN;
  const apiVersion = process.env.META_GRAPH_API_VERSION || "v24.0";
  if (!accessToken) throw new Error("META_CAPI_ACCESS_TOKEN is not configured");

  const clickId = attribution.click_id;
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(clickId));
  const externalId = Array.from(new Uint8Array(digest)).map(b => b.toString(16).padStart(2, "0")).join("");
  const userData = { external_id: externalId };
  if (attribution.fbp) userData.fbp = attribution.fbp;
  if (attribution.fbc) userData.fbc = attribution.fbc;
  if (attribution.user_agent) userData.client_user_agent = attribution.user_agent;

  const event = {
    event_name: "Subscribe",
    event_time: request.date || Math.floor(Date.now() / 1000),
    event_id: `subscriber_${clickId}`,
    action_source: "website",
    user_data: userData
  };
  if (attribution.landing_url) event.event_source_url = attribution.landing_url;

  const payload = { data: [event] };
  if (process.env.META_TEST_EVENT_CODE) payload.test_event_code = process.env.META_TEST_EVENT_CODE;
  const response = await fetch(`https://graph.facebook.com/${apiVersion}/${pixelId}/events?access_token=${encodeURIComponent(accessToken)}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload)
  });
  const data = await response.json();
  if (!response.ok || data.error) throw new Error(data.error?.message || "Meta CAPI request failed");
  return data;
}

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ ok: false, error: "Method not allowed" });
  const expectedSecret = process.env.TELEGRAM_WEBHOOK_SECRET;
  if (!expectedSecret || req.headers["x-telegram-bot-api-secret-token"] !== expectedSecret) {
    return res.status(401).json({ ok: false, error: "Unauthorized webhook" });
  }

  try {
    const update = req.body || {};
    if (update.chat_join_request) {
      const request = update.chat_join_request;
      const inviteLink = request.invite_link?.invite_link || null;
      const attribution = await getAttribution(inviteLink);
      const userId = request.from?.id || null;
      const chatId = request.chat?.id || null;

      const subscriber = {
        telegram_user_id: userId,
        telegram_username: request.from?.username || null,
        chat_id: chatId,
        join_request_at: request.date ? new Date(request.date * 1000).toISOString() : new Date().toISOString(),
        invite_link: inviteLink,
        click_id: attribution?.click_id || null,
        source: attribution?.source || null,
        campaign: attribution?.campaign || null,
        medium: attribution?.medium || null,
        content: attribution?.content || null,
        term: attribution?.term || null
      };
      await redisCommand(["SET", `subscriber:pending:${chatId || "unknown"}:${userId || "unknown"}`, JSON.stringify(subscriber), "EX", 60 * 60 * 24 * 90]);

      if (attribution?.click_id) {
        try {
          const result = await sendSubscribe(attribution, request);
          console.log("Meta CAPI Subscribe sent", { event_id: `subscriber_${attribution.click_id}`, events_received: result.events_received ?? null });
        } catch (error) {
          console.error("Meta CAPI Subscribe failed:", error.message);
        }
      } else {
        console.log("Meta CAPI Subscribe skipped: no click attribution", { chat_id: chatId, user_id: userId, invite_link_present: Boolean(inviteLink) });
      }
    }
    return res.status(200).json({ ok: true });
  } catch (error) {
    console.error("Mumbai Malik Telegram webhook error:", error);
    return res.status(500).json({ ok: false, error: "Webhook processing failed" });
  }
}
