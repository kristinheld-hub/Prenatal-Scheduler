const crypto = require('crypto');

// Test definitions — start week is when the reminder fires (7 days before this date)
const TESTS = [
  { id: 'carrier',  name: 'Carrier Screening',                  startWeek: 0,          mergeTag: 'CARRIER_D' },
  { id: 'nipt',     name: 'NIPT',                               startWeek: 10,         mergeTag: 'NIPT_D'    },
  { id: 'nt',       name: 'Nuchal Translucency Ultrasound',     startWeek: 12,         mergeTag: 'NT_D'      },
  { id: 'msafp',    name: 'Maternal-Serum AFP',                 startWeek: 15,         mergeTag: 'MSAFP_D'   },
  { id: 'anatomy',  name: 'Anatomy Ultrasound',                 startWeek: 20,         mergeTag: 'ANATOMY_D' },
  { id: 'glt',      name: 'Glucose Load Test',                  startWeek: 24,         mergeTag: 'GLT_D'     },
  { id: 'gbs',      name: 'Group Beta Strep Screen',            startWeek: 35,         mergeTag: 'GBS_D'     },
];

// Returns date as MM/DD/YYYY (Mailchimp date merge field format)
function dateFromLmpWeeks(lmp, weeks) {
  const d = new Date(lmp.getTime() + weeks * 7 * 24 * 60 * 60 * 1000);
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const yyyy = d.getFullYear();
  return `${mm}/${dd}/${yyyy}`;
}

module.exports = async function handler(req, res) {
  // CORS — allow embedding on any domain
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  const { email, edd } = req.body || {};

  if (!email || !edd) {
    return res.status(400).json({ error: 'Email and due date are required.' });
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return res.status(400).json({ error: 'Please enter a valid email address.' });
  }

  // Calculate LMP (EDD − 280 days)
  const eddDate = new Date(edd + 'T12:00:00Z');
  if (isNaN(eddDate)) return res.status(400).json({ error: 'Invalid due date.' });
  const lmp = new Date(eddDate.getTime() - 280 * 24 * 60 * 60 * 1000);

  // Build Mailchimp merge fields — one date field per test window start
  const mergeFields = {
    EDD: dateFromLmpWeeks(lmp, 40), // EDD itself (40 weeks from LMP)
  };
  TESTS.forEach(t => {
    mergeFields[t.mergeTag] = dateFromLmpWeeks(lmp, t.startWeek);
  });

  // Mailchimp API — subscriber hash is MD5 of lowercase email
  const emailHash = crypto.createHash('md5').update(email.toLowerCase()).digest('hex');
  const apiKey    = process.env.MAILCHIMP_API_KEY;
  const listId    = process.env.MAILCHIMP_LIST_ID;
  const server    = process.env.MAILCHIMP_SERVER_PREFIX; // e.g. "us1"

  if (!apiKey || !listId || !server) {
    console.error('Missing Mailchimp environment variables');
    return res.status(500).json({ error: 'Server configuration error. Please contact the office.' });
  }

  const mcUrl = `https://${server}.api.mailchimp.com/3.0/lists/${listId}/members/${emailHash}`;

  try {
    const mcRes = await fetch(mcUrl, {
      method: 'PUT', // PUT upserts — adds new or updates existing subscriber
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        email_address: email,
        status_if_new: 'subscribed',
        merge_fields: mergeFields,
      }),
    });

    const mcData = await mcRes.json();

    if (!mcRes.ok) {
      console.error('Mailchimp error:', mcData);
      // Handle "fake or invalid" email gracefully
      if (mcData.title === 'Invalid Resource') {
        return res.status(400).json({ error: 'That email address doesn\'t appear to be valid. Please double-check it.' });
      }
      return res.status(500).json({ error: 'Could not sign you up. Please try again or contact the office.' });
    }

    return res.status(200).json({ success: true });

  } catch (err) {
    console.error('Fetch error:', err);
    return res.status(500).json({ error: 'A network error occurred. Please try again.' });
  }
};
