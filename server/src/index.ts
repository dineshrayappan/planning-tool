import app, { ensureDB } from './app';
import { startIotPoller } from './services/iotPoller';

const PORT = Number(process.env.PORT) || 4000;

ensureDB()
  .then(() => {
    app.listen(PORT, () => {
      console.log(`Smart Production Planning API running on http://localhost:${PORT}`);
      startIotPoller();
    });
  })
  .catch((err) => {
    console.error('Failed to connect to MongoDB:', err);
    process.exit(1);
  });
