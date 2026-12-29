import assert from 'node:assert/strict';
import { test } from 'node:test';

import { parseFeed } from '../src/collect/rss.js';
import { plainTitle } from '../src/collect/sources/economy-news.js';
import { clipHtml, clipText, stripTags } from '../src/collect/text.js';
import { commentLines } from '../src/jobs-postings/hn-hiring.js';

// Cleaning of text from other sites (#118).

test('clipText never leaves half of an emoji, and drops what PostgreSQL cannot store', () => {
  assert.equal(clipText('ab😀cd', 3), 'ab');
  assert.equal(clipText('ab😀cd', 4), 'ab😀');
  assert.equal(clipText('a\ud83d b\udc00', 10), 'a\ufffd b\ufffd');
  assert.equal(clipText('a\0b', 10), 'ab');
  assert.equal(clipText('  two \n words ', 40), 'two words');
});

test('stripTags removes every closed tag and keeps a plain less-than sign', () => {
  assert.equal(stripTags('<b>bold</b> text'), 'bold text');
  assert.equal(stripTags('<<b>script>x'), 'script>x');
  assert.equal(stripTags('x < y'), 'x < y');
  assert.equal(clipHtml('one<br>two', 40), 'one two');
});

test('a 200,000 character title of "<" does not block the process', () => {
  const hostile = '<'.repeat(200_000);
  const started = performance.now();
  const [item] = parseFeed(
    `<rss><channel><item><title><![CDATA[${hostile}]]></title><link>https://a.example/x</link></item></channel></rss>`,
  );
  assert.equal(item.title.length, 300);
  assert.equal(plainTitle(hostile).length, 300);
  assert.equal(commentLines(hostile).length, 1);
  const took = performance.now() - started;
  // The old regex needed over 20 seconds for this.
  assert.ok(took < 2000, `took ${Math.round(took)} ms`);
});
