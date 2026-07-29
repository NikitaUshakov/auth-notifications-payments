const http = require('http');
const Stripe = require('stripe');
const { createDb } = require('./db');
const { createAuthService } = require('./auth');
const { createPaymentService } = require('./payments');
const { createApp } = require('./app');
const { attachNotifications } = require('./notifications');

const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET;
const STRIPE_SECRET_KEY = process.env.STRIPE_SECRET_KEY;

if (!JWT_SECRET) {
  console.error('JWT_SECRET env var is required (use a long random string).');
  process.exit(1);
}
if (!STRIPE_SECRET_KEY) {
  console.error('STRIPE_SECRET_KEY env var is required (use a sk_test_... key for test mode).');
  process.exit(1);
}

const db = createDb(process.env.DB_PATH || './data.sqlite');
const authService = createAuthService(db, { jwtSecret: JWT_SECRET });
const stripe = new Stripe(STRIPE_SECRET_KEY);

const httpServer = http.createServer();
const { notifyUser } = attachNotifications(httpServer, authService);
const paymentService = createPaymentService(db, stripe, { notifyUser });

const app = createApp(authService, paymentService);
httpServer.on('request', app);

httpServer.listen(PORT, () => {
  console.log(`listening on :${PORT}`);
});
