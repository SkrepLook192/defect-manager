const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { Sequelize, DataTypes } = require('sequelize');
const pino = require('pino');

const logger = pino();
const app = express();
app.use(express.json());

// База данных для users
const sequelize = new Sequelize(
  process.env.USERS_DB_URL || 'mysql://root:2033@users-db:3306/users_service',
  {
    dialect: 'mysql',
    logging: (msg) => logger.debug(msg),
    retry: {
      max: 5,
      timeout: 30000
    }
  }
);

// Модель User
const User = sequelize.define('User', {
  id: { 
    type: DataTypes.INTEGER, 
    autoIncrement: true, 
    primaryKey: true 
  },
  username: { 
    type: DataTypes.STRING, 
    unique: true, 
    allowNull: false 
  },
  email: { 
    type: DataTypes.STRING, 
    unique: true, 
    allowNull: false 
  },
  password: { 
    type: DataTypes.STRING, 
    allowNull: false 
  },
  role: { 
    type: DataTypes.ENUM('engineer', 'manager', 'observer'), 
    allowNull: false 
  },
}, {
  hooks: {
    beforeCreate: async (user) => {
      user.password = await bcrypt.hash(user.password, 10);
    },
  },
});

User.prototype.validPassword = async function(password) {
  return await bcrypt.compare(password, this.password);
};

// Маршруты

// Регистрация
app.post('/auth/register', async (req, res) => {
  try {
    const { username, email, password, role } = req.body;
    
    if (!username || !email || !password || !role) {
      return res.json({
        success: false,
        error: { code: 'VALIDATION_ERROR', message: 'Все поля обязательны' }
      });
    }

    const existingUser = await User.findOne({ where: { email } });
    if (existingUser) {
      return res.json({
        success: false,
        error: { code: 'USER_EXISTS', message: 'Пользователь с таким email уже существует' }
      });
    }

    const user = await User.create({ username, email, password, role });
    const token = jwt.sign({ 
      id: user.id, 
      role: user.role 
    }, process.env.JWT_SECRET, { expiresIn: '1h' });

    logger.info(`User registered: ${user.id} - ${user.username}`);
    
    res.status(201).json({
      success: true,
      data: { 
        token, 
        user: { id: user.id, username, email, role } 
      }
    });

  } catch (error) {
    logger.error('Registration error:', error);
    res.status(500).json({
      success: false,
      error: { code: 'SERVER_ERROR', message: 'Ошибка сервера' }
    });
  }
});

// Логин
app.post('/auth/login', async (req, res) => {
  try {
    const { username, password } = req.body;
    
    const user = await User.findOne({ where: { username } });
    if (!user) {
      return res.json({
        success: false,
        error: { code: 'USER_NOT_FOUND', message: 'Пользователь не найден' }
      });
    }

    const passwordMatch = await user.validPassword(password);
    if (!passwordMatch) {
      return res.json({
        success: false,
        error: { code: 'INVALID_PASSWORD', message: 'Неверный пароль' }
      });
    }

    const token = jwt.sign({ 
      id: user.id, 
      role: user.role 
    }, process.env.JWT_SECRET, { expiresIn: '1h' });

    logger.info(`User logged in: ${user.id} - ${user.username}`);
    
    res.json({
      success: true,
      data: { 
        token,
        user: { id: user.id, username: user.username, email: user.email, role: user.role }
      }
    });

  } catch (error) {
    logger.error('Login error:', error);
    res.status(500).json({
      success: false,
      error: { code: 'SERVER_ERROR', message: 'Ошибка сервера' }
    });
  }
});

// Профиль пользователя
app.get('/users/profile', async (req, res) => {
  try {
    const token = req.headers.authorization?.replace('Bearer ', '');
    if (!token) {
      return res.status(401).json({
        success: false,
        error: { code: 'UNAUTHORIZED', message: 'Токен отсутствует' }
      });
    }

    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const user = await User.findByPk(decoded.id, {
      attributes: ['id', 'username', 'email', 'role']
    });

    if (!user) {
      return res.status(404).json({
        success: false,
        error: { code: 'USER_NOT_FOUND', message: 'Пользователь не найден' }
      });
    }

    res.json({ 
      success: true, 
      data: user 
    });

  } catch (error) {
    res.status(401).json({
      success: false,
      error: { code: 'UNAUTHORIZED', message: 'Недействительный токен' }
    });
  }
});

// Health check endpoint
app.get('/health', async (req, res) => {
  try {
    await sequelize.authenticate();
    res.json({ 
      status: 'OK', 
      service: 'users',
      database: 'connected',
      timestamp: new Date().toISOString()
    });
  } catch (error) {
    res.status(503).json({ 
      status: 'ERROR', 
      service: 'users',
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
    logger.info('✅ Connected to Users database');
    
    // Синхронизация с повторными попытками
    await sequelize.sync({ force: false });
    logger.info('✅ Users database synchronized');
  } catch (error) {
    logger.error('❌ Database connection failed, retrying in 5 seconds:', error.message);
    setTimeout(connectWithRetry, 5000);
  }
};

// Запуск сервера
const PORT = process.env.PORT || 3001;
app.listen(PORT, () => {
  logger.info(`🚀 Users service running on port ${PORT}`);
  // Отложенная инициализация БД
  setTimeout(connectWithRetry, 10000);
});