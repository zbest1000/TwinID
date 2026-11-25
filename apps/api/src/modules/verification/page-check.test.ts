import { describe, expect, it } from 'vitest';
import { classifyPage, htmlToText, type FetchedPage } from './page-check.js';

const ids = [
  { type: 'email', value: 'dana@example.com' },
  { type: 'phone', value: '+15125550199' },
  { type: 'name', value: 'Dana Rivera' },
];
const page = (over: Partial<FetchedPage>): FetchedPage => ({
  status: 200,
  contentType: 'text/html; charset=utf-8',
  body: '<html><body><h1>People directory</h1><p>Nothing to see here, just a long listing page.</p></body></html>',
  truncated: false,
  ...over,
});
const ctx = (over: Partial<Parameters<typeof classifyPage>[1]> = {}) => ({
  identifiers: ids,
  snippet: null,
  wasRemoved: false,
  hasBaseline: false,
  ...over,
});

describe('classifyPage', () => {
  it('404 / 410 → verified_removed (http_gone)', () => {
    for (const status of [404, 410]) {
      const r = classifyPage(page({ status, body: '' }), ctx());
      expect(r).toMatchObject({ status: 'verified_removed', reason: 'http_gone', httpStatus: status });
    }
  });

  it('details on the page → still_present, or reappeared if it had been removed', () => {
    const body = '<p>Dana Rivera, age 41 — (512) 555-0199</p>';
    expect(classifyPage(page({ body }), ctx())).toMatchObject({
      status: 'still_present',
      identifyingTextPresent: true,
      reason: 'details_present',
    });
    expect(classifyPage(page({ body }), ctx({ wasRemoved: true })).status).toBe('reappeared');
  });

  it('finds a phone stored as E.164 when the page shows a formatted US number', () => {
    const r = classifyPage(page({ body: 'Call 512-555-0199' }), ctx({ identifiers: [ids[1]!] }));
    expect(r.status).toBe('still_present');
  });

  it('finds details hidden in attributes or split by markup / entities', () => {
    expect(classifyPage(page({ body: '<a href="mailto:dana@example.com">email</a>' }), ctx()).status).toBe(
      'still_present',
    );
    expect(classifyPage(page({ body: '<b>Dana</b> <i>Rivera</i>' }), ctx()).status).toBe('still_present');
    expect(classifyPage(page({ body: 'dana&#64;example.com' }), ctx()).status).toBe('still_present');
  });

  it('does not treat a substring as the user (no "dan" in "danger")', () => {
    const r = classifyPage(page({ body: 'Danae Riverados — xdana@example.com.au' }), ctx({ hasBaseline: true }));
    expect(r.status).toBe('verified_removed');
  });

  it('details absent WITHOUT a baseline → unverifiable, never verified_removed', () => {
    expect(classifyPage(page({}), ctx())).toMatchObject({
      status: 'unverifiable',
      reason: 'no_baseline',
      identifyingTextPresent: false,
    });
  });

  it('details absent after we previously saw them → verified_removed', () => {
    expect(classifyPage(page({}), ctx({ hasBaseline: true }))).toMatchObject({
      status: 'verified_removed',
      reason: 'details_absent_after_baseline',
    });
  });

  it('a recorded removal that is still absent stays verified_removed', () => {
    expect(classifyPage(page({}), ctx({ wasRemoved: true }))).toMatchObject({
      status: 'verified_removed',
      reason: 'still_absent',
    });
  });

  it('bot challenges, truncated bodies and non-HTML never count as removal, even with a baseline', () => {
    const b = ctx({ hasBaseline: true, wasRemoved: true });
    expect(classifyPage(page({ body: '<title>Just a moment...</title> Checking your browser' }), b).reason).toBe(
      'bot_challenge',
    );
    expect(classifyPage(page({ body: 'Please complete the CAPTCHA to continue' }), b).status).toBe('unverifiable');
    expect(classifyPage(page({ truncated: true }), b).reason).toBe('truncated');
    expect(classifyPage(page({ contentType: 'application/pdf' }), b).reason).toBe('not_html');
  });

  it('redirects and error statuses → unverifiable', () => {
    expect(classifyPage(page({ status: 302 }), ctx({ hasBaseline: true })).reason).toBe('redirect');
    for (const status of [401, 403, 429, 500, 503]) {
      expect(classifyPage(page({ status }), ctx({ hasBaseline: true }))).toMatchObject({
        status: 'unverifiable',
        reason: 'http_error',
      });
    }
  });

  it('nothing identifying to look for → unverifiable', () => {
    expect(classifyPage(page({}), ctx({ identifiers: [], hasBaseline: true })).reason).toBe('no_identifiers');
  });
});

describe('htmlToText', () => {
  it('drops scripts/styles and tags, decodes entities', () => {
    expect(htmlToText('<style>a{}</style><script>var x="Dana Rivera"</script><p>A &amp; B&nbsp;&#x40;</p>').trim()).toBe(
      'A & B @',
    );
  });
});
