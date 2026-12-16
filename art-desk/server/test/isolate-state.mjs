import os from 'node:os';
import path from 'node:path';
// 测试的 reset() 会删 stateDir：指到临时目录，不碰真服务的 art-desk/.state
process.env.ART_DESK_STATE ??= path.join(os.tmpdir(), `art-desk-test-state-${process.pid}`);
// 既有旧测试未带登录 Cookie；专门测试鉴权的用例显式传 authDisabled: false
process.env.WISH_AUTH_DISABLED ??= '1';
// 公网模式默认开启种子登录邀请码门禁；旧测试不带邀请码，专测门禁的用例显式传 loginInviteRequired: true
process.env.UGC_LOGIN_INVITE_REQUIRED ??= '0';
