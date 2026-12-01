# Exchange keys stay in the user's encrypted file, and the browser signs each request

Read-only exchange keys (for example a Coinbase "view" key) are saved only inside the encrypted `.iFolio` file. When the user presses Sync, the browser signs each request with the key and sends it through the Cloudflare Worker. The Worker only passes the request on. It keeps no key, no token and no response.

**Why.** iFolio is privacy-first: no user data touches a server. A Worker that held keys would need its own store of secrets for every user, and a leak there would expose every user. A Coinbase signed token lasts about 2 minutes, so the browser can sign each request when needed, and the Worker needs no secret.

**Considered options.**

- Keys held by the Worker (KV or secrets): rejected. It breaks the privacy rule and makes the Worker a high-value target.
- Calling the exchange directly from the browser: rejected. The exchange API does not allow browser (CORS) calls, so the Worker is needed as a pass-through.
- Aggregators that need a server-side secret (Plaid): rejected for the same reason as the first option.

**Consequences.**

- A user who loses the passphrase also loses the keys. The user must create new keys.
- Sync works only while the file is unlocked.
- The Worker must stay a stateless pass-through: it must not log request headers or bodies.
