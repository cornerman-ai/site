// Vercel serverless function behind the bio links (/ib, /tb, ...) and the creators' links (/stas, ...);
// vercel.json rewrites them here. Counts the click in PostHog (event "bio link click"), then sends Android to the waitlist and everyone else to the
// App Store, as an Apple campaign link. The App Store opens without any page of ours, so this is the only place an
// iPhone click can be counted. The count is sent after the redirect, so a slow or failing PostHog never holds anyone up.

const { waitUntil } = require('@vercel/functions');

const PLATFORMS = { i: 'instagram', t: 'tiktok', y: 'youtube', f: 'facebook' };
const STYLES = { d: '2d-explainer', b: 'boxmaxxing', s: 'saad', v: 'saad-variation', a: 'breakdowns', r: 'saad-variation-reels' };
// Creators with their own link (also in vercel.json's rewrites)
const CREATORS = ['stas', 'ross'];
// Link previews and crawlers (Facebook, Slack, WhatsApp, Google...) get the redirect but aren't clicks
const BOT_RE = /bot|crawl|spider|preview|facebookexternalhit|facebookcatalog|meta-external|whatsapp\/|curl|python|headless/i;

function count(req, link, device, utm) {
  return fetch('https://eu.i.posthog.com/i/v0/e/', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      api_key: 'phc_sx3QCxV9Jo7g6N9oX5ebqYkHBcyyRdnq9z9W5XwCMcXq', // the project's public token, as in waitlist/index.html
      event: 'bio link click',
      distinct_id: crypto.randomUUID(), // nothing about the visitor: every click stands alone
      properties: {
        link,
        device,
        ...utm,
        $host: req.headers.host,
        $process_person_profile: false,
        $geoip_disable: true, // the address PostHog sees is our server's
      },
    }),
    signal: AbortSignal.timeout(5000),
  }).then(
    (r) => { if (!r.ok) console.error('PostHog error', r.status); },
    (err) => console.error('PostHog failed', err),
  );
}

module.exports = function handler(req, res) {
  const { bio, creator, ...query } = req.query;
  let link, utm;
  if (creator) {
    // One link per creator (/stas), for their bio, Stories and ManyChat DMs; Apple campaign creator_<name>
    const name = String(creator).toLowerCase();
    if (!CREATORS.includes(name)) return res.status(404).send('Not found');
    link = `/${name}`;
    utm = { utm_source: 'creator', utm_medium: 'creator', utm_campaign: name };
  } else {
    const code = String(bio);
    const source = PLATFORMS[code[0]];
    const campaign = STYLES[code[1]];
    if (code.length !== 2 || !source || !campaign) return res.status(404).send('Not found');
    link = `/${code}`;
    utm = { utm_source: source, utm_medium: 'bio', utm_campaign: campaign };
  }

  const ua = req.headers['user-agent'] || '';
  const device = /Android/.test(ua) ? 'android' : /iPhone|iPad|iPod/.test(ua) ? 'iphone' : 'other';

  // What the app added to the link (e.g. fbclid) is passed on; our own tags win
  const params = new URLSearchParams(query);
  const tags = device === 'android'
    ? utm
    : { pt: '128710852', ct: `${utm.utm_source}_${utm.utm_campaign}`, mt: '8' };
  for (const [k, v] of Object.entries(tags)) params.set(k, v);
  const page = device === 'android' ? '/waitlist' : 'https://apps.apple.com/app/apple-store/id6815962201';

  if (req.method === 'GET' && ua && !BOT_RE.test(ua)) waitUntil(count(req, link, device, utm));

  res.setHeader('Cache-Control', 'no-store'); // or a phone could skip us, and the count, the next time
  return res.redirect(302, `${page}?${params}`);
};
