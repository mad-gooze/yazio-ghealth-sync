import { createServer } from 'node:http';
import { randomBytes, createHash } from 'node:crypto';
import { exchange, scope } from './google-health.mjs';

export async function authorize(env) {
  const state = randomBytes(24).toString('base64url');
  const verifier = randomBytes(48).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const server = createServer();
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const redirect = `http://127.0.0.1:${server.address().port}/oauth2callback`;
  let timeout;
  try {
    const result = new Promise((resolve, reject) => {
      timeout = setTimeout(() => reject(new Error('Google OAuth: authorization timed out')), 300_000);
      server.on('request', (request, response) => {
        const url = new URL(request.url, redirect);
        if (request.method !== 'GET' || url.pathname !== '/oauth2callback' || url.searchParams.get('state') !== state) {
          response.writeHead(400).end('Invalid OAuth callback');
          return;
        }
        const code = url.searchParams.get('code');
        if (!code || url.searchParams.has('error')) {
          response.writeHead(400).end('Google authorization failed. Return to the terminal.');
          reject(new Error('Google OAuth: consent was not granted'));
          return;
        }
        response.writeHead(200, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' })
          .end('Code received. Return to the terminal to check the result.');
        resolve(code);
      });
    });
    const params = new URLSearchParams({ client_id: env.GOOGLE_CLIENT_ID, redirect_uri: redirect, response_type: 'code',
      scope, access_type: 'offline', prompt: 'consent', state, code_challenge: challenge, code_challenge_method: 'S256' });
    console.log(`Open this URL to authorize Google Health:\nhttps://accounts.google.com/o/oauth2/v2/auth?${params}`);
    const code = await result;
    const tokens = await exchange(env, { grant_type: 'authorization_code', code, redirect_uri: redirect, code_verifier: verifier });
    if (typeof tokens?.refresh_token !== 'string' || !tokens.refresh_token) throw new Error('Google OAuth: missing refresh token');
    return tokens.refresh_token;
  } finally {
    clearTimeout(timeout);
    server.close();
  }
}
