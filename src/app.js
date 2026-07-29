const express = require('express');

function createApp(authService, paymentService) {
  const app = express();

  // The Stripe webhook route needs the raw request body for signature
  // verification, so it's mounted before the JSON body parser.
  app.post('/webhooks/stripe', express.raw({ type: 'application/json' }), (req, res) => {
    const signature = req.headers['stripe-signature'];
    try {
      paymentService.handleWebhookEvent(req.body, signature, process.env.STRIPE_WEBHOOK_SECRET);
      res.json({ received: true });
    } catch (err) {
      res.status(400).json({ error: `webhook signature verification failed: ${err.message}` });
    }
  });

  app.use(express.json());

  app.post('/auth/register', (req, res, next) => {
    try {
      const { email, password } = req.body;
      res.status(201).json(authService.register(email, password));
    } catch (err) { next(err); }
  });

  app.post('/auth/login', (req, res, next) => {
    try {
      const { email, password } = req.body;
      res.json(authService.login(email, password));
    } catch (err) { next(err); }
  });

  app.post('/auth/refresh', (req, res, next) => {
    try {
      res.json(authService.refresh(req.body.refreshToken));
    } catch (err) { next(err); }
  });

  app.post('/auth/logout', (req, res, next) => {
    try {
      authService.logout(req.body.refreshToken);
      res.status(204).end();
    } catch (err) { next(err); }
  });

  app.get('/me', authService.requireAuth, (req, res) => {
    res.json({ userId: req.user.id });
  });

  app.post('/payments/intents', authService.requireAuth, async (req, res, next) => {
    try {
      const { amountCents, currency } = req.body;
      const result = await paymentService.createPaymentIntent(req.user.id, amountCents, currency);
      res.status(201).json(result);
    } catch (err) { next(err); }
  });

  app.get('/payments/intents/:id', authService.requireAuth, (req, res) => {
    const payment = paymentService.getPaymentStatus(req.user.id, req.params.id);
    if (!payment) return res.status(404).json({ error: 'not found' });
    res.json(payment);
  });

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    res.status(err.status || 500).json({ error: err.message || 'internal error' });
  });

  return app;
}

module.exports = { createApp };
