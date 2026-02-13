module.exports = {
    apps: [{
        name: "cognix-proxy",
        script: "./index.js",
        // Options
        watch: false,
        max_memory_restart: "500M",
        autorestart: true,
        // Env Vars (if not loading from .env file directly, but dotenv handles it)
        env: {
            NODE_ENV: "production",
        },
        // Specify standard .env file if PM2 needs to load it before startup?
        // Usually dotenv inside index.js handles it.
    }]
};
