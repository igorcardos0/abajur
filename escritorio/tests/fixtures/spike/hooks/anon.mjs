// Anonymization used for every artifact that leaves the raw folders: Windows user name -> "usuario", e-mails -> placeholder,
// user SIDs -> S-1-5-21-X-Y-Z-<rid>, machine name -> MAQUINA. Covers plain, JSON-escaped and forward-slash paths and the
// Claude project slug (C--Users-<user>-...).
const USER = process.env.USERNAME || 'igord';
const HOST = process.env.COMPUTERNAME || 'DESKTOP-ODVPI4P';
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const userRe = new RegExp(esc(USER), 'gi');
const hostRe = new RegExp(esc(HOST), 'gi');
const emailRe = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const sidRe = /S-1-5-21-\d+-\d+-\d+/g;

export function anonymize(text) {
  return String(text)
    .replace(emailRe, 'usuario@example.invalid')
    .replace(sidRe, 'S-1-5-21-X-Y-Z')
    .replace(hostRe, 'MAQUINA')
    .replace(userRe, 'usuario');
}
