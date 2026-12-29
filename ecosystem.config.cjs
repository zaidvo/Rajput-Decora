module.exports = {
  apps: [
    {
      name: 'rajput-decora',
      cwd: './backend',
      script: 'server.js',
      instances: 1,
      autorestart: true,
      max_memory_restart: '512M',
      env: {
        NODE_ENV: 'production',
        PORT: 4000,
      },
    },
  ],
};
