// Stripe payment integration, test mode by default (use a sk_test_... key).
// The Stripe client is injected so tests can run offline against a fake that
// mimics the two calls this module actually uses.
function createPaymentService(db, stripe, { notifyUser } = {}) {
  async function createPaymentIntent(userId, amountCents, currency = 'usd') {
    if (!Number.isInteger(amountCents) || amountCents <= 0) {
      const err = new Error('amountCents must be a positive integer');
      err.status = 400;
      throw err;
    }
    const intent = await stripe.paymentIntents.create({
      amount: amountCents,
      currency,
      metadata: { userId: String(userId) },
    });
    db.prepare(
      `INSERT INTO payments (user_id, stripe_payment_intent_id, amount_cents, currency, status)
       VALUES (?, ?, ?, ?, ?)`
    ).run(userId, intent.id, amountCents, currency, intent.status);
    return { clientSecret: intent.client_secret, paymentIntentId: intent.id };
  }

  // Verifies the Stripe signature on the raw request body, then persists the new
  // status. Webhook is the source of truth for payment state, never the client.
  function handleWebhookEvent(rawBody, signature, webhookSecret) {
    const event = stripe.webhooks.constructEvent(rawBody, signature, webhookSecret);
    const intent = event.data.object;

    if (event.type === 'payment_intent.succeeded' || event.type === 'payment_intent.payment_failed') {
      const status = event.type === 'payment_intent.succeeded' ? 'succeeded' : 'failed';
      const row = db.prepare('SELECT * FROM payments WHERE stripe_payment_intent_id = ?').get(intent.id);
      db.prepare(
        `UPDATE payments SET status = ?, updated_at = datetime('now') WHERE stripe_payment_intent_id = ?`
      ).run(status, intent.id);
      if (row && notifyUser) {
        notifyUser(row.user_id, 'payment:update', { paymentIntentId: intent.id, status });
      }
    }
    return event;
  }

  function getPaymentStatus(userId, paymentIntentId) {
    return db
      .prepare('SELECT * FROM payments WHERE user_id = ? AND stripe_payment_intent_id = ?')
      .get(userId, paymentIntentId);
  }

  return { createPaymentIntent, handleWebhookEvent, getPaymentStatus };
}

module.exports = { createPaymentService };
