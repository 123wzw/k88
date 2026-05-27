const { Pool } = require('pg');
const fs = require('fs');
const path = require('path');

const pool = new Pool({
    host: process.env.PGHOST || 'localhost',
    port: process.env.PGPORT || 5432,
    database: process.env.PGDATABASE || 'pipe_burst',
    user: process.env.PGUSER || 'postgres',
    password: process.env.PGPASSWORD || 'postgres'
});

async function initDatabase() {
    try {
        const sql = fs.readFileSync(path.join(__dirname, 'init.sql'), 'utf8');
        await pool.query(sql);
        console.log('数据库初始化成功');
    } catch (err) {
        console.error('数据库初始化失败:', err.message);
        process.exit(1);
    } finally {
        await pool.end();
    }
}

initDatabase();
