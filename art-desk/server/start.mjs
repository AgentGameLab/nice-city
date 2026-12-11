// 常驻入口：PM2 等进程管理器会包一层启动器，server.mjs 的入口判断在那里不成立，所以由这里显式启动。
// 用法：pm2 start art-desk/server/start.mjs --name art-desk -- --port 8790
import { start } from './server.mjs';

await start();
