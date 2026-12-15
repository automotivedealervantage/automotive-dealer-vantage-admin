/**
 * Styles of every outgoing email, shared by the sent message and its preview.
 * Everything needed on a computer is inline; these rules only add the phone
 * layout, where each table row becomes a card. Mail apps that ignore them
 * still show the table, scrolled sideways inside the message.
 */
export const EMAIL_FONT = "font-family:'Segoe UI',Roboto,'Helvetica Neue',Helvetica,Arial,sans-serif;";

export const EMAIL_CSS = `
.em{-webkit-text-size-adjust:100%;text-size-adjust:100%}
@media only screen and (max-width:640px){
.em-t,.em-t tbody{display:block!important;width:100%!important}
.em-t thead,.em-t .em-no,.em-t .em-empty{display:none!important}
.em-t tr{display:block!important;margin:0 0 10px!important;padding:8px 4px!important;border:1px solid #cbd3dd!important;border-radius:8px!important;font-size:0!important}
.em-t td{display:inline-block!important;box-sizing:border-box!important;width:50%!important;padding:5px 8px!important;border:0!important;text-align:left!important;vertical-align:top!important;font-size:13px!important}
.em-t td.em-key{width:100%!important;font-size:15px!important;font-weight:600!important}
.em-t .em-l{display:block!important;font-size:11px!important;font-weight:400!important;color:#5b6675!important}
}`;

/** Full HTML document around the email body, so phones show it at its real size. */
export function emailDocument(body: string): string {
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="x-apple-disable-message-reformatting"><style>${EMAIL_CSS}</style></head><body style="margin:0;padding:12px;background:#ffffff">${body}</body></html>`;
}
