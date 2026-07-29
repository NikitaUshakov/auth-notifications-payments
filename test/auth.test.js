const { createDb } = require('../src/db');
const { createAuthService } = require('../src/auth');

function freshAuth() {
  const db = createDb(':memory:');
  return createAuthService(db, { jwtSecret: 'test-secret' });
}

describe('auth service', () => {
  test('register creates a user and returns a token pair', () => {
    const auth = freshAuth();
    const result = auth.register('alice@example.com', 'correct-horse');
    expect(result.user.email).toBe('alice@example.com');
    expect(typeof result.accessToken).toBe('string');
    expect(typeof result.refreshToken).toBe('string');
  });

  test('register rejects a duplicate email', () => {
    const auth = freshAuth();
    auth.register('alice@example.com', 'correct-horse');
    expect(() => auth.register('alice@example.com', 'another-pass')).toThrow(/already registered/);
  });

  test('register rejects a short password', () => {
    const auth = freshAuth();
    expect(() => auth.register('alice@example.com', 'short')).toThrow(/8 characters/);
  });

  test('login succeeds with correct credentials, fails with wrong password', () => {
    const auth = freshAuth();
    auth.register('alice@example.com', 'correct-horse');
    const login = auth.login('alice@example.com', 'correct-horse');
    expect(typeof login.accessToken).toBe('string');
    expect(() => auth.login('alice@example.com', 'wrong-pass')).toThrow(/invalid credentials/);
  });

  test('login fails for an unknown email', () => {
    const auth = freshAuth();
    expect(() => auth.login('nobody@example.com', 'whatever1')).toThrow(/invalid credentials/);
  });

  test('access token verifies to the right user id', () => {
    const auth = freshAuth();
    const { user, accessToken } = auth.register('alice@example.com', 'correct-horse');
    const payload = auth.verifyAccessToken(accessToken);
    expect(payload.sub).toBe(user.id);
  });

  test('refresh rotates the token: old refresh token stops working, new one works', () => {
    const auth = freshAuth();
    const { refreshToken } = auth.register('alice@example.com', 'correct-horse');
    const rotated = auth.refresh(refreshToken);
    expect(typeof rotated.accessToken).toBe('string');
    expect(rotated.refreshToken).not.toBe(refreshToken);

    expect(() => auth.refresh(refreshToken)).toThrow(/invalid or revoked/);
    expect(() => auth.refresh(rotated.refreshToken)).not.toThrow();
  });

  test('logout revokes the refresh token', () => {
    const auth = freshAuth();
    const { refreshToken } = auth.register('alice@example.com', 'correct-horse');
    auth.logout(refreshToken);
    expect(() => auth.refresh(refreshToken)).toThrow(/invalid or revoked/);
  });

  test('logoutAll revokes every refresh token for a user across sessions', () => {
    const auth = freshAuth();
    const { user, refreshToken: sessionA } = auth.register('alice@example.com', 'correct-horse');
    const { refreshToken: sessionB } = auth.login('alice@example.com', 'correct-horse');

    auth.logoutAll(user.id);

    expect(() => auth.refresh(sessionA)).toThrow(/invalid or revoked/);
    expect(() => auth.refresh(sessionB)).toThrow(/invalid or revoked/);
  });

  test('requireAuth middleware rejects missing or invalid bearer tokens', () => {
    const auth = freshAuth();
    const calls = [];
    const res = {
      status(code) { calls.push(code); return this; },
      json(body) { calls.push(body); return this; },
    };
    auth.requireAuth({ headers: {} }, res, () => calls.push('next-called'));
    expect(calls[0]).toBe(401);

    const calls2 = [];
    const res2 = {
      status(code) { calls2.push(code); return this; },
      json(body) { calls2.push(body); return this; },
    };
    auth.requireAuth({ headers: { authorization: 'Bearer garbage' } }, res2, () => calls2.push('next-called'));
    expect(calls2[0]).toBe(401);
  });

  test('requireAuth middleware accepts a valid bearer token and sets req.user', () => {
    const auth = freshAuth();
    const { user, accessToken } = auth.register('alice@example.com', 'correct-horse');
    const req = { headers: { authorization: `Bearer ${accessToken}` } };
    let nextCalled = false;
    auth.requireAuth(req, {}, () => { nextCalled = true; });
    expect(nextCalled).toBe(true);
    expect(req.user.id).toBe(user.id);
  });
});
