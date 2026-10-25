import { describe, expect, it } from 'vitest';
import { renderSystemEmail } from './template';

describe('renderSystemEmail', () => {
  it('renders the same content as text and escaped HTML', () => {
    const mail = renderSystemEmail({
      subject: 'You are invited to Marsa',
      heading: 'Join Khaleej Cargo Services on Marsa',
      paragraphs: ['Faisal <script>alert(1)</script> invited you.'],
      action: { label: 'Set your password', url: 'https://app.example/invite/abc?x=1&y=2' },
    });
    expect(mail.subject).toBe('You are invited to Marsa');
    expect(mail.text).toContain('Set your password: https://app.example/invite/abc?x=1&y=2');
    expect(mail.html).not.toContain('<script>');
    expect(mail.html).toContain('&lt;script&gt;');
    expect(mail.html).toContain('href="https://app.example/invite/abc?x=1&amp;y=2"');
  });
});
