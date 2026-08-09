import { describe, expect, it } from 'vitest';
import { parseHoleheOutput } from './holehe.js';

// A trimmed capture of real `holehe test@gmail.com --only-used --no-color` output,
// including the progress-bar noise, header banner, and author-credit footer that the
// parser must ignore.
const SAMPLE = `
 33%|###3      | 40/121 [00:00<00:01, 79.42it/s]100%|##########| 121/121 [00:10<00:00, 11.19it/s]
********************
   test@gmail.com
********************
[+] eventbrite.com
[+] flickr.com
[+] lastpass.com
[+] office365.com
[+] twitter.com
[+] xnxx.com

[+] Email used, [-] Email not used, [x] Rate limit
121 websites checked in 10.85 seconds
Twitter : @palenath
Github : https://github.com/megadose/holehe
`;

describe('parseHoleheOutput', () => {
  it('extracts only the [+] registration hosts', () => {
    const hits = parseHoleheOutput(SAMPLE);
    const sites = hits.map((h) => h.site);
    expect(sites).toEqual([
      'eventbrite.com',
      'flickr.com',
      'lastpass.com',
      'office365.com',
      'twitter.com',
      'xnxx.com',
    ]);
  });

  it('ignores the legend line "[+] Email used" (no dotted host)', () => {
    const hits = parseHoleheOutput(SAMPLE);
    expect(hits.some((h) => h.site.includes('email used'))).toBe(false);
  });

  it('attaches a category when known and a reference URL always', () => {
    const hits = parseHoleheOutput(SAMPLE);
    const twitter = hits.find((h) => h.site === 'twitter.com');
    expect(twitter).toMatchObject({ category: 'social', url: 'https://twitter.com' });
  });

  it('dedupes and strips ANSI colour codes', () => {
    const hits = parseHoleheOutput('[92m[+][0m github.com\n[+] github.com\n');
    expect(hits).toEqual([{ site: 'github.com', category: 'dev', url: 'https://github.com' }]);
  });

  it('returns [] when nothing is registered', () => {
    expect(parseHoleheOutput('no hits here\n[-] example.com\n')).toEqual([]);
  });
});
