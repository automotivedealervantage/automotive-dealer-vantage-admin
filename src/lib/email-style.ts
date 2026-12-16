/**
 * Styles of every outgoing email, shared by the sent message and its preview.
 * Everything important is inline. Never hide text in an email (display:none and
 * similar): spam filters treat hidden text as a sign of a dangerous message. On
 * a phone the table therefore stays a table, scrolled sideways in its own box.
 */
export const EMAIL_FONT = "font-family:'Segoe UI',Roboto,'Helvetica Neue',Helvetica,Arial,sans-serif;";

export const EMAIL_CSS = `
.em{-webkit-text-size-adjust:100%;text-size-adjust:100%}
@media only screen and (max-width:640px){
.em-t th,.em-t td{padding:6px!important;font-size:12px!important}
}`;

/** Full HTML document around the email body, so phones show it at its real size. */
export function emailDocument(body: string): string {
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="x-apple-disable-message-reformatting"><style>${EMAIL_CSS}</style></head><body style="margin:0;padding:12px;background:#ffffff">${body}</body></html>`;
}
