import { sendNotification } from 'web-push';

// Only real browser push services. Otherwise a saved "subscription" could make
// the server send requests to any address it can reach.
const PUSH_HOSTS = /(^|\.)(fcm\.googleapis\.com|push\.apple\.com|push\.services\.mozilla\.com|notify\.windows\.com)$/;

export function isPushEndpoint(endpoint) {
  try {
    const url = new URL(endpoint);
    return url.protocol === 'https:' && !url.port && PUSH_HOSTS.test(url.hostname);
  } catch {
    return false;
  }
}

const TYPES = { call: 'Call waiter', bill: 'Bill requested', menu: 'Menu viewed' };

// What a phone shows for an event, or null if the event needs no notification.
function notification({ type, data }) {
  if (type === 'ticket.created') {
    return { title: data.tableLabel, body: TYPES[data.type], tag: `ticket-${data.id}` };
  }
  if (type === 'message.created' && data.sender === 'guest') {
    return { title: data.tableLabel, body: data.body.slice(0, 120), tag: `chat-${data.tableId}` };
  }
  return null;
}

// Without VAPID keys push is simply switched off.
export function createPush(data, { vapid, send = sendNotification, log }) {
  const enabled = Boolean(vapid?.publicKey && vapid?.privateKey && vapid?.subject);

  async function deliver(restaurantId, subscription, payload) {
    const { id, endpoint, p256dh, auth } = subscription;
    try {
      await send({ endpoint, keys: { p256dh, auth } }, payload, {
        vapidDetails: vapid, TTL: 300, urgency: 'high', timeout: 10_000,
      });
    } catch (error) {
      // 404 and 410 mean the phone has unsubscribed for good.
      if (error.statusCode === 404 || error.statusCode === 410) data.removePushById(restaurantId, id);
      else log.warn({ statusCode: error.statusCode }, 'push failed');
    }
  }

  return {
    publicKey: enabled ? vapid.publicKey : null,
    // Returns at once for the caller: a slow push service must never delay a guest.
    notify(restaurantId, event) {
      const message = enabled && notification(event);
      if (!message) return Promise.resolve();
      const payload = JSON.stringify(message);
      return Promise.all(data.pushSubscriptions(restaurantId).map((s) => deliver(restaurantId, s, payload)))
        .catch((error) => log.error(error));
    },
  };
}
