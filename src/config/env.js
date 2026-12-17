const dotenv = require('dotenv');
const path = require('path');

dotenv.config({ path: path.resolve(__dirname, '../../.env') });
dotenv.config({ path: path.resolve(process.cwd(), '.env') });

const env = {
  NODE_ENV: process.env.NODE_ENV || 'development',
  PORT: parseInt(process.env.PORT, 10) || 5000,
  MONGODB_URI: process.env.MONGODB_URI || 'mongodb://localhost:27017/skdc',
  JWT_SECRET: process.env.JWT_SECRET || require('node:crypto').randomBytes(32).toString('hex'),
  LABORATORY_ID: process.env.LABORATORY_ID || '',
  CLIENT_URL: process.env.CLIENT_URL ? process.env.CLIENT_URL.split(',').map((url) => url.trim()) : ['http://localhost:5173', 'http://localhost:3000'],
  EMAILJS_SERVICE_ID: process.env.EMAILJS_SERVICE_ID || '',
  EMAILJS_TEMPLATE_ID: process.env.EMAILJS_TEMPLATE_ID || '',
  EMAILJS_PUBLIC_KEY: process.env.EMAILJS_PUBLIC_KEY || process.env.EMAILJS_USER_ID || '',
  EMAILJS_PRIVATE_KEY: process.env.EMAILJS_PRIVATE_KEY || process.env.EMAILJS_ACCESS_TOKEN || '',
};

if (env.NODE_ENV === 'production') {
  if (!process.env.JWT_SECRET || env.JWT_SECRET.length < 32 || env.JWT_SECRET.startsWith('replace_with_')) {
    throw new Error('Set a random JWT_SECRET of at least 32 characters');
  }
  if (!process.env.CLIENT_URL || env.CLIENT_URL.some(origin => !origin.startsWith('https://') || new URL(origin).origin !== origin)) {
    throw new Error('CLIENT_URL must list exact HTTPS origins in production');
  }
}

module.exports = env;
