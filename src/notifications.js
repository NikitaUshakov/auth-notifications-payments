const { Server } = require('socket.io');

// Real-time notification hub. Clients authenticate the socket handshake with the
// same JWT access token used for REST calls, then join a room scoped to their
// own user id so a server-side event() call only reaches that one user's sockets.
function attachNotifications(httpServer, authService, options = {}) {
  const io = new Server(httpServer, {
    cors: options.cors || { origin: '*' },
  });

  io.use((socket, next) => {
    const token = socket.handshake.auth?.token;
    if (!token) return next(new Error('missing auth token'));
    try {
      const payload = authService.verifyAccessToken(token);
      socket.userId = payload.sub;
      next();
    } catch {
      next(new Error('invalid or expired token'));
    }
  });

  io.on('connection', (socket) => {
    socket.join(`user:${socket.userId}`);
  });

  function notifyUser(userId, event, payload) {
    io.to(`user:${userId}`).emit(event, payload);
  }

  return { io, notifyUser };
}

module.exports = { attachNotifications };
