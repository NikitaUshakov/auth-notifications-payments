const request = require('supertest');
const { createDb } = require('../src/db');
const { createAuthService } = require('../src/auth');
const { createPaymentService } = require('../src/payments');
const { createApp } = require('../src/app');

function fakeStripe() {
  let counter = 0;
  return {
    paymentIntents: {
      create: async ({ amount, currency }) => {
        counter += 1;
        return { id: `pi_fake_${counter}`, client_secret: `pi_fake_${counter}_secret`, amount, currency, status: 'requires_payment_method' };
      },
    },
    webhooks: {
      constructEvent: (rawBody) => JSON.parse(rawBody.toString()),
    },
  };
}

function buildApp() {
  const db = createDb(':memory:');
  const auth = createAuthService(db, { jwtSecret: 'test-secret' });
  const payments = createPaymentService(db, fakeStripe());
  return createApp(auth, payments);
}

describe('HTTP API', () => {
  test('register -> me requires a valid bearer token', async () => {
    const app = buildApp();
    const registerRes = await request(app)
      .post('/auth/register')
      .send({ email: 'alice@example.com', password: 'correct-horse' });
    expect(registerRes.status).toBe(201);

    const noAuth = await request(app).get('/me');
    expect(noAuth.status).toBe(401);

    const withAuth = await request(app)
      .get('/me')
      .set('Authorization', `Bearer ${registerRes.body.accessToken}`);
    expect(withAuth.status).toBe(200);
    expect(withAuth.body.userId).toBe(registerRes.body.user.id);
  });

  test('login rejects wrong password with 401', async () => {
    const app = buildApp();
    await request(app).post('/auth/register').send({ email: 'alice@example.com', password: 'correct-horse' });
    const res = await request(app).post('/auth/login').send({ email: 'alice@example.com', password: 'nope-nope' });
    expect(res.status).toBe(401);
  });

  test('refresh rotates the session and the old refresh token is rejected', async () => {
    const app = buildApp();
    const registerRes = await request(app)
      .post('/auth/register')
      .send({ email: 'alice@example.com', password: 'correct-horse' });

    const refreshRes = await request(app)
      .post('/auth/refresh')
      .send({ refreshToken: registerRes.body.refreshToken });
    expect(refreshRes.status).toBe(200);

    const reuse = await request(app)
      .post('/auth/refresh')
      .send({ refreshToken: registerRes.body.refreshToken });
    expect(reuse.status).toBe(401);
  });

  test('payment intent requires auth and rejects a non-positive amount', async () => {
    const app = buildApp();
    const registerRes = await request(app)
      .post('/auth/register')
      .send({ email: 'alice@example.com', password: 'correct-horse' });

    const noAuth = await request(app).post('/payments/intents').send({ amountCents: 1000 });
    expect(noAuth.status).toBe(401);

    const badAmount = await request(app)
      .post('/payments/intents')
      .set('Authorization', `Bearer ${registerRes.body.accessToken}`)
      .send({ amountCents: -5 });
    expect(badAmount.status).toBe(400);

    const ok = await request(app)
      .post('/payments/intents')
      .set('Authorization', `Bearer ${registerRes.body.accessToken}`)
      .send({ amountCents: 1500, currency: 'usd' });
    expect(ok.status).toBe(201);
    expect(ok.body.clientSecret).toMatch(/_secret$/);
  });

  test('a user cannot read another user\'s payment intent', async () => {
    const app = buildApp();
    const alice = await request(app).post('/auth/register').send({ email: 'alice@example.com', password: 'correct-horse' });
    const bob = await request(app).post('/auth/register').send({ email: 'bob@example.com', password: 'correct-horse' });

    const created = await request(app)
      .post('/payments/intents')
      .set('Authorization', `Bearer ${alice.body.accessToken}`)
      .send({ amountCents: 1000, currency: 'usd' });

    const bobLookup = await request(app)
      .get(`/payments/intents/${created.body.paymentIntentId}`)
      .set('Authorization', `Bearer ${bob.body.accessToken}`);
    expect(bobLookup.status).toBe(404);

    const aliceLookup = await request(app)
      .get(`/payments/intents/${created.body.paymentIntentId}`)
      .set('Authorization', `Bearer ${alice.body.accessToken}`);
    expect(aliceLookup.status).toBe(200);
  });
});
