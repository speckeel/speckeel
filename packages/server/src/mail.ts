import { createTransport } from 'nodemailer';
import type { Env } from './github.ts';

export type Mail = { to: string; subject: string; text: string; html: string };
/** Sends one email over the server's SMTP (SMTP_HOST, _PORT, _USER, _PASS, _FROM). Replaced in tests. */
export const mailer = {
  send: (env: Env, m: Mail) => createTransport({
    host: env.SMTP_HOST, port: Number(env.SMTP_PORT ?? 465), secure: Number(env.SMTP_PORT ?? 465) === 465,
    auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASS } : undefined,
  }).sendMail({ from: env.SMTP_FROM ?? `SpecKeel <${env.SMTP_USER}>`, ...m }) as Promise<unknown>,
};
export const canMail = (env: Env) => !!env.SMTP_HOST;

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** One branded email: a line of who and what, one big button, the link spelled out for clients that hide buttons. */
export function letter(o: { subject: string; lines: string[]; button: string; url: string; foot: string }): Omit<Mail, 'to'> {
  const html = `<!doctype html><html><body style="margin:0;background:#f6efe3;font-family:'Atkinson Hyperlegible Next',Verdana,sans-serif;color:#1b2f48">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="100%" style="max-width:520px;background:#fffaf2;border-radius:14px" cellpadding="0" cellspacing="0">
<tr><td style="background:#233d5d;border-radius:14px 14px 0 0;padding:18px 24px;color:#fbe9cf;font-size:20px;font-weight:800">SpecKeel</td></tr>
<tr><td style="padding:24px;font-size:17px;line-height:1.5">
${o.lines.map((l, i) => `<p style="margin:0 0 14px;${i === 0 ? 'font-size:20px;font-weight:700' : ''}">${esc(l)}</p>`).join('')}
<p style="margin:22px 0"><a href="${esc(o.url)}" style="display:inline-block;background:#233d5d;color:#fffaf2;text-decoration:none;font-weight:700;padding:14px 26px;border-radius:12px">${esc(o.button)}</a></p>
<p style="margin:0;font-size:13px;color:#5a6677">Button not working? Open this link: <a href="${esc(o.url)}" style="color:#22689f;word-break:break-all">${esc(o.url)}</a></p>
<p style="margin:14px 0 0;font-size:13px;color:#5a6677">${esc(o.foot)}</p>
</td></tr></table></td></tr></table></body></html>`;
  return { subject: o.subject, html, text: `${o.lines.join('\n\n')}\n\n${o.button}: ${o.url}\n\n${o.foot}` };
}

const DOES: Record<string, string> = {
  reader: 'You can read the approved spec and the map of how it fits together.',
  reviewer: 'AI agents write down how the app works as short cards. You approve them or send them back, one swipe each.',
  owner: 'You review cards and also manage the project: its settings, people and rules.',
};
const AS: Record<string, string> = { reader: 'read', reviewer: 'review', owner: 'co-own' };

export const inviteLetter = (o: { by: string; project: string; role: string; url: string }) => letter({
  subject: `${o.by} invited you to ${AS[o.role] ?? 'join'} ${o.project} on SpecKeel`,
  lines: [`${o.by} invited you to ${AS[o.role] ?? 'join'} ${o.project}`, DOES[o.role] ?? ''],
  button: 'Open the invite', url: o.url,
  foot: 'The link works once and expires in 7 days. No account needed: it signs you in with this email. Not expecting this? Ignore it.',
});

export const signInLetter = (url: string) => letter({
  subject: 'Your SpecKeel sign-in link',
  lines: ['Sign in to SpecKeel', 'Tap the button to sign in. The link works for 15 minutes.'],
  button: 'Sign in', url, foot: 'Did not ask for this? Ignore it; nobody can sign in without the link.',
});
