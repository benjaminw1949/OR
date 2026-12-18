import express from 'express';
import { createHash, randomBytes } from 'node:crypto';
import { mcpAuthRouter } from '@modelcontextprotocol/sdk/server/auth/router.js';
import { InvalidClientMetadataError, InvalidGrantError, InvalidTargetError, InvalidScopeError, InvalidRequestError, ServerError } from '@modelcontextprotocol/sdk/server/auth/errors.js';

const secret = () => randomBytes(32).toString('base64url');
const digest = value => createHash('sha256').update(value).digest('hex');
const escape = value => String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const SCOPE = 'or:mcp';
const ttl = { consent: 120000, code: 60000, access: 15 * 60000, refresh: 24 * 60 * 60000 };

export function createOAuth({ origin, getDevice, authorizeOwner, record, clock = Date.now }) {
  const issuerUrl = new URL(origin);
  const clients = new Map(), consents = new Map(), codes = new Map(), access = new Map(), refresh = new Map(), spentRefresh = new Map();
  const prune = map => { for (const [key, value] of map) if (value.expires <= clock()) map.delete(key); };
  function resourceDevice(resource) {
    if (!resource || resource.origin !== issuerUrl.origin || resource.search || resource.hash || resource.username || resource.password) throw new InvalidTargetError('Select an OR device resource');
    const id = resource.pathname.match(/^\/mcp\/([a-f0-9-]+)$/)?.[1];
    const device = id && getDevice(id);
    if (!device || device.revoked) throw new InvalidTargetError('Device unavailable');
    return device;
  }
  function active(map, token, client) {
    prune(map);
    const entry = map.get(digest(token));
    if (!entry || entry.clientId !== client.client_id || !getDevice(entry.deviceId) || getDevice(entry.deviceId).revoked) throw new InvalidGrantError('Invalid or expired grant');
    return entry;
  }
  function issue(entry) {
    prune(access); prune(refresh);
    if (access.size >= 256 || refresh.size >= 256) throw new ServerError('Token capacity reached');
    const accessToken = secret(), refreshToken = secret();
    const family = entry.family ?? secret();
    access.set(digest(accessToken), { ...entry, family, expires: clock() + ttl.access });
    refresh.set(digest(refreshToken), { ...entry, family, expires: clock() + ttl.refresh });
    return { access_token: accessToken, token_type: 'Bearer', expires_in: ttl.access / 1000, refresh_token: refreshToken, scope: SCOPE };
  }
  const provider = {
    clientsStore: {
      getClient: id => clients.get(id),
      registerClient(client) {
        if (clients.size >= 64) throw new ServerError('Client registration capacity reached');
        if ((client.client_name?.length ?? 0) > 120 || client.redirect_uris.length > 8 || client.redirect_uris.some(uri => {
          if (uri.length > 2048) return true;
          const url = new URL(uri);
          return url.username || url.password || url.hash || (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)));
        })) throw new InvalidClientMetadataError('Redirect must use HTTPS or loopback HTTP');
        if (!['none', 'client_secret_post'].includes(client.token_endpoint_auth_method)) throw new InvalidClientMetadataError('Unsupported client authentication method');
        clients.set(client.client_id, client);
        return client;
      }
    },
    async authorize(client, params, res) {
      const device = resourceDevice(params.resource);
      if (params.scopes?.some(scope => scope !== SCOPE)) throw new InvalidScopeError('Unsupported scope');
      if (!params.state || params.state.length > 1024 || !/^[A-Za-z0-9_-]{43}$/.test(params.codeChallenge)) throw new InvalidRequestError('State and S256 challenge required');
      prune(consents);
      if (consents.size >= 64) throw new ServerError('Consent capacity reached');
      const id = secret();
      consents.set(digest(id), { clientId: client.client_id, deviceId: device.id, params, expires: clock() + ttl.consent });
      res.set({ 'Cache-Control': 'no-store', 'Content-Security-Policy': "default-src 'none'; style-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'", 'Referrer-Policy': 'no-referrer' });
      res.type('html').send(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>OR · Client authorization</title><link rel="stylesheet" href="/ui.css"></head><body><main><header><div class="mark">OR</div><div><h1>Authorize a client</h1><p>Review the client and device before granting access.</p></div></header><section><h2>${escape(client.client_name ?? client.client_id)}</h2><p>Device: ${escape(device.name)}</p><p>Redirect: ${escape(params.redirectUri)}</p><p>Permission: invoke this device's enabled MCP tools. Sensitive actions require local approval.</p><form action="/oauth/consent" method="post"><input type="hidden" name="request" value="${id}"><label for="owner">Relay owner token</label><input id="owner" name="owner" type="password" autocomplete="off" required><div class="row actions"><button name="decision" value="approve">Authorize</button><button class="secondary" name="decision" value="deny">Deny</button></div></form></section></main></body></html>`);
    },
    async challengeForAuthorizationCode(client, code) { return active(codes, code, client).challenge; },
    async exchangeAuthorizationCode(client, code, _verifier, redirectUri, resource) {
      const entry = active(codes, code, client);
      if (redirectUri !== entry.redirectUri || resourceDevice(resource).id !== entry.deviceId || resource.href !== entry.resource) throw new InvalidGrantError('Grant binding mismatch');
      codes.delete(digest(code));
      record('oauth_token_issued', 'success', entry.deviceId);
      return issue({ clientId: client.client_id, deviceId: entry.deviceId, resource: entry.resource });
    },
    async exchangeRefreshToken(client, token, scopes, resource) {
      prune(spentRefresh);
      const replay = spentRefresh.get(digest(token));
      if (replay && replay.clientId === client.client_id) {
        for (const map of [access, refresh]) for (const [key, candidate] of map) if (candidate.family === replay.family) map.delete(key);
        record('oauth_refresh_replay', 'denied', replay.deviceId);
        throw new InvalidGrantError('Refresh replay detected');
      }
      const entry = active(refresh, token, client);
      if (scopes?.some(scope => scope !== SCOPE) || resourceDevice(resource).id !== entry.deviceId || resource.href !== entry.resource) throw new InvalidGrantError('Refresh binding mismatch');
      if (spentRefresh.size >= 4096) throw new ServerError('Refresh history capacity reached');
      refresh.delete(digest(token));
      spentRefresh.set(digest(token), entry);
      record('oauth_token_rotated', 'success', entry.deviceId);
      return issue({ clientId: client.client_id, deviceId: entry.deviceId, resource: entry.resource, family: entry.family });
    },
    async verifyAccessToken(token) {
      prune(access);
      const entry = access.get(digest(token));
      if (!entry || getDevice(entry.deviceId)?.revoked || !getDevice(entry.deviceId)) throw new InvalidGrantError('Access token unavailable');
      return { token, clientId: entry.clientId, scopes: [SCOPE], expiresAt: Math.floor(entry.expires / 1000), resource: new URL(entry.resource) };
    },
    async revokeToken(client, request) {
      for (const map of [access, refresh]) {
        const entry = map.get(digest(request.token));
        if (entry?.clientId === client.client_id) { map.delete(digest(request.token)); record('oauth_token_revoked', 'success', entry.deviceId); }
      }
    }
  };
  const app = express();
  app.disable('x-powered-by');
  app.set('env', 'production');
  app.post('/oauth/consent', express.urlencoded({ extended: false, limit: '8kb' }), (req, res) => {
    res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
    const { request, owner, decision } = req.body ?? {};
    if (typeof request !== 'string' || typeof owner !== 'string' || !authorizeOwner(owner)) return res.status(401).send('Invalid owner authorization');
    prune(consents); prune(codes);
    const consent = consents.get(digest(request));
    if (!consent || getDevice(consent.deviceId)?.revoked || !getDevice(consent.deviceId)) return res.status(400).send('Consent expired or device unavailable');
    consents.delete(digest(request));
    const redirect = new URL(consent.params.redirectUri);
    redirect.searchParams.set('state', consent.params.state);
    redirect.searchParams.set('iss', issuerUrl.href);
    if (decision !== 'approve') { redirect.searchParams.set('error', 'access_denied'); return res.redirect(303, redirect.href); }
    if (codes.size >= 64) return res.status(503).send('Authorization capacity reached');
    const code = secret();
    codes.set(digest(code), { clientId: consent.clientId, deviceId: consent.deviceId, challenge: consent.params.codeChallenge, redirectUri: consent.params.redirectUri, resource: consent.params.resource.href, expires: clock() + ttl.code });
    record('oauth_consent', 'success', consent.deviceId);
    redirect.searchParams.set('code', code);
    return res.redirect(303, redirect.href);
  });
  app.use(mcpAuthRouter({ provider, issuerUrl, scopesSupported: [SCOPE], resourceName: 'OR device' }));
  app.use((error, req, res, next) => { if (res.headersSent) return next(error); res.status(500).json({ error: 'server_error' }); });
  return {
    app,
    metadata(deviceId) { return { resource: new URL(`/mcp/${deviceId}`, issuerUrl).href, authorization_servers: [issuerUrl.href], scopes_supported: [SCOPE], bearer_methods_supported: ['header'], resource_name: 'OR device' }; },
    async accepts(token, deviceId) {
      if (!token) return false;
      try { const auth = await provider.verifyAccessToken(token); return auth.resource.href === new URL(`/mcp/${deviceId}`, issuerUrl).href; }
      catch { return false; }
    }
  };
}
