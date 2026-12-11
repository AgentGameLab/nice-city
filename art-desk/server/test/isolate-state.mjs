import os from 'node:os';
import path from 'node:path';
// 测试的 reset() 会删 stateDir：指到临时目录，不碰真服务的 art-desk/.state
process.env.ART_DESK_STATE ??= path.join(os.tmpdir(), `art-desk-test-state-${process.pid}`);
// 既有旧测试未带登录 Cookie；专门测试鉴权的用例显式传 authDisabled: false
process.env.WISH_AUTH_DISABLED ??= '1';
