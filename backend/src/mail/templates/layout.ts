export function emailLayout(content: string): string {
  return `<!doctype html>
<html>
  <body style="margin:0;background:#f5f4f0;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#141414;">
    <table width="100%" cellpadding="0" cellspacing="0" style="background:#f5f4f0;padding:32px 0;">
      <tr>
        <td align="center">
          <table width="480" cellpadding="0" cellspacing="0" style="background:#ffffff;border:2px solid #141414;overflow:hidden;">
            <tr>
              <td style="padding:28px 32px;border-bottom:2px solid #141414;">
                <span style="font-size:22px;font-weight:700;letter-spacing:0.04em;color:#141414;">INK</span><span style="font-size:22px;font-weight:700;letter-spacing:0.04em;color:#e11d2e;">MARK</span>
              </td>
            </tr>
            <tr>
              <td style="padding:32px;">${content}</td>
            </tr>
            <tr>
              <td style="padding:20px 32px;border-top:2px solid #141414;font-size:12px;color:#666666;">
                You got this email because something happened on your Inkmark account.
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;
}

export function emailButton(label: string, href: string): string {
  return `<a href="${href}" style="display:inline-block;background:#b8ff00;color:#141414;text-decoration:none;font-weight:700;padding:12px 22px;border:2px solid #141414;font-size:14px;text-transform:uppercase;letter-spacing:0.06em;">${label}</a>`;
}
