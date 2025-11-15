const express = require('express');
const { createProxyMiddleware } = require('http-proxy-middleware');
const rateLimit = require('express-rate-limit');
const pino = require('pino');

const logger = pino();
const app = express();

// Rate limiting
const limiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 100 // limit each IP to 100 requests per windowMs
});
app.use(limiter);

// CORS
app.use((req, res, next) => {
  res.header('Access-Control-Allow-Origin', '*');
  res.header('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-Request-ID');
  res.header('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  next();
});

// Request ID propagation
app.use((req, res, next) => {
  req.headers['x-request-id'] = req.headers['x-request-id'] || Date.now().toString();
  next();
});

// Логирование запросов
app.use((req, res, next) => {
  logger.info({
    method: req.method,
    url: req.url,
    ip: req.ip,
    userAgent: req.get('User-Agent'),
    requestId: req.headers['x-request-id']
  }, 'Incoming request');
  next();
});

// Проксирование
app.use('/v1/users', createProxyMiddleware({
  target: process.env.USERS_SERVICE_URL || 'http://service-users:3001',
  changeOrigin: true,
  pathRewrite: { '^/v1/users': '' },
  onProxyReq: (proxyReq, req, res) => {
    logger.debug(`Proxying to Users: ${req.method} ${req.url}`);
  },
  onError: (err, req, res) => {
    logger.error('Users service proxy error:', err);
    res.status(503).json({
      success: false,
      error: { code: 'SERVICE_UNAVAILABLE', message: 'Users service unavailable' }
    });
  }
}));

app.use('/v1/orders', createProxyMiddleware({
  target: process.env.ORDERS_SERVICE_URL || 'http://service-orders:3002', 
  changeOrigin: true,
  pathRewrite: { '^/v1/orders': '' },
  onProxyReq: (proxyReq, req, res) => {
    logger.debug(`Proxying to Orders: ${req.method} ${req.url}`);
  },
  onError: (err, req, res) => {
    logger.error('Orders service proxy error:', err);
    res.status(503).json({
      success: false,
      error: { code: 'SERVICE_UNAVAILABLE', message: 'Orders service unavailable' }
    });
  }
}));

// Health check endpoint
app.get('/health', (req, res) => {
  res.json({ 
    status: 'OK', 
    service: 'api-gateway',
    timestamp: new Date().toISOString()
  });
});

// Root endpoint
app.get('/', (req, res) => {
  res.json({
    message: 'API Gateway is running',
    services: {
      users: '/v1/users',
      orders: '/v1/orders'
    },
    health: '/health'
  });
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  logger.info(`🚀 API Gateway running on port ${PORT}`);
  logger.info(`📊 Users service: ${process.env.USERS_SERVICE_URL || 'http://service-users:3001'}`);
  logger.info(`📦 Orders service: ${process.env.ORDERS_SERVICE_URL || 'http://service-orders:3002'}`);
});