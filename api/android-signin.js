// Vercel serverless function: POST /api/android-signin
// The Android app calls this after a sign-in, with the account's Firebase ID token. Firebase says whose token
// it is, and that email's Loops contact gets androidInstalledAt: the date the "installed the Android app" goal
// on the Android beta invites looks for. Only for people already on the list: signing in to the app isn't
// consent to marketing email, so nobody new is added here.
// Needs env var LOOPS_API_KEY (Vercel > Project > Settings > Environment Variables).

const FIREBASE_API_KEY = 'AIzaSyC6B7rqq7ACJllABmPD8K6dEmYl2B3X3uY'; // the app's public web key (src/lib/firebase.ts)

function loops(method, path, body) {
  return fetch(`https://app.loops.so/api/v1/${path}`, {
    method,
    headers: { Authorization: `Bearer ${process.env.LOOPS_API_KEY}`, 'Content-Type': 'application/json' },
    body: body && JSON.stringify(body),
  });
}

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ ok: false, error: 'method_not_allowed' });
  }
  if (!process.env.LOOPS_API_KEY) return res.status(500).json({ ok: false, error: 'not_configured' });

  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = {}; } }
  const idToken = String((body || {}).idToken || '');
  if (!idToken || idToken.length > 4096) return res.status(400).json({ ok: false, error: 'invalid_token' });

  try {
    // The email comes from Firebase, not from the request, so a caller can only mark their own address.
    const who = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${FIREBASE_API_KEY}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken }),
    });
    if (!who.ok) return res.status(401).json({ ok: false, error: 'invalid_token' });
    const email = String(((await who.json()).users || [])[0]?.email || '').trim().toLowerCase();
    // An account with no email (Apple can hide it) has no contact to mark.
    if (!email) return res.status(200).json({ ok: true });

    const f = await loops('GET', `contacts/find?email=${encodeURIComponent(email)}`);
    if (!f.ok) {
      console.error('Loops find error', f.status, await f.text());
      return res.status(502).json({ ok: false, error: 'upstream' });
    }
    const contact = (await f.json())[0];
    // Not on the list, or marked by an earlier sign-in: the first date stays.
    if (!contact || contact.androidInstalledAt) return res.status(200).json({ ok: true });

    const u = await loops('PUT', 'contacts/update', { email, androidInstalledAt: new Date().toISOString() });
    if (!u.ok) {
      console.error('Loops mark error', u.status, await u.text());
      return res.status(502).json({ ok: false, error: 'upstream' });
    }
    return res.status(200).json({ ok: true });
  } catch (err) {
    console.error('android-signin failed', err);
    return res.status(502).json({ ok: false, error: 'upstream' });
  }
};
