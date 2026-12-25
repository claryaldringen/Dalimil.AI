// PM2 process of the production server (docs/deployment.md). `next start`
// reads .env.local from the checkout itself.
module.exports = {
  apps: [
    {
      name: "dalimil",
      script: "node_modules/next/dist/bin/next",
      args: "start -H 127.0.0.1 -p 3008",
      cwd: "/opt/dalimil",
      env: { NODE_ENV: "production" },
      instances: 1,
      exec_mode: "fork",
      max_memory_restart: "1500M",
      log_date_format: "YYYY-MM-DD HH:mm:ss",
      merge_logs: true,
    },
  ],
};
