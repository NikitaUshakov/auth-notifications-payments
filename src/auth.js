const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');

const ACCESS_TOKEN_TTL = '15m';
const REFRESH_TOKEN_BYTES = 48;

function createAuthService(db, { jwtSecret }) {
  if (!jwtSecret) throw new Error('jwtSecret is required');

  function issueAccessToken(userId) {
    return jwt.sign({ sub: userId }, jwtSecret, { expiresIn: ACCESS_TOKEN_TTL });
  }

  function issueRefreshToken(userId) {
    const token = crypto.randomBytes(REFRESH_TOKEN_BYTES).toString('hex');
    db.prepare('INSERT INTO refresh_tokens (user_id, token) VALUES (?, ?)').run(userId, token);
    return token;
  }

  function register(email, password) {
    if (!email || !password || password.length < 8) {
      const err = new Error('email and a password of at least 8 characters are required');
      err.status = 400;
      throw err;
    }
    const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
    if (existing) {
      const err = new Error('email already registered');
      err.status = 409;
      throw err;
    }
    const passwordHash = bcrypt.hashSync(password, 10);
    const { lastInsertRowid: userId } = db
      .prepare('INSERT INTO users (email, password_hash) VALUES (?, ?)')
      .run(email, passwordHash);
    return {
      user: { id: userId, email },
      accessToken: issueAccessToken(userId),
      refreshToken: issueRefreshToken(userId),
    };
  }

  function login(email, password) {
    const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
    const err = new Error('invalid credentials');
    err.status = 401;
    if (!user) throw err;
    if (!bcrypt.compareSync(password, user.password_hash)) throw err;
    return {
      user: { id: user.id, email: user.email },
      accessToken: issueAccessToken(user.id),
      refreshToken: issueRefreshToken(user.id),
    };
  }

  function refresh(refreshToken) {
    const row = db
      .prepare('SELECT * FROM refresh_tokens WHERE token = ? AND revoked_at IS NULL')
      .get(refreshToken);
    if (!row) {
      const err = new Error('invalid or revoked refresh token');
      err.status = 401;
      throw err;
    }
    // rotate: revoke the used token, issue a new pair
    db.prepare('UPDATE refresh_tokens SET revoked_at = datetime(\'now\') WHERE id = ?').run(row.id);
    return {
      accessToken: issueAccessToken(row.user_id),
      refreshToken: issueRefreshToken(row.user_id),
    };
  }

  function logout(refreshToken) {
    db.prepare('UPDATE refresh_tokens SET revoked_at = datetime(\'now\') WHERE token = ? AND revoked_at IS NULL')
      .run(refreshToken);
  }

  function logoutAll(userId) {
    db.prepare('UPDATE refresh_tokens SET revoked_at = datetime(\'now\') WHERE user_id = ? AND revoked_at IS NULL')
      .run(userId);
  }

  function verifyAccessToken(token) {
    return jwt.verify(token, jwtSecret);
  }

  function requireAuth(req, res, next) {
    const header = req.headers.authorization || '';
    const [scheme, token] = header.split(' ');
    if (scheme !== 'Bearer' || !token) {
      return res.status(401).json({ error: 'missing bearer token' });
    }
    try {
      req.user = { id: verifyAccessToken(token).sub };
      next();
    } catch {
      res.status(401).json({ error: 'invalid or expired token' });
    }
  }

  return { register, login, refresh, logout, logoutAll, verifyAccessToken, requireAuth };
}

module.exports = { createAuthService };
