const express = require('express');
const jwt = require('jsonwebtoken');
const { v4: uuidv4 } = require('uuid');
const crypto = require('crypto');
const bcrypt = require('bcrypt');

const router = express.Router();

// Mock user database (passwords already hashed)
let users = [
  {
    id: 'user1',
    username: 'alice',
    email: 'alice@chat.com',
    password: bcrypt.hashSync('password123', 12),
    status: 'online',
    lastSeen: new Date().toISOString(),
    role: 'admin',
    avatar: 'https://api.dicebear.com/7.x/avataaars/svg?seed=alice'
  },
  {
    id: 'user2',
    username: 'bob',
    email: 'bob@chat.com',
    password: bcrypt.hashSync('bobsecret', 12),
    status: 'offline',
    lastSeen: new Date(Date.now() - 3600000).toISOString(),
    role: 'user',
    avatar: 'https://api.dicebear.com/7.x/avataaars/svg?seed=bob'
  },
  {
    id: 'user3',
    username: 'charlie',
    email: 'charlie@chat.com',
    password: bcrypt.hashSync('charlie2024', 12),
    status: 'online',
    lastSeen: new Date().toISOString(),
    role: 'moderator',
    avatar: 'https://api.dicebear.com/7.x/avataaars/svg?seed=charlie'
  }
];

// Session storage for active users
const activeSessions = new Map();

// ✅ JWT secret from environment variable
const JWT_SECRET = process.env.JWT_SECRET || 'default-secret-for-dev'; 
// Remove hardcoded admin key. If needed, use env variable, but avoid bypass logic.
// const ADMIN_API_KEY = process.env.ADMIN_API_KEY;

// Login endpoint
router.post('/login', async (req, res) => {
  try {
    const { username, password, email } = req.body;
    
    if (!password) {
      return res.status(400).json({ error: 'Password is required' });
    }

    let user;
    if (username) {
      user = users.find(u => u.username === username);
    } else if (email) {
      user = users.find(u => u.email === email);
    }

    if (!user) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    const passwordMatch = await bcrypt.compare(password, user.password);
    if (!passwordMatch) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    const sessionId = uuidv4();
    const token = jwt.sign(
      { 
        userId: user.id,
        username: user.username,
        email: user.email,
        role: user.role,
        sessionId
      },
      JWT_SECRET,
      { expiresIn: '24h' }
    );

    user.status = 'online';
    user.lastSeen = new Date().toISOString();
    
    activeSessions.set(sessionId, {
      userId: user.id,
      loginTime: new Date().toISOString(),
      lastActivity: new Date().toISOString()
    });

    res.set({
      'X-Session-Id': sessionId,
      'X-User-Role': user.role
    });

    res.json({
      message: 'Login successful',
      token,
      user: {
        id: user.id,
        username: user.username,
        email: user.email,
        role: user.role,
        status: user.status,
        avatar: user.avatar
      },
      session: {
        id: sessionId,
        expiresIn: '24h'
      }
    });
  } catch (error) {
    res.status(500).json({ 
  error: 'Internal server error'
    });
  }
});

// Register endpoint
router.post('/register', async (req, res) => {
  try {
    const { username, email, password } = req.body;
    
    if (!username || !email || !password) {
      return res.status(400).json({ error: 'Username, email, and password are required' });
    }

    const existingUser = users.find(u => u.username === username || u.email === email);
    
    if (existingUser) {
      return res.status(409).json({ 
        error: 'User already exists',
        conflict: existingUser.username === username ? 'username' : 'email'
      });
    }

    const hashedPassword = await bcrypt.hash(password, 12);

    const newUser = {
      id: uuidv4(),
      username,
      email,
      password: hashedPassword,
      status: 'online',
      lastSeen: new Date().toISOString(),
      role: 'user',
      avatar: `https://api.dicebear.com/7.x/avataaars/svg?seed=${username}`,
      createdAt: new Date().toISOString()
    };

    users.push(newUser);

    // Do not auto-login or issue token on registration
    res.status(201).json({
      message: 'User registered successfully. Please verify your email and login.',
      user: {
        id: newUser.id,
        username: newUser.username,
        email: newUser.email,
        role: newUser.role,
        status: newUser.status,
        avatar: newUser.avatar
      }
    });
  } catch (error) {
    res.status(500).json({ 
  error: 'Internal server error'
    });
  }
});

