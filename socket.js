const http = require('http');
const socketio = require('socket.io');
const jwt = require('jsonwebtoken');
const redisClient = require('./redisClient');
const { v4: uuidv4 } = require('uuid');
const JWT_SECRET = process.env.JWT_SECRET || 'default-secret-for-dev';

let onlineUsers = new Map(); // fallback if Redis unavailable

function setupSocket(server) {
  const io = socketio(server, {
    cors: { origin: '*' }
  });

  io.use(async (socket, next) => {
    const token = socket.handshake.auth?.token;
    if (!token) return next(new Error('Authentication required'));
    try {
      const user = jwt.verify(token, JWT_SECRET);
      socket.user = user;
      next();
    } catch (err) {
      next(new Error('Invalid token'));
    }
  });

  io.on('connection', async (socket) => {
    const userId = socket.user.userId;
    // Mark user online in Redis
    await redisClient.sAdd(`online:${userId}`, socket.id);
    onlineUsers.set(userId, socket.id);
    io.emit('user_online', { userId });

    socket.on('join_room', (roomId) => {
      socket.join(roomId);
      io.to(roomId).emit('user_joined', { userId, roomId });
    });

    socket.on('leave_room', (roomId) => {
      socket.leave(roomId);
      io.to(roomId).emit('user_left', { userId, roomId });
    });

    socket.on('message', async (data, cb) => {
      // Save to DB (or in-memory for demo)
      const msg = {
        id: uuidv4(),
        roomId: data.roomId,
        userId,
        username: socket.user.username,
        content: data.content,
        timestamp: new Date().toISOString(),
        status: 'sent'
      };
      // Emit to room
      io.to(data.roomId).emit('message', msg);
      if (cb) cb({ status: 'sent', id: msg.id });
    });

    socket.on('typing:start', (roomId) => {
      io.to(roomId).emit('typing', { userId, roomId, typing: true });
    });
    socket.on('typing:stop', (roomId) => {
      io.to(roomId).emit('typing', { userId, roomId, typing: false });
    });

    socket.on('message:delivered', (data) => {
      io.to(data.roomId).emit('message_delivered', { messageId: data.messageId, userId });
    });
    socket.on('message:read', (data) => {
      io.to(data.roomId).emit('message_read', { messageId: data.messageId, userId });
    });

    socket.on('disconnect', async () => {
      await redisClient.sRem(`online:${userId}`, socket.id);
      onlineUsers.delete(userId);
      setTimeout(async () => {
        const stillOnline = await redisClient.sCard(`online:${userId}`);
        if (!stillOnline) io.emit('user_offline', { userId });
      }, 3000); // debounce for flaky network
    });
  });

  return io;
}

module.exports = setupSocket;
