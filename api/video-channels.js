// The public channel list has no CORS headers. Expose only the availability flag,
// never channel names, credentials or the caller's headers.
export default async function handler(req, res) {
  if (req.method !== 'GET') return res.status(405).end();
  try {
    const response = await fetch('https://cloudflare-imgbed-bnw.pages.dev/api/channels', {
      signal:AbortSignal.timeout(4000), redirect:'error', headers:{'User-Agent':'MenteaWeb/1.0'}
    });
    if (!response.ok) throw new Error();
    const data = await response.json();
    if (!Array.isArray(data.telegram)) throw new Error();
    res.setHeader('Cache-Control','public, max-age=30, s-maxage=60');
    return res.status(200).json({telegram:data.telegram.length > 0});
  } catch {
    res.setHeader('Cache-Control','no-store');
    return res.status(200).json({telegram:null});
  }
}