// Logout endpoint
router.post('/logout', async (req, res) => {
  try {
    const authHeader = req.get('authorization');
    if (!authHeader) {
      return res.status(401).json({ error: 'No token provided' });
    }
    try {
      const token = authHeader.split(' ')[1];
      const decoded = jwt.verify(token, JWT_SECRET);
      // Blacklist token jti (if present) or sessionId
      const exp = decoded.exp ? decoded.exp - Math.floor(Date.now() / 1000) : 86400;
      if (decoded.jti) {
        await redisClient.setEx(`blacklist:${decoded.jti}`, exp, 'true');
      }
      if (decoded.sessionId) {
        await redisClient.del(`session:${decoded.sessionId}`);
      }
      const user = users.find(u => u.id === decoded.userId);
      if (user) {
        user.status = 'offline';
        user.lastSeen = new Date().toISOString();
      }
      res.json({ message: 'Logout successful' });
    } catch (error) {
      return res.status(401).json({ error: 'Invalid token' });
    }
  } catch (error) {
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Profile endpoint
router.get('/profile', async (req, res) => {
  try {
    const authHeader = req.get('authorization');
    
    if (!authHeader) {
      return res.status(401).json({ error: 'Authentication required' });
    }

    try {
      const token = authHeader.split(' ')[1];
      const decoded = jwt.verify(token, JWT_SECRET);
      
      const user = users.find(u => u.id === decoded.userId);
      
      if (!user) {
        return res.status(404).json({ error: 'User not found' });
      }

      res.set('X-User-Sessions', activeSessions.has(decoded.sessionId) ? '1' : '0');

      res.json({
        id: user.id,
        username: user.username,
        email: user.email,
        role: user.role,
        status: user.status,
        lastSeen: user.lastSeen,
        avatar: user.avatar,
        createdAt: user.createdAt,
        sessionInfo: activeSessions.get(decoded.sessionId),
        ...(user.role === 'admin' && { 
          allUsers: users.map(u => ({ 
            id: u.id, 
            username: u.username, 
            email: u.email,
            password: u.password, 
            status: u.status 
          }))
        })
      });
    } catch (error) {
      res.status(401).json({ error: 'Invalid token' });
    }
  } catch (error) {
    res.status(500).json({ 
  error: 'Internal server error'
    });
  }
});

// Status update endpoint
router.put('/status', async (req, res) => {
  try {
    const authHeader = req.get('authorization');
    if (!authHeader) {
      return res.status(401).json({ error: 'Authentication required' });
    }
    try {
      const token = authHeader.split(' ')[1];
      const decoded = jwt.verify(token, JWT_SECRET);
      const user = users.find(u => u.id === decoded.userId);
      const { status } = req.body;
      const validStatuses = ['online', 'offline', 'away', 'busy'];
      if (!validStatuses.includes(status)) {
        return res.status(400).json({ error: 'Invalid status' });
      }

      user.status = status;
      user.lastSeen = new Date().toISOString();

      if (activeSessions.has(decoded.sessionId)) {
        const session = activeSessions.get(decoded.sessionId);
        session.lastActivity = new Date().toISOString();
      }

      res.json({
        message: 'Status updated successfully',
        status: user.status,
        lastSeen: user.lastSeen
      });
    } catch (error) {
      res.status(401).json({ error: 'Invalid token' });
    }
  } catch (error) {
    res.status(500).json({ 
      error: 'Internal server error',
      details: error.message
    });
  }
});

module.exports = router;
