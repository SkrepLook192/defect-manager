const express = require('express');
const { Sequelize, DataTypes, Op } = require('sequelize');
const jwt = require('jsonwebtoken');
const pino = require('pino');
const { z } = require('zod');

const logger = pino();
const app = express();
app.use(express.json());

// Middleware для проверки JWT
const authMiddleware = (req, res, next) => {
  try {
    const token = req.headers.authorization?.replace('Bearer ', '');
    if (!token) {
      return res.status(401).json({
        success: false,
        error: { code: 'UNAUTHORIZED', message: 'Токен отсутствует' }
      });
    }
    
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    req.user = decoded;
    next();
  } catch (error) {
    res.status(401).json({
      success: false,
      error: { code: 'UNAUTHORIZED', message: 'Недействительный токен' }
    });
  }
};

// Схемы валидации
const createOrderSchema = z.object({
  title: z.string().min(1, 'Название обязательно'),
  description: z.string().min(1, 'Описание обязательно'),
  priority: z.enum(['low', 'medium', 'high']),
  project_id: z.number().int().positive('ID проекта должен быть положительным числом'),
  assignee_id: z.number().int().positive().optional(),
  deadline: z.string().datetime().optional()
});

const updateOrderSchema = z.object({
  status: z.enum(['new', 'in_progress', 'on_review', 'closed', 'canceled']).optional(),
  priority: z.enum(['low', 'medium', 'high']).optional(),
  assignee_id: z.number().int().positive().optional(),
  deadline: z.string().datetime().optional()
});

// База данных для заказов
const sequelize = new Sequelize(
  process.env.ORDERS_DB_URL || 'mysql://root:2033@orders-db:3306/orders_service',
  {
    dialect: 'mysql',
    logging: (msg) => logger.debug(msg),
    retry: {
      max: 5,
      timeout: 30000
    }
  }
);

// Модель Order
const Order = sequelize.define('Order', {
  id: { 
    type: DataTypes.INTEGER, 
    autoIncrement: true, 
    primaryKey: true 
  },
  title: { 
    type: DataTypes.STRING, 
    allowNull: false 
  },
  description: { 
    type: DataTypes.TEXT, 
    allowNull: false 
  },
  priority: { 
    type: DataTypes.ENUM('low', 'medium', 'high'), 
    allowNull: false,
    defaultValue: 'medium'
  },
  status: { 
    type: DataTypes.ENUM('new', 'in_progress', 'on_review', 'closed', 'canceled'), 
    allowNull: false, 
    defaultValue: 'new' 
  },
  deadline: { 
    type: DataTypes.DATE, 
    allowNull: true 
  },
  project_id: { 
    type: DataTypes.INTEGER, 
    allowNull: false 
  },
  assignee_id: { 
    type: DataTypes.INTEGER, 
    allowNull: true 
  },
  user_id: {  // Владелец заказа
    type: DataTypes.INTEGER,
    allowNull: false
  }
}, {
  tableName: 'orders'
});

// Маршруты

// Создание заказа
app.post('/orders', authMiddleware, async (req, res) => {
  try {
    const validatedData = createOrderSchema.parse(req.body);
    
    const order = await Order.create({
      ...validatedData,
      user_id: req.user.id
    });

    logger.info(`Order created: ${order.id} by user ${req.user.id}`);
    
    res.status(201).json({
      success: true,
      data: order
    });

  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({
        success: false,
        error: { 
          code: 'VALIDATION_ERROR', 
          message: 'Ошибка валидации',
          details: error.errors 
        }
      });
    }
    
    logger.error('Create order error:', error);
    res.status(500).json({
      success: false,
      error: { code: 'SERVER_ERROR', message: 'Ошибка создания заказа' }
    });
  }
});

// Получение заказов пользователя
app.get('/orders', authMiddleware, async (req, res) => {
  try {
    const orders = await Order.findAll({
      where: { user_id: req.user.id },
      order: [['createdAt', 'DESC']]
    });

    res.json({
      success: true,
      data: orders
    });

  } catch (error) {
    logger.error('Get orders error:', error);
    res.status(500).json({
      success: false,
      error: { code: 'SERVER_ERROR', message: 'Ошибка получения заказов' }
    });
  }
});

// Получение заказа по ID
app.get('/orders/:id', authMiddleware, async (req, res) => {
  try {
    const order = await Order.findOne({
      where: { id: req.params.id, user_id: req.user.id }
    });

    if (!order) {
      return res.status(404).json({
        success: false,
        error: { code: 'ORDER_NOT_FOUND', message: 'Заказ не найден' }
      });
    }

    res.json({
      success: true,
      data: order
    });

  } catch (error) {
    logger.error('Get order error:', error);
    res.status(500).json({
      success: false,
      error: { code: 'SERVER_ERROR', message: 'Ошибка получения заказа' }
    });
  }
});

// Обновление статуса заказа
app.put('/orders/:id/status', authMiddleware, async (req, res) => {
  try {
    const order = await Order.findOne({
      where: { id: req.params.id, user_id: req.user.id }
    });

    if (!order) {
      return res.status(404).json({
        success: false,
        error: { code: 'ORDER_NOT_FOUND', message: 'Заказ не найден' }
      });
    }

    await order.update({ status: req.body.status });
    
    logger.info(`Order ${order.id} status updated to ${req.body.status} by user ${req.user.id}`);
    
    res.json({ 
      success: true, 
      data: order 
    });

  } catch (error) {
    logger.error('Update order error:', error);
    res.status(500).json({
      success: false,
      error: { code: 'SERVER_ERROR', message: 'Ошибка обновления заказа' }
    });
  }
});

// Удаление заказа
app.delete('/orders/:id', authMiddleware, async (req, res) => {
  try {
    const order = await Order.findOne({
      where: { id: req.params.id, user_id: req.user.id }
    });

    if (!order) {
      return res.status(404).json({
        success: false,
        error: { code: 'ORDER_NOT_FOUND', message: 'Заказ не найден' }
      });
    }

    await order.destroy();
    
    logger.info(`Order ${order.id} deleted by user ${req.user.id}`);
    
    res.json({ 
      success: true, 
      message: 'Заказ удален' 
    });

  } catch (error) {
    logger.error('Delete order error:', error);
    res.status(500).json({
      success: false,
      error: { code: 'SERVER_ERROR', message: 'Ошибка удаления заказа' }
    });
  }
});

// Health check endpoint
app.get('/health', async (req, res) => {
  try {
    await sequelize.authenticate();
    res.json({ 
      status: 'OK', 
      service: 'orders',
      database: 'connected',
      timestamp: new Date().toISOString()
    });
  } catch (error) {
    res.status(503).json({ 
      status: 'ERROR', 
      service: 'orders',
      database: 'disconnected',
      error: error.message,
      timestamp: new Date().toISOString()
    });
  }
});

// База данных с повторными попытками подключения
const connectWithRetry = async () => {
  try {
    await sequelize.authenticate();
    logger.info('✅ Connected to Orders database');
    
    // Синхронизация с повторными попытками
    await sequelize.sync({ force: false });
    logger.info('✅ Orders database synchronized');
  } catch (error) {
    logger.error('❌ Database connection failed, retrying in 5 seconds:', error.message);
    setTimeout(connectWithRetry, 5000);
  }
};

// Запуск сервера
const PORT = process.env.PORT || 3002;
app.listen(PORT, () => {
  logger.info(`🚀 Orders service running on port ${PORT}`);
  // Отложенная инициализация БД
  setTimeout(connectWithRetry, 10000);
});