// Streams a song round's preview clip through our own URL so the phone never sees the track
// name or the artist. The clip's embedded metadata (iTunes ilst / ID3) is neutralised on the way
// out: the mp4 "udta" atom is renamed to "free" and zeroed, which keeps every byte offset intact.
const URL_ = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const TOK = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
const key = (c) => 'ttb:room:' + c;
async function r(cmd) {
  const res = await fetch(URL_, { method: 'POST', headers: { Authorization: 'Bearer ' + TOK, 'Content-Type': 'application/json' }, body: JSON.stringify(cmd) });
  const j = await res.json();
  if (j.error) throw new Error(j.error);
  return j.result;
}
function stripMp4(buf) {
  const walk = (start, end) => {
    const out = [];
    let p = start;
    while (p + 8 <= end) {
      const size = buf.readUInt32BE(p);
      const type = buf.toString('latin1', p + 4, p + 8);
      if (size < 8 || p + size > end) break;
      out.push({ off: p, size, type });
      p += size;
    }
    return out;
  };
  const top = walk(0, buf.length);
  const moov = top.find((b) => b.type === 'moov');
  if (!moov) return buf;
  for (const child of walk(moov.off + 8, moov.off + moov.size)) {
    if (child.type === 'udta') {
      buf.write('free', child.off + 4, 'latin1');
      buf.fill(0, child.off + 8, child.off + child.size);
    }
  }
  return buf;
}
function stripId3(buf) {
  if (buf.toString('latin1', 0, 3) !== 'ID3') return buf;
  const size = ((buf[6] & 0x7f) << 21) | ((buf[7] & 0x7f) << 14) | ((buf[8] & 0x7f) << 7) | (buf[9] & 0x7f);
  const total = 10 + size + (buf[5] & 0x10 ? 10 : 0);
  return buf.subarray(total);
}
module.exports = async (req, res) => {
  try {
    const code = String((req.query && req.query.c) || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);
    const i = parseInt((req.query && req.query.i) || '-1', 10);
    if (code.length !== 4 || !(i >= 0)) return res.status(400).end();
    const raw = await r(['GET', key(code)]);
    if (!raw) return res.status(404).end();
    const s = JSON.parse(raw);
    const song = s && s.mode === 'song' && s.cur && s.cur.song;
    if (!song || !song.u || s.i !== i) return res.status(404).end();
    const up = await fetch(song.u);
    if (!up.ok) return res.status(502).end();
    let body = Buffer.from(await up.arrayBuffer());
    body = body.toString('latin1', 4, 8) === 'ftyp' ? stripMp4(body) : stripId3(body);
    res.setHeader('Content-Type', 'audio/mp4');
    res.setHeader('Content-Length', String(body.length));
    res.setHeader('Accept-Ranges', 'none');
    res.setHeader('Cache-Control', 'public, max-age=3600, s-maxage=86400');
    res.setHeader('Content-Disposition', 'inline');
    return res.status(200).end(body);
  } catch (e) {
    return res.status(500).end();
  }
};
