const http = require('http');
const { io: ioClient } = require('socket.io-client');
const { createDb } = require('../src/db');
const { createAuthService } = require('../src/auth');
const { attachNotifications } = require('../src/notifications');

function listen(server) {
  return new Promise((resolve) => {
    server.listen(0, () => resolve(server.address().port));
  });
}

describe('real-time notifications', () => {
  let server;
  let auth;
  let notifyUser;
  let port;

  beforeEach(async () => {
    const db = createDb(':memory:');
    auth = createAuthService(db, { jwtSecret: 'test-secret' });
    server = http.createServer();
    ({ notifyUser } = attachNotifications(server, auth));
    port = await listen(server);
  });

  afterEach(() => {
    server.close();
  });

  test('a socket without a token is rejected', (done) => {
    const client = ioClient(`http://localhost:${port}`, { auth: {} });
    client.on('connect_error', (err) => {
      expect(err.message).toMatch(/missing auth token/);
      client.close();
      done();
    });
  });

  test('an authenticated socket only receives notifications addressed to its own user', (done) => {
    const alice = auth.register('alice@example.com', 'correct-horse');
    const bob = auth.register('bob@example.com', 'correct-horse');

    const aliceSocket = ioClient(`http://localhost:${port}`, { auth: { token: alice.accessToken } });
    const bobSocket = ioClient(`http://localhost:${port}`, { auth: { token: bob.accessToken } });

    const received = [];
    let connectedCount = 0;

    bobSocket.on('payment:update', () => {
      throw new Error('bob should never receive alice\'s notification');
    });

    aliceSocket.on('payment:update', (payload) => {
      received.push(payload);
      expect(received).toHaveLength(1);
      expect(payload.status).toBe('succeeded');
      aliceSocket.close();
      bobSocket.close();
      done();
    });

    function maybeFire() {
      connectedCount += 1;
      if (connectedCount < 2) return;
      // Both sockets are connected and joined their rooms; now notify only Alice.
      notifyUser(alice.user.id, 'payment:update', { status: 'succeeded' });
    }

    aliceSocket.on('connect', maybeFire);
    bobSocket.on('connect', maybeFire);
  });
});
