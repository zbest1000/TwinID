import { describe, expect, it } from 'vitest';
import { GuardrailViolation } from '../../shared/guardrails.js';
import { renderAlertEmail, safeCopy } from './alert-email.js';

describe('renderAlertEmail', () => {
  it('batches every alert from a run into ONE message', () => {
    const msg = renderAlertEmail(
      'me@example.com',
      [
        { title: '3 new exposures found', message: 'Review them to decide what to do next.' },
        { title: 'A listing you removed is back on spokeo.com', message: null },
      ],
      'https://app.twinid.example/',
    );
    expect(msg.to).toBe('me@example.com');
    expect(msg.subject).toBe('TwinID alert: 2 new alerts');
    expect(msg.text).toContain('1. 3 new exposures found');
    expect(msg.text).toContain('2. A listing you removed is back on spokeo.com');
    expect(msg.text).toContain('https://app.twinid.example/app/alerts');
    expect(msg.html.match(/<li>/g)).toHaveLength(2);
  });

  it('uses the alert title as the subject for a single alert', () => {
    const msg = renderAlertEmail('me@example.com', [{ title: '1 new exposure found', message: null }], 'http://localhost:3000');
    expect(msg.subject).toBe('TwinID alert: 1 new exposure found');
  });

  it('escapes HTML in alert copy', () => {
    const msg = renderAlertEmail('me@example.com', [{ title: '<script>x</script>', message: 'a & b' }], 'http://localhost:3000');
    expect(msg.html).not.toContain('<script>');
    expect(msg.html).toContain('&lt;script&gt;');
    expect(msg.html).toContain('a &amp; b');
  });

  it('refuses copy that promises removal (§3 guardrail)', () => {
    expect(() =>
      renderAlertEmail('me@example.com', [{ title: 'Guaranteed removal of your listing', message: null }], 'http://localhost:3000'),
    ).toThrow(GuardrailViolation);
  });

  it('its own boilerplate never promises removal', () => {
    const msg = renderAlertEmail('me@example.com', [{ title: 'x', message: 'y' }], 'http://localhost:3000');
    expect(`${msg.subject}\n${msg.text}\n${msg.html}`.toLowerCase()).not.toMatch(/guarantee|erase|delete everything/);
  });

  it('requires at least one alert', () => {
    expect(() => renderAlertEmail('me@example.com', [], 'http://localhost:3000')).toThrow();
  });
});

describe('safeCopy', () => {
  it('passes clean copy through and swaps guardrail-tripping copy for the fallback', () => {
    expect(safeCopy('A listing is back: John Doe | Spokeo', 'fallback')).toBe('A listing is back: John Doe | Spokeo');
    expect(safeCopy('A listing is back: Guaranteed Removal Co.', 'A listing is back')).toBe('A listing is back');
  });

  it('never returns a fallback that itself trips the guardrail', () => {
    expect(() => safeCopy('guaranteed removal', 'we will erase you')).toThrow(GuardrailViolation);
  });
});
