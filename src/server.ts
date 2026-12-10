import app from './app.js';
import { config } from './config/config.js';

const PORT = config.portNumber || 5000;

const main = async () => {
  try {
    const server = app.listen(PORT, () => {
      console.log(`Night Watch server is running on port: ${PORT}`);
    });

    server.on('error', (err) => {
      console.error('Server failed with:', err);
      process.exit(1);
    });
  } catch (err) {
    console.error('Error occurred starting the server:', err);
    process.exit(1);
  }
};

void main();
