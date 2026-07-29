const { createDb } = require('../src/db');
const { createPaymentService } = require('../src/payments');

// Fake Stripe client covering the two calls payments.js actually makes, so the
// test suite runs offline without a real Stripe account or network access.
function fakeStripe() {
  let counter = 0;
  const intents = new Map();
  return {
    paymentIntents: {
      create: async ({ amount, currency, metadata }) => {
        counter += 1;
        const intent = {
          id: `pi_fake_${counter}`,
          client_secret: `pi_fake_${counter}_secret`,
          amount,
          currency,
          metadata,
          status: 'requires_payment_method',
        };
        intents.set(intent.id, intent);
        return intent;
      },
    },
    webhooks: {
      constructEvent: (rawBody, signature) => {
        if (signature !== 'valid-signature') {
          throw new Error('signature mismatch');
        }
        return JSON.parse(rawBody.toString());
      },
    },
  };
}

function makeEvent(type, paymentIntentId) {
  return Buffer.from(JSON.stringify({
    type,
    data: { object: { id: paymentIntentId } },
  }));
}

describe('payment service', () => {
  test('createPaymentIntent stores a pending payment row and returns a client secret', async () => {
    const db = createDb(':memory:');
    db.prepare('INSERT INTO users (email, password_hash) VALUES (?, ?)').run('alice@example.com', 'hash');
    const stripe = fakeStripe();
    const payments = createPaymentService(db, stripe);

    const result = await payments.createPaymentIntent(1, 2500, 'usd');
    expect(result.clientSecret).toMatch(/_secret$/);

    const row = db.prepare('SELECT * FROM payments WHERE stripe_payment_intent_id = ?').get(result.paymentIntentId);
    expect(row.status).toBe('requires_payment_method');
    expect(row.amount_cents).toBe(2500);
  });

  test('createPaymentIntent rejects a non-positive amount', async () => {
    const db = createDb(':memory:');
    const stripe = fakeStripe();
    const payments = createPaymentService(db, stripe);
    await expect(payments.createPaymentIntent(1, 0, 'usd')).rejects.toThrow(/positive integer/);
    await expect(payments.createPaymentIntent(1, -50, 'usd')).rejects.toThrow(/positive integer/);
  });

  test('webhook with a bad signature is rejected and the row is left untouched', async () => {
    const db = createDb(':memory:');
    db.prepare('INSERT INTO users (email, password_hash) VALUES (?, ?)').run('alice@example.com', 'hash');
    const stripe = fakeStripe();
    const payments = createPaymentService(db, stripe);
    const { paymentIntentId } = await payments.createPaymentIntent(1, 1000, 'usd');

    const rawBody = makeEvent('payment_intent.succeeded', paymentIntentId);
    expect(() => payments.handleWebhookEvent(rawBody, 'wrong-signature', 'whsec_test')).toThrow(/signature mismatch/);

    const row = db.prepare('SELECT * FROM payments WHERE stripe_payment_intent_id = ?').get(paymentIntentId);
    expect(row.status).toBe('requires_payment_method');
  });

  test('a verified succeeded webhook marks the payment succeeded and notifies the user', async () => {
    const db = createDb(':memory:');
    db.prepare('INSERT INTO users (email, password_hash) VALUES (?, ?)').run('alice@example.com', 'hash');
    const stripe = fakeStripe();
    const notifications = [];
    const payments = createPaymentService(db, stripe, {
      notifyUser: (userId, event, payload) => notifications.push({ userId, event, payload }),
    });
    const { paymentIntentId } = await payments.createPaymentIntent(1, 1000, 'usd');

    const rawBody = makeEvent('payment_intent.succeeded', paymentIntentId);
    payments.handleWebhookEvent(rawBody, 'valid-signature', 'whsec_test');

    const row = db.prepare('SELECT * FROM payments WHERE stripe_payment_intent_id = ?').get(paymentIntentId);
    expect(row.status).toBe('succeeded');
    expect(notifications).toHaveLength(1);
    expect(notifications[0]).toMatchObject({ userId: 1, event: 'payment:update', payload: { status: 'succeeded' } });
  });

  test('a verified failed webhook marks the payment failed', async () => {
    const db = createDb(':memory:');
    db.prepare('INSERT INTO users (email, password_hash) VALUES (?, ?)').run('alice@example.com', 'hash');
    const stripe = fakeStripe();
    const payments = createPaymentService(db, stripe);
    const { paymentIntentId } = await payments.createPaymentIntent(1, 1000, 'usd');

    const rawBody = makeEvent('payment_intent.payment_failed', paymentIntentId);
    payments.handleWebhookEvent(rawBody, 'valid-signature', 'whsec_test');

    const row = db.prepare('SELECT * FROM payments WHERE stripe_payment_intent_id = ?').get(paymentIntentId);
    expect(row.status).toBe('failed');
  });

  test('getPaymentStatus only returns a payment belonging to the requesting user', async () => {
    const db = createDb(':memory:');
    db.prepare('INSERT INTO users (email, password_hash) VALUES (?, ?)').run('alice@example.com', 'hash');
    db.prepare('INSERT INTO users (email, password_hash) VALUES (?, ?)').run('bob@example.com', 'hash');
    const stripe = fakeStripe();
    const payments = createPaymentService(db, stripe);
    const { paymentIntentId } = await payments.createPaymentIntent(1, 1000, 'usd');

    expect(payments.getPaymentStatus(1, paymentIntentId)).toBeDefined();
    expect(payments.getPaymentStatus(2, paymentIntentId)).toBeUndefined();
  });
});
