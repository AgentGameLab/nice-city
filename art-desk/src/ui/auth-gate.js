// 登录门禁、顶栏身份与队友/Agent 状态栏、愿望 Agent 路由选择器、Per-User Undo 确认弹窗。

function safeColor(hex, fallback = '#e6b45c') {
  return typeof hex === 'string' && /^#[0-9a-f]{3,8}$/i.test(hex.trim()) ? hex.trim() : fallback;
}

// 按 WCAG 相对亮度选择深/浅前景色，确保任何成员色头像文字都满足 AA 对比度
function inkForBg(hex) {
  const clean = safeColor(hex, '#e6b45c').replace('#', '');
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean.slice(0, 6);
  const r = parseInt(full.slice(0, 2), 16) / 255;
  const g = parseInt(full.slice(2, 4), 16) / 255;
  const b = parseInt(full.slice(4, 6), 16) / 255;
  const lin = (c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const luma = 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
  return luma > 0.36 ? '#181512' : '#f7f4ec';
}

function initialsOf(name, fallback = '?') {
  const s = String(name || '').trim();
  if (!s) return fallback;
  return Array.from(s)[0].toUpperCase();
}

export function createCollabUI({
  api,
  sceneId = 'sandbox',
  clientSessionId,
  onAuthenticated = () => {},
  onLoggedOut = () => {},
  onFollowToggle = () => {},
  onStopFollow = () => {},
  onAgentRouteChange = () => {},
  onAgentPresenceChange = () => {},
}) {
  const $ = (id) => document.getElementById(id);

  let currentUser = null;
  let authDisabled = false;
  let members = [];        // 来自 /api/auth/me
  let agentsStatus = [];   // 来自 /api/status / agent_status SSE / presence
  let selectedAgentId = null; // 用户手动选择的派单目标（null 表示自动路由给在线/默认 Agent）
  let mentionOverride = null; // 从输入框 @xxx 临时解析到的目标
  let onlineSnapshotReady = false;
  let prevOnlineById = new Map();

  function isOwnAgent(agent) {
    if (!agent) return false;
    if (currentUser?.userId && agent.ownerUserId) return agent.ownerUserId === currentUser.userId;
    return Boolean(currentUser?.defaultAgentId && agent.agentId === currentUser.defaultAgentId);
  }

  // ---------- 1. Agent 目录归并 ----------
  function getAllAgents() {
    const byId = new Map();
    for (const m of members) {
      for (const a of m.agents || []) {
        byId.set(a.agentId, {
          agentId: a.agentId,
          name: a.name || a.agentId,
          ownerUserId: m.userId,
          ownerName: m.name || m.userId,
          ownerColor: safeColor(m.color, '#e6b45c'),
          online: false,
          activeTicketId: null,
        });
      }
    }
    if (currentUser?.agents) {
      for (const a of currentUser.agents) {
        if (!byId.has(a.agentId)) {
          byId.set(a.agentId, {
            agentId: a.agentId,
            name: a.name || a.agentId,
            ownerUserId: currentUser.userId,
            ownerName: currentUser.name || currentUser.userId,
            ownerColor: safeColor(currentUser.color, '#e6b45c'),
            online: false,
            activeTicketId: null,
          });
        }
      }
    }
    for (const st of agentsStatus) {
      if (!st?.agentId) continue;
      const prev = byId.get(st.agentId) || {
        agentId: st.agentId,
        name: st.name || st.agentId,
        ownerUserId: st.ownerUserId || '',
        ownerName: st.ownerName || st.ownerUserId || '',
        ownerColor: safeColor(st.ownerColor, '#e6b45c'),
      };
      byId.set(st.agentId, {
        ...prev,
        name: st.name || prev.name,
        ownerUserId: st.ownerUserId || prev.ownerUserId,
        ownerName: st.ownerName || prev.ownerName,
        ownerColor: safeColor(st.ownerColor || prev.ownerColor, '#e6b45c'),
        online: !!st.online,
        scenes: st.scenes,
        lastSeenAt: st.lastSeenAt || null,
        activeTicketId: st.activeTicketId || null,
      });
    }
    const list = [...byId.values()];
    // 把当前登录人的默认 Agent 排在第一位
    const myDef = currentUser?.defaultAgentId;
    list.sort((a, b) => {
      if (a.agentId === myDef) return -1;
      if (b.agentId === myDef) return 1;
      if (a.ownerUserId === currentUser?.userId && b.ownerUserId !== currentUser?.userId) return -1;
      if (b.ownerUserId === currentUser?.userId && a.ownerUserId !== currentUser?.userId) return 1;
      return a.name.localeCompare(b.name, 'zh-CN');
    });
    return list;
  }

  function resolveEffectiveAgent() {
    const all = getAllAgents();
    if (!all.length) return null;
    if (mentionOverride) {
      const found = all.find((a) => a.agentId === mentionOverride.agentId) || mentionOverride;
      return { ...found, fromMention: true, manual: true };
    }
    if (selectedAgentId) {
      const manualHit = all.find((a) => a.agentId === selectedAgentId);
      if (manualHit) return { ...manualHit, fromMention: false, manual: true };
    }
    const def = currentUser?.defaultAgentId ? all.find((a) => a.agentId === currentUser.defaultAgentId) : null;
    if (def?.online) return { ...def, fromMention: false, manual: false };
    const ownOnline = all.find((a) => isOwnAgent(a) && a.online);
    if (ownOnline) return { ...ownOnline, fromMention: false, manual: false };
    const fallback = def || all.find((a) => a.online) || all[0];
    return fallback ? { ...fallback, fromMention: false, manual: false } : null;
  }

  // 解析输入框里的 @千夏 / @小毛 / @agentId
  function syncMentionFromInput(text) {
    const raw = String(text || '');
    const all = getAllAgents();
    let matched = null;
    const re = /(?:^|\s)@([^\s@，。！？、,.;:]+)/g;
    let m;
    while ((m = re.exec(raw)) !== null) {
      const token = m[1].trim().toLowerCase();
      if (!token) continue;
      const hit = all.find((a) =>
        a.agentId.toLowerCase() === token
        || a.name.toLowerCase() === token
        || a.ownerName.toLowerCase() === token
        || a.ownerUserId.toLowerCase() === token
      );
      if (hit) matched = hit;
    }
    const prevId = mentionOverride?.agentId || null;
    mentionOverride = matched;
    if ((mentionOverride?.agentId || null) !== prevId) {
      renderAgentRouteButton();
      onAgentRouteChange(resolveEffectiveAgent());
    }
    return matched;
  }

  // ---------- 2. 登录遮罩（#auth-gate） ----------
  const LAST_USER_KEY = 'wishdesk:lastUserId';
  const SESSION_TEAM_KEY = 'wishdesk:sessionTeamKey';
  const gateEl = $('auth-gate');
  const loginForm = $('auth-form');
  const whoSection = $('auth-who-section');
  const userField = $('auth-userid-field');
  const userInput = $('auth-userid');
  const passLabel = $('auth-password-label');
  const passInput = $('auth-password');
  const errorEl = $('auth-error');
  const submitBtn = $('auth-submit');
  const chipsEl = $('auth-member-chips');
  const feishuWrap = $('auth-feishu-wrap');

  let authMode = 'team_key';
  let chosenUserId = '';
  try { chosenUserId = localStorage.getItem(LAST_USER_KEY) || ''; } catch { /* 忽略 */ }

  function setLoginError(msg) {
    if (!errorEl) return;
    errorEl.textContent = msg || '';
    errorEl.hidden = !msg;
  }

  function selectLoginMember(userId) {
    chosenUserId = userId || '';
    if (userInput) userInput.value = chosenUserId;
    if (chipsEl) {
      for (const b of chipsEl.querySelectorAll('.auth-who-btn')) {
        const checked = b.dataset.userId === chosenUserId;
        b.setAttribute('aria-checked', String(checked));
        b.tabIndex = checked ? 0 : -1;
      }
    }
    try { if (chosenUserId) localStorage.setItem(LAST_USER_KEY, chosenUserId); } catch { /* 忽略 */ }
  }

  function renderMemberChips() {
    if (!chipsEl) return;
    chipsEl.replaceChildren();
    const hasMembers = members.length > 0;
    if (whoSection) whoSection.hidden = !hasMembers;
    if (userField) userField.hidden = hasMembers;
    if (!hasMembers) return;

    // 默认选中上次记住的成员，否则选第一个
    if (!members.some((m) => m.userId === chosenUserId)) {
      chosenUserId = members[0].userId;
    }
    if (userInput) userInput.value = chosenUserId;

    const btns = [];
    for (const m of members) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'auth-who-btn';
      btn.dataset.userId = m.userId;
      btn.setAttribute('role', 'radio');
      const checked = chosenUserId === m.userId;
      btn.setAttribute('aria-checked', String(checked));
      btn.tabIndex = checked ? 0 : -1;

      const color = safeColor(m.color, '#e6b45c');
      const avatar = document.createElement('span');
      avatar.className = 'auth-who-avatar';
      avatar.style.background = color;
      avatar.style.color = inkForBg(color);
      avatar.textContent = initialsOf(m.name || m.userId, '?');

      const label = document.createElement('span');
      label.className = 'auth-who-name';
      label.textContent = m.name || m.userId;

      const defAgent = (m.agents || []).find((a) => a.agentId === m.defaultAgentId) || (m.agents || [])[0];
      const sub = document.createElement('span');
      sub.className = 'auth-who-agent';
      sub.textContent = defAgent ? defAgent.name : m.userId;

      btn.append(avatar, label, sub);
      btn.addEventListener('click', () => {
        selectLoginMember(m.userId);
        setLoginError('');
        passInput?.focus();
      });
      btns.push(btn);
      chipsEl.append(btn);
    }

    // 键盘方向键切换成员头像
    for (let i = 0; i < btns.length; i++) {
      btns[i].addEventListener('keydown', (e) => {
        if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
        e.preventDefault();
        const step = (e.key === 'ArrowRight' || e.key === 'ArrowDown') ? 1 : -1;
        const next = btns[(i + step + btns.length) % btns.length];
        selectLoginMember(next.dataset.userId);
        next.focus();
      });
    }
  }

  function showLogin(meData = null, reason = '') {
    if (meData) {
      if (Array.isArray(meData.members)) members = meData.members;
      authMode = meData.authMode || 'team_key';
      const feishuOn = Boolean(meData.feishuEnabled || meData.providers?.feishu);
      if (feishuWrap) feishuWrap.hidden = !feishuOn;
    }
    const isTeamKey = authMode === 'team_key';
    if (passLabel) passLabel.textContent = isTeamKey ? '团队 Key' : '个人口令';
    if (passInput) passInput.placeholder = isTeamKey ? '输入团队 Key' : '输入个人登录口令';

    renderMemberChips();
    setLoginError(reason);
    if (gateEl) {
      gateEl.hidden = false;
      requestAnimationFrame(() => {
        if (members.length) passInput?.focus();
        else if (userInput && !userInput.value) userInput.focus();
        else passInput?.focus();
      });
    }
  }

  function hideLogin() {
    if (gateEl) gateEl.hidden = true;
    setLoginError('');
    if (passInput) passInput.value = '';
  }

  loginForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const userId = (members.length ? chosenUserId : userInput?.value.trim()) || userInput?.value.trim() || '';
    const secret = passInput?.value || '';
    if (!userId) {
      setLoginError('请先选择你的身份');
      return;
    }
    if (!secret) {
      setLoginError(authMode === 'team_key' ? '请输入团队 Key' : '请输入个人口令');
      passInput?.focus();
      return;
    }
    if (submitBtn) submitBtn.disabled = true;
    setLoginError('');
    try {
      const payload = authMode === 'team_key'
        ? { userId, teamKey: secret, password: secret }
        : { userId, password: secret };
      const res = await api.authLogin(payload);
      if (!res.ok) {
        setLoginError(res.data?.error || `登录失败（HTTP ${res.status}）`);
        passInput?.focus();
        passInput?.select();
        return;
      }
      try { localStorage.setItem(LAST_USER_KEY, userId); } catch { /* 忽略 */ }
      try { if (secret) sessionStorage.setItem(SESSION_TEAM_KEY, secret); } catch { /* 忽略 */ }
      const me = await api.authMe();
      const meData = me.ok && me.data ? me.data : { authenticated: true, user: res.data?.user || null, members };
      applyAuthState(meData);
      hideLogin();
      onAuthenticated(currentUser, meData);
    } catch {
      setLoginError('无法连接美术台服务，请检查网络或服务状态');
    } finally {
      if (submitBtn) submitBtn.disabled = false;
    }
  });

  // ---------- 3. 顶栏身份条（#collab-bar） ----------
  const collabBar = $('collab-bar');
  const meDot = $('me-dot');
  const meName = $('me-name');
  const logoutBtn = $('logout-btn');
  const peerAvatarsEl = $('peer-avatars');
  const stageAgentsEl = $('stage-agents');
  const followPill = $('follow-pill');
  const followText = $('follow-text');
  const followExitBtn = $('follow-exit-btn');
  const agentLightsBtn = $('agent-lights-btn');
  const agentLightsMenu = $('agent-lights-menu');
  const agentLightsList = $('agent-lights-list');

  logoutBtn?.addEventListener('click', async () => {
    logoutBtn.disabled = true;
    try {
      await api.authLogout();
    } finally {
      logoutBtn.disabled = false;
    }
    currentUser = null;
    selectedAgentId = null;
    mentionOverride = null;
    userConnectAgentId = null;
    onlineSnapshotReady = false;
    prevOnlineById = new Map();
    serverTeamKey = '';
    teamKeyFetchPromise = null;
    try { sessionStorage.removeItem(SESSION_TEAM_KEY); } catch { /* 忽略 */ }
    setMenuOpen($('agent-connect-menu'), $('session'), false);
    if (collabBar) collabBar.hidden = true;
    onLoggedOut();
    const me = await api.authMe();
    showLogin(me.ok ? me.data : null);
  });

  followExitBtn?.addEventListener('click', () => onStopFollow());

  function setMenuOpen(menuEl, btnEl, open) {
    if (!menuEl) return;
    menuEl.hidden = !open;
    if (btnEl) btnEl.setAttribute('aria-expanded', String(open));
  }

  agentLightsBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    const open = agentLightsMenu?.hidden;
    setMenuOpen(agentLightsMenu, agentLightsBtn, open);
    setMenuOpen($('say-agent-menu'), $('say-agent-btn'), false);
  });

  function applyAuthState(meData) {
    currentUser = meData?.user || null;
    authDisabled = !!meData?.authDisabled;
    if (Array.isArray(meData?.members)) members = meData.members;
    if (collabBar) collabBar.hidden = !currentUser && !authDisabled;
    if (meDot) meDot.style.background = safeColor(currentUser?.color, '#e6b45c');
    if (meName) meName.textContent = currentUser?.name || currentUser?.userId || (authDisabled ? '本地模式' : '未登录');
    if (logoutBtn) logoutBtn.hidden = authDisabled || !currentUser;
    renderAgentLights();
    renderAgentRouteButton();
    if (currentUser || authDisabled) {
      ensureTeamKey();
    }
  }

  function renderPeers(allUsers, followingSessionId) {
    if (!peerAvatarsEl) return;
    const peers = (Array.isArray(allUsers) ? allUsers : []).filter((u) => u?.clientSessionId && u.clientSessionId !== clientSessionId);
    peerAvatarsEl.replaceChildren();
    peerAvatarsEl.hidden = !peers.length;
    for (const u of peers) {
      const color = safeColor(u.color, '#7fcec6');
      const active = followingSessionId === u.clientSessionId;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `peer-avatar${active ? ' following' : ''}`;
      btn.style.background = color;
      btn.style.color = inkForBg(color);
      btn.textContent = initialsOf(u.name || u.userId, '队');
      const statusHint = u.draggingNodeId ? ' · 拖拽物体中' : (u.selectedNodeIds?.length ? ' · 选中物体' : '');
      btn.title = active
        ? `正在跟随 ${u.name || u.userId} 的视角（点击退出）`
        : `点击跟随 ${u.name || u.userId} 的视角${statusHint}`;
      btn.setAttribute('aria-label', btn.title);
      btn.setAttribute('aria-pressed', String(active));
      btn.addEventListener('click', () => onFollowToggle(u.clientSessionId));
      peerAvatarsEl.append(btn);
    }
  }

  function renderFollowBanner(targetUser) {
    if (!followPill) return;
    followPill.hidden = !targetUser;
    if (targetUser && followText) {
      followText.textContent = `跟随 ${targetUser.name || targetUser.userId}`;
    }
  }

  function renderStageAgents(effectiveAgent) {
    if (!stageAgentsEl) return;
    const agents = getAllAgents().filter((a) =>
      a.online && (!a.scenes?.length || a.scenes.includes('*') || a.scenes.includes(sceneId)));
    const buttons = new Map([...stageAgentsEl.children].map((btn) => [btn.dataset.agentId, btn]));
    for (const [index, agent] of agents.entries()) {
      let btn = buttons.get(agent.agentId);
      if (!btn) {
        btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'stage-agent';
        btn.dataset.agentId = agent.agentId;
        const statusDot = document.createElement('span');
        statusDot.className = 'stage-agent-status';
        statusDot.setAttribute('aria-hidden', 'true');
        const ownerDot = document.createElement('span');
        ownerDot.className = 'member-dot';
        ownerDot.setAttribute('aria-hidden', 'true');
        btn.append(statusDot, ownerDot, document.createElement('span'));
        btn.addEventListener('click', () => {
          selectedAgentId = agent.agentId;
          renderAgentLights();
          renderAgentRouteButton();
          onAgentRouteChange(resolveEffectiveAgent());
          $('say-input')?.focus();
        });
      }
      btn.children[1].style.background = agent.ownerColor;
      btn.lastElementChild.textContent = `${agent.name} ${agent.activeTicketId ? '施工中' : '在场'}`;
      btn.setAttribute('aria-pressed', String(effectiveAgent?.agentId === agent.agentId));
      const current = stageAgentsEl.children[index];
      if (current !== btn) stageAgentsEl.insertBefore(btn, current ?? null);
      buttons.delete(agent.agentId);
    }
    for (const btn of buttons.values()) btn.remove();
    stageAgentsEl.hidden = !agents.length;
  }

  function renderAgentLights() {
    const all = getAllAgents();
    const onlineList = all.filter((a) => a.online);
    const onlineCount = onlineList.length;

    if (agentLightsBtn) {
      const dotsWrap = document.createElement('span');
      dotsWrap.className = 'agent-mini-dots';
      dotsWrap.setAttribute('aria-hidden', 'true');
      for (const a of all.slice(0, 6)) {
        const d = document.createElement('span');
        d.className = `agent-mini-dot${a.online ? ' on' : ''}`;
        if (a.online) d.style.background = '#56cf80';
        dotsWrap.append(d);
      }
      const txt = document.createElement('span');
      txt.className = 'tabular';
      if (onlineCount > 0 && onlineCount <= 2) {
        const names = onlineList.map((a) => a.name).join('、');
        txt.textContent = `${names} · ${onlineCount}/${all.length}`;
      } else {
        txt.textContent = all.length ? `Agent ${onlineCount}/${all.length}` : 'Agent';
      }
      agentLightsBtn.replaceChildren(dotsWrap, txt);
      agentLightsBtn.title = all.length
        ? `各成员 Agent 状态（${onlineCount}/${all.length} 在线），点击展开`
        : '查看 Agent 在线状态';
    }

    if (agentLightsList) {
      agentLightsList.replaceChildren();
      if (!all.length) {
        agentLightsList.append(Object.assign(document.createElement('div'), { className: 'agent-empty', textContent: '暂无已配置 Agent' }));
      } else {
        const eff = resolveEffectiveAgent();
        for (const a of all) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'agent-row';
          btn.setAttribute('role', 'menuitemradio');
          btn.setAttribute('aria-checked', String(eff?.agentId === a.agentId));
          const left = document.createElement('span');
          left.className = 'agent-row-main';
          const ownerDot = document.createElement('span');
          ownerDot.className = 'member-dot';
          ownerDot.style.background = a.ownerColor;
          const label = document.createElement('span');
          label.className = 'agent-row-name';
          label.textContent = a.ownerName ? `${a.ownerName} · ${a.name}` : a.name;
          left.append(ownerDot, label);

          const st = document.createElement('span');
          st.className = `agent-state${a.online ? ' online' : ' offline'}`;
          st.textContent = a.activeTicketId ? '忙碌' : (a.online ? '在线' : '离线');
          btn.append(left, st);

          btn.addEventListener('click', () => {
            selectedAgentId = a.agentId;
            setMenuOpen(agentLightsMenu, agentLightsBtn, false);
            renderAgentLights();
            renderAgentRouteButton();
            onAgentRouteChange(resolveEffectiveAgent());
          });
          agentLightsList.append(btn);
        }
      }
    }
  }

  // ---------- 4. 愿望输入框 Agent 路由选择（#say-agent-*） ----------
  const routeBtn = $('say-agent-btn');
  const routeMenu = $('say-agent-menu');
  const routeList = $('say-agent-list');

  routeBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    const open = routeMenu?.hidden;
    setMenuOpen(routeMenu, routeBtn, open);
    setMenuOpen(agentLightsMenu, agentLightsBtn, false);
    if (open) renderAgentRouteMenu();
  });

  function renderAgentRouteButton() {
    const eff = resolveEffectiveAgent();
    renderStageAgents(eff);
    if (!routeBtn) return;
    if (!eff) {
      routeBtn.hidden = true;
      return;
    }
    routeBtn.hidden = false;
    const isMine = isOwnAgent(eff);
    const dot = document.createElement('span');
    dot.className = `route-dot${eff.online ? ' online' : ''}`;
    dot.setAttribute('aria-hidden', 'true');
    const txt = document.createElement('span');
    txt.className = 'route-label';
    txt.textContent = eff.fromMention
      ? `@${eff.name}`
      : (isMine ? `发给 ${eff.name}` : `转派 @${eff.name}`);
    const caret = document.createElement('span');
    caret.className = 'route-caret';
    caret.setAttribute('aria-hidden', 'true');
    caret.textContent = '▾';
    routeBtn.replaceChildren(dot, txt, caret);
    routeBtn.dataset.cross = String(!isMine || eff.fromMention);
    routeBtn.title = `${eff.ownerName ? `${eff.ownerName} 的 ` : ''}${eff.name}（${eff.online ? '在线' : '离线，发送后自动入队'}）· 点击切换或输入 @名字 跨人派单`;
    renderAgentRouteMenu();
  }

  function renderAgentRouteMenu() {
    if (!routeList) return;
    const all = getAllAgents();
    const eff = resolveEffectiveAgent();
    routeList.replaceChildren();
    for (const a of all) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'agent-row';
      btn.setAttribute('role', 'menuitemradio');
      btn.setAttribute('aria-checked', String(eff?.agentId === a.agentId));
      const left = document.createElement('span');
      left.className = 'agent-row-main';
      const ownerDot = document.createElement('span');
      ownerDot.className = 'member-dot';
      ownerDot.style.background = a.ownerColor;
      const isDefault = a.agentId === currentUser?.defaultAgentId;
      const label = document.createElement('span');
      label.className = 'agent-row-name';
      label.textContent = isDefault ? `${a.name}（我的默认）` : `${a.ownerName ? `${a.ownerName} · ` : ''}${a.name}`;
      left.append(ownerDot, label);

      const st = document.createElement('span');
      st.className = `agent-state${a.online ? ' online' : ' offline'}`;
      st.textContent = a.online ? '在线' : '离线';
      btn.append(left, st);

      btn.addEventListener('click', () => {
        selectedAgentId = a.agentId;
        setMenuOpen(routeMenu, routeBtn, false);
        renderAgentLights();
        renderAgentRouteButton();
        onAgentRouteChange(resolveEffectiveAgent());
        $('say-input')?.focus();
      });
      routeList.append(btn);
    }
  }

  // ---------- 5. 顶栏「接入我的 Agent」浮层（#session -> #agent-connect-menu） ----------
  const sessionBtn = $('session');
  const connectMenu = $('agent-connect-menu');
  const connectStatusBadge = $('connect-status-badge');
  const connectPicker = $('connect-agent-picker');
  const connectTabs = [...document.querySelectorAll('#connect-tabs [role="tab"]')];
  const connectIncludeKey = $('connect-include-key');
  const connectKeyHint = $('connect-key-hint');
  const connectPreview = $('connect-preview');
  const connectCopyBtn = $('connect-copy-btn');

  let connectTab = 'prompt'; // 'prompt' | 'ps'
  let userConnectAgentId = null; // 仅在用户主动点选 chip 时锁定
  let connectKeyTouched = false;
  let copyFeedbackTimer = null;
  let serverTeamKey = '';
  let teamKeyFetchPromise = null;

  function getCachedTeamKey() {
    if (serverTeamKey) return serverTeamKey;
    try { return sessionStorage.getItem(SESSION_TEAM_KEY) || ''; } catch { return ''; }
  }

  async function ensureTeamKey() {
    const existing = getCachedTeamKey();
    if (existing) return existing;
    if (!currentUser && !authDisabled) return '';
    if (!api?.agentConnect) return '';
    if (teamKeyFetchPromise) return teamKeyFetchPromise;
    teamKeyFetchPromise = (async () => {
      try {
        const res = await api.agentConnect();
        const key = (res?.ok && typeof res.data?.teamKey === 'string') ? res.data.teamKey.trim() : '';
        if (key) {
          serverTeamKey = key;
          try { sessionStorage.setItem(SESSION_TEAM_KEY, key); } catch { /* 忽略 */ }
          if (connectMenu && !connectMenu.hidden) renderConnectMenu();
        }
        return key;
      } catch {
        return '';
      } finally {
        teamKeyFetchPromise = null;
      }
    })();
    return teamKeyFetchPromise;
  }

  function getMyOwnAgents() {
    const all = getAllAgents();
    if (!currentUser?.userId) return all;
    const mine = all.filter((a) => a.ownerUserId === currentUser.userId);
    return mine.length ? mine : all;
  }

  function resolveConnectAgent() {
    const mine = getMyOwnAgents();
    if (!mine.length) {
      return {
        agentId: currentUser?.defaultAgentId || 'my-agent',
        name: currentUser?.defaultAgentId || '我的 Agent',
        online: false,
      };
    }
    return (userConnectAgentId && mine.find((a) => a.agentId === userConnectAgentId))
      || (selectedAgentId && mine.find((a) => a.agentId === selectedAgentId))
      || mine.find((a) => a.online)
      || mine.find((a) => a.agentId === currentUser?.defaultAgentId)
      || mine[0];
  }

  function buildConnectText(tab, agent, keyDisplay) {
    const origin = location.origin;
    const agentId = agent?.agentId || 'my-agent';
    if (tab === 'ps') {
      return [
        `$env:WISHDESK_URL = "${origin}"`,
        `$env:WISHDESK_TEAM_KEY = "${keyDisplay}"`,
        `$env:WISHDESK_AGENT_ID = "${agentId}"`,
        `$env:WISHDESK_SCENE = "${sceneId}"`,
        'node art-desk/tools/wishdesk-gai-bridge.mjs watch',
      ].join('\n');
    }
    return [
      '请帮我接入团队的线上美术台（WishDesk），自动监听并实现我在画布里发出的愿望：',
      '',
      `- 美术台地址：${origin}`,
      `- 目标场景：${sceneId}`,
      `- 你的 Agent ID：${agentId}`,
      `- 团队 Key：${keyDisplay}`,
      '',
      '接入方式（二选一）：',
      '1. 本机已有 AgentGameLab/art-desk 仓库：',
      '   先阅读仓库内的 art-desk/skills/wishdesk-collab/SKILL.md，配好环境变量 WISHDESK_URL、WISHDESK_TEAM_KEY、WISHDESK_AGENT_ID、WISHDESK_SCENE 后运行：',
      '   node art-desk/tools/wishdesk-gai-bridge.mjs watch',
      '2. 本机尚未拉取仓库：',
      '   直接通过标准 HTTP/SSE 接口接入（完整说明与步骤见下方链接）：',
      `   - 接入指南：${origin}/art-desk/skills/wishdesk-collab/SKILL.md`,
      `   - 接口说明：${origin}/art-desk/docs/wishdesk-gai.md`,
      `   携带请求头 Authorization: Bearer ${keyDisplay} 与 X-Agent-Id: ${agentId} 连接 ${origin}/api/gai/wishdesk/${sceneId}/stream（拉取状态 /state、提交操作 /action）。`,
      '',
      '连上后告诉我一声，收到 X-Your-Turn: 1 时按工单与红圈截图帮我完成造景。',
    ].join('\n');
  }

  function renderConnectMenu() {
    if (!connectMenu) return;
    const mine = getMyOwnAgents();
    const agent = resolveConnectAgent();

    if (connectStatusBadge) {
      const online = !!agent?.online;
      connectStatusBadge.className = `agent-state${online ? ' online' : ' offline'}`;
      connectStatusBadge.textContent = online ? `${agent.name} 在线` : `${agent?.name || 'Agent'} 离线`;
    }

    if (connectPicker) {
      connectPicker.replaceChildren();
      connectPicker.hidden = mine.length <= 1;
      for (const a of mine) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'chip';
        btn.setAttribute('aria-pressed', String(a.agentId === agent.agentId));
        btn.textContent = `${a.name} (${a.agentId})${a.online ? ' · 在线' : ''}`;
        btn.addEventListener('click', () => {
          userConnectAgentId = a.agentId;
          renderConnectMenu();
        });
        connectPicker.append(btn);
      }
    }

    const cachedKey = getCachedTeamKey();
    if (connectIncludeKey && !connectKeyTouched) {
      connectIncludeKey.checked = !!cachedKey;
    }
    const wantKey = connectIncludeKey ? connectIncludeKey.checked : !!cachedKey;
    const keyDisplay = wantKey && cachedKey ? cachedKey : '<填入团队Key>';

    if (connectKeyHint) {
      if (wantKey && !cachedKey) {
        connectKeyHint.textContent = '当前为历史登录态恢复，本标签页未缓存团队 Key；已用 <填入团队Key> 占位，可手动替换或重新登录后自动带入。';
        connectKeyHint.hidden = false;
      } else if (!wantKey && cachedKey) {
        connectKeyHint.textContent = '已隐藏团队 Key（适合录屏/分享），复制后请单独补充真实 Key。';
        connectKeyHint.hidden = false;
      } else {
        connectKeyHint.hidden = true;
      }
    }

    if (connectPreview) {
      connectPreview.value = buildConnectText(connectTab, agent, keyDisplay);
    }

    if (connectCopyBtn && connectCopyBtn.dataset.copied !== 'true') {
      connectCopyBtn.textContent = connectTab === 'ps' ? '复制 PowerShell 命令' : '一键复制给 Agent';
    }
  }

  function setConnectTab(tab, focusTab = false) {
    connectTab = tab === 'ps' ? 'ps' : 'prompt';
    for (const btn of connectTabs) {
      const active = btn.dataset.ctab === connectTab;
      btn.setAttribute('aria-selected', String(active));
      btn.tabIndex = active ? 0 : -1;
      if (active && focusTab) btn.focus();
    }
    if (connectCopyBtn) {
      clearTimeout(copyFeedbackTimer);
      connectCopyBtn.dataset.copied = 'false';
    }
    renderConnectMenu();
  }

  for (const [idx, btn] of connectTabs.entries()) {
    btn.addEventListener('click', () => setConnectTab(btn.dataset.ctab));
    btn.addEventListener('keydown', (e) => {
      if (!['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
      e.preventDefault();
      const next = (idx + (e.key === 'ArrowRight' ? 1 : -1) + connectTabs.length) % connectTabs.length;
      setConnectTab(connectTabs[next].dataset.ctab, true);
    });
  }

  connectIncludeKey?.addEventListener('change', () => {
    connectKeyTouched = true;
    renderConnectMenu();
  });

  async function copyTextSafe(text) {
    if (navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch { /* fallback below */ }
    }
    if (connectPreview) {
      connectPreview.focus();
      connectPreview.select();
      try { return document.execCommand('copy'); } catch { return false; }
    }
    return false;
  }

  connectCopyBtn?.addEventListener('click', async () => {
    if (!connectPreview) return;
    const ok = await copyTextSafe(connectPreview.value);
    clearTimeout(copyFeedbackTimer);
    if (ok) {
      connectCopyBtn.dataset.copied = 'true';
      connectCopyBtn.textContent = '已复制 ✓';
      copyFeedbackTimer = setTimeout(() => {
        connectCopyBtn.dataset.copied = 'false';
        connectCopyBtn.textContent = connectTab === 'ps' ? '复制 PowerShell 命令' : '一键复制给 Agent';
      }, 2400);
    } else {
      connectCopyBtn.textContent = '请按 Ctrl+C 复制上方内容';
      connectPreview.focus();
      connectPreview.select();
    }
  });

  sessionBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    const open = connectMenu?.hidden;
    setMenuOpen(connectMenu, sessionBtn, open);
    if (open) {
      setMenuOpen(agentLightsMenu, agentLightsBtn, false);
      setMenuOpen(routeMenu, routeBtn, false);
      connectKeyTouched = false;
      renderConnectMenu();
      if (!getCachedTeamKey()) ensureTeamKey();
      requestAnimationFrame(() => connectCopyBtn?.focus());
    }
  });

  addEventListener('pointerdown', (e) => {
    if (agentLightsMenu && !agentLightsMenu.hidden && !agentLightsMenu.contains(e.target) && !agentLightsBtn?.contains(e.target)) {
      setMenuOpen(agentLightsMenu, agentLightsBtn, false);
    }
    if (routeMenu && !routeMenu.hidden && !routeMenu.contains(e.target) && !routeBtn?.contains(e.target)) {
      setMenuOpen(routeMenu, routeBtn, false);
    }
    if (connectMenu && !connectMenu.hidden && !connectMenu.contains(e.target) && !sessionBtn?.contains(e.target)) {
      setMenuOpen(connectMenu, sessionBtn, false);
    }
  });

  // ---------- 6. Per-User Undo 确认弹窗（#confirm-dialog） ----------
  const confirmModal = $('confirm-dialog');
  const confirmTitle = $('confirm-title');
  const confirmBody = $('confirm-body');
  const confirmCancel = $('confirm-cancel');
  const confirmOk = $('confirm-ok');

  function confirmUndo(payload) {
    if (!confirmModal) return Promise.resolve(false);
    return new Promise((resolve) => {
      const touched = Array.isArray(payload?.touchedBy) ? payload.touchedBy : [];
      if (confirmTitle) confirmTitle.textContent = '撤销将影响队友近期修改';
      if (confirmBody) {
        confirmBody.replaceChildren();
        const lead = document.createElement('p');
        lead.textContent = `你即将撤销自己的操作「${payload?.targetLabel || `rev ${payload?.targetRev ?? '?'}`}」，但期间以下队友修改过相关物体：`;
        confirmBody.append(lead);

        if (touched.length) {
          const ul = document.createElement('ul');
          ul.className = 'confirm-list';
          for (const t of touched) {
            const li = document.createElement('li');
            const count = Array.isArray(t.nodes) ? t.nodes.length : 0;
            li.textContent = `${t.authorName || t.authorId || '队友'}（rev ${t.rev ?? '?'}${count ? ` · ${count} 个物体` : ''}）`;
            ul.append(li);
          }
          confirmBody.append(ul);
        }

        const note = document.createElement('p');
        note.className = 'confirm-note';
        note.textContent = '是否仍要连带撤回这些改动？';
        confirmBody.append(note);
      }

      const prevFocus = document.activeElement;
      const done = (ok) => {
        confirmModal.hidden = true;
        confirmCancel?.removeEventListener('click', onCancel);
        confirmOk?.removeEventListener('click', onOk);
        confirmModal.removeEventListener('click', onBackdrop);
        removeEventListener('keydown', onKey);
        if (prevFocus && typeof prevFocus.focus === 'function') prevFocus.focus();
        resolve(ok);
      };
      const onCancel = () => done(false);
      const onOk = () => done(true);
      const onBackdrop = (e) => { if (e.target === confirmModal) done(false); };
      const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); done(false); } };

      confirmCancel?.addEventListener('click', onCancel);
      confirmOk?.addEventListener('click', onOk);
      confirmModal.addEventListener('click', onBackdrop);
      addEventListener('keydown', onKey);

      confirmModal.hidden = false;
      requestAnimationFrame(() => confirmCancel?.focus());
    });
  }

  function setAgentsStatus(list) {
    if (!Array.isArray(list)) return;
    const prevEffId = resolveEffectiveAgent()?.agentId || null;
    const enteredIds = new Set();
    const leftIds = new Set();
    if (onlineSnapshotReady) {
      for (const st of list) {
        if (!st?.agentId) continue;
        const wasOnline = prevOnlineById.get(st.agentId) === true;
        const nowOnline = !!st.online;
        if (!wasOnline && nowOnline) enteredIds.add(st.agentId);
        else if (wasOnline && !nowOnline) leftIds.add(st.agentId);
      }
    }
    prevOnlineById = new Map(list.filter((s) => s?.agentId).map((s) => [s.agentId, !!s.online]));
    const isInitial = !onlineSnapshotReady;
    onlineSnapshotReady = true;

    agentsStatus = list;
    const allNow = getAllAgents();
    const entered = allNow.filter((a) => enteredIds.has(a.agentId)).map((a) => ({ ...a, isOwn: isOwnAgent(a) }));
    const left = allNow.filter((a) => leftIds.has(a.agentId)).map((a) => ({ ...a, isOwn: isOwnAgent(a) }));

    // 本人名下 Agent 新入场时，若原先手选的目标处于离线态，自动松开并切给刚上线的自家 Agent
    const enteredOwn = entered.find((a) => a.isOwn);
    if (enteredOwn && selectedAgentId) {
      const curManual = allNow.find((a) => a.agentId === selectedAgentId);
      if (!curManual?.online) selectedAgentId = enteredOwn.agentId;
    }

    renderAgentLights();
    renderAgentRouteButton();
    if (connectMenu && !connectMenu.hidden) renderConnectMenu();

    const nextEff = resolveEffectiveAgent();
    if ((nextEff?.agentId || null) !== prevEffId) {
      onAgentRouteChange(nextEff);
    }
    if (entered.length || left.length || isInitial) {
      onAgentPresenceChange({
        entered,
        left,
        isInitial,
        effectiveAgent: nextEff ? { ...nextEff, isOwn: isOwnAgent(nextEff) } : null,
        allAgents: allNow,
      });
    }
  }

  function closeConnectMenu() {
    if (!connectMenu || connectMenu.hidden) return false;
    setMenuOpen(connectMenu, sessionBtn, false);
    return true;
  }

  function closeMenus() {
    let closed = closeConnectMenu();
    if (closed) sessionBtn?.focus();
    if (agentLightsMenu && !agentLightsMenu.hidden) {
      setMenuOpen(agentLightsMenu, agentLightsBtn, false);
      closed = true;
    }
    if (routeMenu && !routeMenu.hidden) {
      setMenuOpen(routeMenu, routeBtn, false);
      closed = true;
    }
    return closed;
  }

  return {
    applyAuthState,
    showLogin,
    hideLogin,
    renderPeers,
    renderFollowBanner,
    setAgentsStatus,
    syncMentionFromInput,
    getEffectiveAgent: resolveEffectiveAgent,
    confirmUndo,
    closeConnectMenu,
    closeMenus,
    getUser: () => currentUser,
  };
}
