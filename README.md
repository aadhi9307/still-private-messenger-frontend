# Still — private messaging PWA frontend

A static HTML/CSS/JavaScript progressive web app shell designed for GitHub Pages and a backend hosted on a Samsung phone through Termux + Cloudflare Tunnel.

## Included

* Responsive premium dark interface
* PWA manifest and service worker for home-screen installation
* Backend URL + per-user access-key settings
* HTTPS health-check connection test
* No plaintext message sending or local message persistence

## Deploy to GitHub Pages

1. Create a GitHub repository, for example `private-messenger-frontend`.
2. Upload the contents of this folder to the repository root.
3. In repository Settings → Pages, choose deploy from the `main` branch and `/ (root)`.
4. Open the published HTTPS URL on the phone.
5. Use the browser menu → Add to Home screen / Install app.

For best PWA installation support, generate real 192×192 and 512×512 PNG icons and update the manifest. The included SVG is a vector fallback.

## Backend contract expected by this frontend

`GET /api/health`

* Requires `Authorization: Bearer <personal-user-token>`
* Returns JSON such as `{"ok":true}` on success.
* Must not expose secrets or sensitive operational details.

The actual WebSocket and message API are intentionally not implemented yet. When added, authenticate the WebSocket using a first-message authentication frame rather than putting tokens in the URL. The server must accept only ciphertext envelopes.

## Security notes

* Enter a distinct, revocable, least-privilege user/device token. Never enter a global server/admin API secret into a browser.
* The backend URL is saved in localStorage; the access token is kept only in sessionStorage for this starter. Session storage is still accessible to same-origin JavaScript and is not a substitute for protection against XSS or a compromised device.
* Do not serve the app or API over plain HTTP on public networks.
* The current composer is intentionally disabled. Do not enable it until a vetted browser-compatible E2EE client is integrated and tested.
* A successful health check proves connectivity only. It does not prove E2EE, identity verification, or production security.
* Service worker caches only static app-shell assets. It does not cache API responses or messages.

