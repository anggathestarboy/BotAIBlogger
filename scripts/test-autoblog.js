import assert from 'node:assert/strict';
import { titleSimilarity } from '../src/services/autoblog.js';
import { parseFeed, stripTags } from '../src/services/research.js';
import { getWibNow, dailyRandomSlot, isWithinAutoblogWindow } from '../src/utils/time.js';

// Time helpers
const wib = getWibNow(new Date('2026-12-31T05:15:00Z'));
assert.equal(wib.date, '2026-12-31');
assert.equal(wib.hour, 12);
assert.equal(wib.minute, 15);
assert.equal(isWithinAutoblogWindow(wib), true);
assert.equal(isWithinAutoblogWindow(getWibNow(new Date('2026-12-31T04:59:00Z'))), false);
assert.equal(isWithinAutoblogWindow(getWibNow(new Date('2026-12-31T08:00:00Z'))), false);
const slot = dailyRandomSlot('2026-12-31', 'secret');
assert.equal(slot, dailyRandomSlot('2026-12-31', 'secret'));
assert.ok(slot >= 720 && slot < 900);

// Similarity
assert.ok(titleSimilarity('Apakah programmer masih relevan di zaman AI', 'Apakah programmer masih relevan di era AI') > 0.6);
assert.ok(titleSimilarity('Misteri gua bawah laut', 'Cara membuat roti sourdough') < 0.3);

// RSS parsing
const xml = `<?xml version="1.0"?><rss><channel><item>
  <title><![CDATA[<b>Judul &amp; Berita</b>]]></title>
  <link>https://example.com/artikel</link>
  <description><![CDATA[<p>Ringkasan &quot;menarik&quot;</p>]]></description>
</item></channel></rss>`;
const parsed = parseFeed(xml);
assert.equal(parsed.length, 1);
assert.equal(parsed[0].title, 'Judul & Berita');
assert.equal(parsed[0].url, 'https://example.com/artikel');
assert.equal(parsed[0].snippet, 'Ringkasan "menarik"');
assert.equal(stripTags('<p>a &amp; b</p>'), 'a & b');

console.log('autoblog self-check OK');
