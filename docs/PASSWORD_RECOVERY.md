# Dedicated password recovery
In the Supabase Auth Reset password email template use:

```html
<h2>Reset your Billy password</h2>
<p><a href="{{ .SiteURL }}/reset-password.html#type=recovery&amp;token_hash={{ .TokenHash }}">Choose a new password</a></p>
<p>If you did not request this, ignore this email.</p>
```
The token stays in the URL fragment (not in the HTTP request), is removed immediately, and is verified only when the user submits a new password. No existing browser session is adopted; no recovery session or password is persisted. Keep the Supabase Site URL set to https://billy-dpi.pages.dev (no trailing slash). No auth or database security setting needs weakening. Request a fresh email after template deployment.
