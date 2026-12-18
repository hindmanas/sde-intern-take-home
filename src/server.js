'use strict';

const { createApp } = require('./app');
const store = require('./store');

const PORT = Number(process.env.PORT) || 3000;

store.load();
createApp().listen(PORT, () => {
  console.log(`Alcovia tool service listening on http://localhost:${PORT}`);
  console.log(`Action log: ${store.LOG_PATH}`);
});
