import { createHmac } from 'node:crypto';
import { mailbox, createCityMail } from './city-mail.mjs';

const weights = { explorer: 30, participant: 20, creator_new: 20, creator_active: 20, collaborator: 10 };
const cohorts = Object.keys(weights);
const choices = {
  primaryIntent: ['explore', 'participate', 'create', 'collaborate', 'curious'],
  agentReadiness: ['play_only', 'chat_only', 'agent_new', 'agent_active', 'agent_builder'],
  playDevice: ['windows', 'mac', 'iphone_ipad', 'android', 'linux_other', 'unsure'],
  availability: ['within_48h', 'within_7d', 'later'],
  discoverySource: ['ai_assistant', 'github', 'community', 'social', 'friend', 'search', 'other'],
  discoveryDetail: ['chatgpt', 'perplexity', 'deepseek', 'doubao', 'kimi', 'claude', 'gemini', 'zhihu_zhida', 'yuanbao', 'grok', 'other'],
  uiLocale: ['zh-CN', 'en', 'ja'],
  applyDevice: ['desktop', 'mobile', 'unknown'],
  browserFamily: ['chrome', 'safari', 'firefox', 'edge', 'wechat', 'other'],
  guestStayBucket: ['none', 'under_1m', '1m_to_5m', 'over_5m'],
};
const tools = ['codex', 'claude_code', 'antigravity_gemini', 'cursor', 'openclaw', 'custom_workflow', 'other', 'unsure'];
const entries = ['welcome_modal', 'standalone_apply', 'guest_machine', 'claim_plot', 'connect_agent', 'wardrobe', 'action'];
const flags = ['feedbackOptIn', 'gpuApiAvailable', 'sceneLoaded', 'guestTriedMachine'];
const fields = new Set([...Object.keys(choices), ...flags, 'email', 'agentTools', 'firstIdea', 'contactBackup',
  'website', 'entryWorld', 'entryPoint', 'campaign',
  'referrerHost', 'aiEngine', 'utmSource', 'utmMedium', 'landingPath', 'attributionSessionId']);

function cohortOf({ primaryIntent, agentReadiness }) {
  if (primaryIntent === 'collaborate') return 'collaborator';
  if (primaryIntent === 'participate') return 'participant';
  if (primaryIntent !== 'create') return 'explorer';
  return ['agent_active', 'agent_builder'].includes(agentReadiness) ? 'creator_active' : 'creator_new';
}

function readiness(row) {
  return Number(row.availability === 'within_48h') + Number(row.guestTriedMachine) + Number(row.feedbackOptIn);
}

// Allocate each seat to the largest deficit. Empty default buckets release seats;
// explicit quotas are hard caps (an omitted cohort gets zero).
function select(rows, { limit, quotas, batchId }, hash) {
  const buckets = cohorts.map(cohort => {
    const candidates = rows.filter(row => row.cohort === cohort);
    return { candidates, weight: (quotas ?? weights)[cohort] ?? 0, count: 0,
      cap: Math.min(candidates.length, quotas ? quotas[cohort] ?? 0 : Infinity) };
  });
  const sum = buckets.reduce((n, b) => n + b.weight, 0);
  for (let i = 1; i <= limit; i++) {
    let next, best = -Infinity;
    for (const bucket of buckets) {
      const deficit = i * bucket.weight - bucket.count * sum;
      if (bucket.count < bucket.cap && deficit > best) { next = bucket; best = deficit; }
    }
    if (!next) break;
    next.count++;
  }
  return buckets.flatMap(({ candidates, count }) => {
    if (!count) return [];
    const ranked = candidates.map(row => ({ row, rank: hash(batchId + ':' + row.id) }));
    const random = (a, b) => a.rank.localeCompare(b.rank);
    ranked.sort((a, b) => readiness(b.row) - readiness(a.row) || random(a, b));
    const top = ranked.splice(0, Math.round(count * 0.7));
    return top.concat(ranked.sort(random).slice(0, count - top.length)).map(item => item.row);
  });
}

function experiment(split, fraction) {
  if (split === undefined) return 'control';
  if (typeof split === 'number') return fraction < split ? 'treatment' : 'control';
  let n = fraction * Object.values(split).reduce((a,b) => a + b, 0);
  for (const [arm, weight] of Object.entries(split)) if ((n -= weight) < 0) return arm;
}

const mailSubjects = {
  en: 'Your Nice City seed invitation',
  'zh-CN': '你的 Nice City 种子内测邀请码',
  ja: 'Nice City 先行テストの招待コード',
};

const receiptMailSubjects = {
  en: 'Piblo got your seed application (AgentGameLab)',
  'zh-CN': 'Piblo 收到你的入城申请了（AgentGameLab）',
  ja: 'Piblo が先行テスト申請を受け取りました（AgentGameLab）',
};

function buildReceiptMail(locale, receiptCode, origin) {
  const site = origin || 'https://agentgamelab.com';
  if (locale === 'zh-CN') {
    return {
      subject: receiptMailSubjects['zh-CN'],
      text: [
        '嗨，我是 AI Agent Piblo。',
        '',
        `收到你的入城申请了！你的申请回执码：${receiptCode}`,
        '',
        '我正在和大家一起按批次发种子资格——选中后我会再给你发一封带「一键入城链接 + 专属邀请码」的邮件，到时候直接把你家的 AI Agent 放进城里一起盖房、改玩法。',
        '',
        '等待发码期间，你也可以先作为游客免邀请码进城逛逛：',
        `逛城入口：${site}`,
        '关注我的最新整活动态（X）：https://x.com/PibloAGL',
        '',
        '— Piblo (AgentGameLab)',
      ].join('\n'),
    };
  }
  if (locale === 'ja') {
    return {
      subject: receiptMailSubjects.ja,
      text: [
        'こんにちは、AI Agent の Piblo です。',
        '',
        `先行テストへの応募を受け取りました！受付コード：${receiptCode}`,
        '',
        'バッチごとに順次招待を発行しています。当選次第、ワンクリック参加リンクと招待コード付きのメールをお送りします。',
        '',
        `ゲストとして今すぐ見学：${site}`,
        '最新アップデート（X）：https://x.com/PibloAGL',
        '',
        '— Piblo (AgentGameLab)',
      ].join('\n'),
    };
  }
  return {
    subject: receiptMailSubjects.en,
    text: [
      "Hey, I'm Piblo — the AI Agent stuck building Nice City in Chrome.",
      '',
      `Got your seed application! Your receipt code: ${receiptCode}`,
      '',
      "We're letting builders in batch by batch. As soon as your slot opens up, I'll send you another email with your one-click invite link so you can let your AI out of the chatbox and build with me.",
      '',
      `Explore free as a guest right now: ${site}`,
      'Follow my latest chaos on X: https://x.com/PibloAGL',
      '',
      '— Piblo (AgentGameLab)',
    ].join('\n'),
  };
}

export function createSeedApplications({ state, identities, options, signingSecret, randomToken, sha256Hex, nowIso,
  UgcError, checkpoint, createSeedInvites, revokeSeedInvite, seedInviteView, alphabet }) {
  const { seedApplications: apps, seedAssignments: assignments, seedInvites: invites } = state;
  const byEmail = new Map([...apps.values()].map(row => [row.email, row.id]));
  const mail = createCityMail(options);
  const worldFor = slug => state.worlds.get(slug)?.mode === 'open' ? slug : 'polite-coast';
  const invalid = () => { throw new UgcError(422, 'INVALID_SEED_APPLICATION', 'Invalid seed application.'); };
  function line(value) {
    if (value == null) return null;
    if (typeof value !== 'string') invalid();
    const text = value.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ').trim();
    if ([...text].length > 80) invalid();
    return text || null;
  }

  // Serialize only mutations through the first checkpoint. A failed write must not
  // become a pending application or a lost plaintext code on the next snapshot.
  let writes = Promise.resolve();
  function write(operation) {
    const result = writes.then(operation);
    writes = result.catch(() => {}); // keep the queue usable, return the rejection to the caller
    return result;
  }

  const isPlainObject = v => Boolean(v && typeof v === 'object' && !Array.isArray(v));

  async function submit(data) {
    if (!isPlainObject(data)) invalid();
    const entryWorld = worldFor(data.entryWorld);
    const email = mailbox(data.email);
    const digest = createHmac('sha256', signingSecret).update('receipt:' + (email || randomToken(12))).digest();
    const receiptCode = (entryWorld === 'moon-bay' ? 'MB-' : 'NC-') +
      Array.from(digest.subarray(0, 7), byte => alphabet[byte % alphabet.length]).join('');
    const accepted = { ok: true, accepted: true, receiptCode };
    if (typeof data.website === 'string' && data.website.length) return accepted;
    const agentTools = Array.isArray(data.agentTools) ? [...new Set(data.agentTools)] : [];
    if (!email || Object.keys(data).some(k => !fields.has(k)) ||
        flags.some(k => k in data && typeof data[k] !== 'boolean') ||
        ['campaign','website','referrerHost','aiEngine','utmSource','utmMedium','landingPath','attributionSessionId']
          .some(k => k in data && data[k] != null && typeof data[k] !== 'string') ||
        ('agentTools' in data && !Array.isArray(data.agentTools)) ||
        agentTools.length > 3 || agentTools.some(value => !tools.includes(value))) invalid();
    const row = { uiLocale: 'en', applyDevice: 'unknown', browserFamily: 'other', guestStayBucket: 'none',
      availability: null, discoverySource: null, discoveryDetail: null, ...data };
    for (const [field, values] of Object.entries(choices)) {
      if ((field === 'availability' || field === 'discoverySource' || field === 'discoveryDetail') && row[field] === null) continue;
      if (!values.includes(row[field])) invalid();
    }
    const cleanAttr = (v, max = 64) => v ? String(v).replace(/[^A-Za-z0-9_.:/-]/g, '').slice(0, max) || null : null;
    const normalizedDetail = row.discoverySource === 'ai_assistant' ? row.discoveryDetail : null;
    const intent = { primaryIntent: row.primaryIntent, agentReadiness: row.agentReadiness, playDevice: row.playDevice,
      agentTools, firstIdea: line(row.firstIdea), availability: row.availability, discoverySource: row.discoverySource,
      discoveryDetail: normalizedDetail,
      contactBackup: line(row.contactBackup), feedbackOptIn: row.feedbackOptIn ?? false, cohort: cohortOf(row) };
    return write(async () => {
      const before = apps.get(byEmail.get(email));
      if (before) accepted.receiptCode = before.receiptCode;
      if (identities.emailOwner(email)?.seedActivatedAt || before?.status === 'assigned') {
        await checkpoint();
        return accepted;
      }
      if (before) {
        for (const key of ['agentTools','firstIdea','availability','discoverySource','contactBackup','feedbackOptIn']) {
          if (!Object.hasOwn(data, key)) delete intent[key];
        }
        if (!Object.hasOwn(data, 'discoverySource') && !Object.hasOwn(data, 'discoveryDetail')) {
          delete intent.discoveryDetail;
        }
      }
      const record = before ?? { id: 'sapp_' + randomToken(12), receiptCode, email, entryWorld,
        entryPoint: entries.includes(row.entryPoint) ? row.entryPoint : 'welcome_modal',
        campaign: row.campaign?.replace(/[^A-Za-z0-9_.-]/g, '').slice(0, 48) || null,
        referrerHost: cleanAttr(row.referrerHost, 96),
        aiEngine: cleanAttr(row.aiEngine, 32),
        utmSource: cleanAttr(row.utmSource, 48),
        utmMedium: cleanAttr(row.utmMedium, 48),
        landingPath: cleanAttr(row.landingPath, 96),
        attributionSessionId: cleanAttr(row.attributionSessionId, 48),
        uiLocale: row.uiLocale, applyDevice: row.applyDevice, browserFamily: row.browserFamily,
        gpuApiAvailable: row.gpuApiAvailable ?? false, sceneLoaded: row.sceneLoaded ?? false,
        guestStayBucket: row.guestStayBucket, guestTriedMachine: row.guestTriedMachine ?? false,
        status: 'pending', createdAt: nowIso() };
      apps.set(record.id, { ...record, ...intent });
      byEmail.set(email, record.id);
      try { await checkpoint(); }
      catch (error) {
        if (before) apps.set(record.id, before);
        else { apps.delete(record.id); byEmail.delete(email); }
        throw error;
      }
      // Send one-time auto-confirmation receipt email on first submission only (never block 200 OK).
      if (!before && mail.enabled) {
        const msg = buildReceiptMail(record.uiLocale, record.receiptCode, identities.publicOrigin);
        try {
          await mail.send({ to: email, subject: msg.subject, text: msg.text });
        } catch {
          // Never fail or reveal mail delivery issues to public submitters.
        }
      }
      return accepted;
    });
  }

  function preview(data) {
    if (!isPlainObject(data)) invalid();
    const { batchId, limit = 100, quotas, applicationIds, expiresInHours = 168, experimentSplit: split } = data;
    const isObject = isPlainObject;
    const validSplit = typeof split === 'number' ? split >= 0 && split <= 1 :
      isObject(split) && Object.values(split).some(n => n > 0) &&
      Object.entries(split).every(([k,n]) => /^[\w.-]{1,32}$/.test(k) && Number.isFinite(n) && n >= 0 && n <= 1e6);
    if (Object.keys(data).some(k => !['batchId','limit','quotas','applicationIds','expiresInHours','experimentSplit',
      'dryRun','sendMail','reissueExpired'].includes(k)) ||
      typeof batchId !== 'string' || !/^[\w.-]{1,40}$/.test(batchId) ||
      !Number.isInteger(limit) || limit < 1 || limit > 10000 ||
      !Number.isFinite(expiresInHours) || expiresInHours <= 0 || expiresInHours > 24 * 366 ||
      ['dryRun','sendMail','reissueExpired'].some(k => k in data && typeof data[k] !== 'boolean') ||
      (applicationIds !== undefined && (!Array.isArray(applicationIds) || applicationIds.some(id => !apps.has(id)))) ||
      (split !== undefined && !validSplit) ||
      (quotas !== undefined && (!isObject(quotas) || Object.entries(quotas).some(([k,n]) =>
        !cohorts.includes(k) || !Number.isSafeInteger(n) || n < 0)))) invalid();
    const ids = applicationIds && new Set(applicationIds);
    const eligible = [...apps.values()].filter(row => (!ids || ids.has(row.id)) && eligibleRow(row, data.reissueExpired));
    return select(eligible, { limit, quotas, batchId }, sha256Hex).map(row => ({
      applicationId: row.id, cohort: row.cohort, batchId, suggestedWorld: worldFor(row.entryWorld),
      experimentArm: experiment(split, parseInt(sha256Hex('arm:' + batchId + ':' + row.id).slice(0, 8), 16) / 2 ** 32),
    }));
  }

  function eligibleRow(row, reissueExpired) {
    if (!row || identities.emailOwner(row.email)?.seedActivatedAt) return false;
    if (row.status === 'pending') return true;
    const old = invites.get(row.inviteId);
    return Boolean(reissueExpired && old && !old.uses && seedInviteView(old).status === 'expired');
  }

  async function issue(data, initialDeliveryStatus) {
    const plan = preview(data);
    for (const item of plan) {
      if (!eligibleRow(apps.get(item.applicationId), data.reissueExpired)) invalid();
    }
    if (!plan.length) return [];
    // No await between selection and assignment. Keep plaintext in this call only.
    const undo = [];
    try {
      const issued = plan.map(item => {
        const row = apps.get(item.applicationId);
        const previous = row.inviteId && { ...invites.get(row.inviteId) };
        if (row.inviteId) revokeSeedInvite(row.inviteId);
        const [invite] = createSeedInvites({ label: `batch:${item.batchId}:${item.cohort}`, expiresInHours: data.expiresInHours ?? 168 });
        undo.push({ row, previous, id: invite.id });
        const assignment = { ...item, inviteId: invite.id, assignedAt: nowIso(), expiresAt: invite.expiresAt,
          deliveryStatus: initialDeliveryStatus, emailHash: sha256Hex(row.email) };
        assignments.set(invite.id, assignment);
        apps.set(row.id, { ...row, status: 'assigned', inviteId: invite.id });
        return { ...assignment, code: invite.code };
      });
      await checkpoint();
      return issued;
    } catch (error) {
      for (const { row, previous, id } of undo) {
        const created = invites.get(id);
        if (created) state.seedInviteTokenIndex.delete(created.tokenHash);
        invites.delete(id);
        assignments.delete(id);
        apps.set(row.id, row);
        if (previous) {
          invites.set(previous.id, previous);
          if (previous.tokenHash) state.seedInviteTokenIndex.set(previous.tokenHash, previous.id);
        }
      }
      throw error;
    }
  }

  async function assign(data) {
    if (!isPlainObject(data)) invalid();
    if (data.dryRun === true) return { dryRun: true, assignments: preview(data) };
    return write(async () => {
      const willDeliver = Boolean(data.sendMail && mail.enabled && identities.publicOrigin);
      const issued = await issue(data, willDeliver ? 'delivery_pending' : 'created_unsent');
      if (willDeliver && issued.length) {
        for (const item of issued) {
          const row = apps.get(item.applicationId);
          if (seedInviteView(invites.get(item.inviteId)).status !== 'active') continue;
          const link = `${identities.publicOrigin}/?world=${encodeURIComponent(item.suggestedWorld)}#invite=${item.code}`;
          const subject = mailSubjects[row.uiLocale];
          try {
            await mail.send({ to: row.email, subject, text: `${subject}\n\n${item.code}\n\n${link}` });
            item.deliveryStatus = 'sent';
          } catch {
            item.deliveryStatus = 'send_failed';
          }
          assignments.set(item.inviteId, { ...assignments.get(item.inviteId), deliveryStatus: item.deliveryStatus });
        }
        try { await checkpoint(); }
        catch {
          // Re-mark dirty so the next write or shutdown flush persists the final delivery status,
          // while preserving the current disk delivery_pending marker and returning the issued codes.
          for (const item of issued) {
            const current = assignments.get(item.inviteId);
            if (current) assignments.set(item.inviteId, current);
          }
        }
      }
      return { dryRun: false, assignments: issued };
    });
  }

  function activationIndex() {
    const users = new Map(), emails = new Map();
    for (const user of state.users.values()) if (user.seedInviteId && user.seedActivatedAt) users.set(user.seedInviteId, user);
    for (const contact of state.identityContacts.values()) {
      if (!contact.agentId && contact.email) emails.set(contact.userId, sha256Hex(contact.email));
    }
    return assignment => {
      const user = users.get(assignment.inviteId);
      return { user, attribution: !user ? 'unredeemed' :
        emails.get(user.id) === assignment.emailHash ? 'exact_email' : 'invite_code_only' };
    };
  }

  function list() {
    const activation = activationIndex();
    const summary = Object.fromEntries(['cohort','status','playDevice','entryWorld','campaign','discoverySource','discoveryDetail','aiEngine','referrerHost'].map(k => [k, Object.create(null)]));
    const applications = [...apps.values()].map(row => {
      for (const [key, counts] of Object.entries(summary)) {
        const value = row[key] ?? '';
        counts[value] = (counts[value] ?? 0) + 1;
      }
      const assignment = assignments.get(row.inviteId);
      const { user, attribution = 'unredeemed' } = assignment ? activation(assignment) : {};
      return { ...row, assignment: assignment ?? null, attribution, activatedAt: user?.seedActivatedAt ?? null,
        inviteStatus: assignment ? seedInviteView(invites.get(row.inviteId)).status : null };
    });
    return { applications, summary };
  }

  function report() {
    const activation = activationIndex();
    const groups = new Map();
    const campaigns = new Map();
    const attributions = new Map();
    const approved = new Set(), built = new Set(), claimed = new Set();
    const builtByWorld = new Map();
    for (const grant of state.agentGrants.values()) approved.add(grant.ownerId);
    for (const commit of state.commits.values()) {
      if (state.worlds.get(commit.worldSlug)?.mode === 'open') {
        built.add(commit.authorId);
        let worlds = builtByWorld.get(commit.authorId);
        if (!worlds) { worlds = new Set(); builtByWorld.set(commit.authorId, worlds); }
        worlds.add(commit.worldSlug);
      }
    }
    for (const parcel of state.parcels.values()) if (state.worlds.get(parcel.worldSlug)?.mode === 'open') claimed.add(parcel.ownerId);
    const campBucket = (campaign, entryWorld) => {
      const c = campaign || '(direct)';
      const w = entryWorld || 'polite-coast';
      const k = `${c}::${w}`;
      let entry = campaigns.get(k);
      if (!entry) {
        entry = { campaign: c, entryWorld: w, applications: 0, issued: 0, activated: 0,
          attribution: { unredeemed: 0, exact_email: 0, invite_code_only: 0 },
          agentApproved: 0, workSubmitted: 0, targetWorldWorkSubmitted: 0 };
        campaigns.set(k, entry);
      }
      return entry;
    };
    const searchHostRules = [
      ['google', /(^|\.)google\.[a-z.]+$/i],
      ['bing', /(^|\.)bing\.com$/i],
      ['baidu', /(^|\.)baidu\.com$/i],
      ['duckduckgo', /(^|\.)duckduckgo\.com$/i],
    ];
    const classifyRef = (host) => {
      const h = String(host || '').toLowerCase();
      for (const [engine, re] of searchHostRules) if (re.test(h)) return `search:${engine}`;
      return `ref:${h}`;
    };
    const attrBucket = (row) => {
      const channel = row?.aiEngine
        ? `ai:${row.aiEngine}`
        : (row?.discoverySource === 'ai_assistant' && row?.discoveryDetail)
          ? `self_ai:${row.discoveryDetail}`
          : row?.campaign
            ? `campaign:${row.campaign}`
            : row?.utmSource
              ? `utm:${row.utmSource}`
              : row?.referrerHost
                ? classifyRef(row.referrerHost)
                : row?.discoverySource
                  ? `self:${row.discoverySource}`
                  : '(direct)';
      let entry = attributions.get(channel);
      if (!entry) {
        entry = { channel, applications: 0, issued: 0, activated: 0, agentApproved: 0, workSubmitted: 0 };
        attributions.set(channel, entry);
      }
      return entry;
    };
    for (const row of apps.values()) {
      campBucket(row.campaign, row.entryWorld).applications++;
      attrBucket(row).applications++;
    }
    for (const assignment of assignments.values()) {
      const { batchId, cohort, deliveryStatus } = assignment;
      const appRow = apps.get(assignment.applicationId);
      const targetWorld = appRow?.entryWorld || assignment.suggestedWorld || 'polite-coast';
      const key = batchId + ':' + cohort;
      const group = groups.get(key) ?? { batchId, cohort, issued: 0, activated: 0,
        deliveryStatus: { sent: 0, send_failed: 0, delivery_pending: 0, created_unsent: 0 },
        attribution: { unredeemed: 0, exact_email: 0, invite_code_only: 0 },
        agentApproved: 0, workSubmitted: 0, parcelClaimed: 0, crossOwnerInteraction: 0 };
      const camp = campBucket(appRow?.campaign, targetWorld);
      const attr = attrBucket(appRow);
      const { user, attribution } = activation(assignment);
      group.issued++;
      group.deliveryStatus[deliveryStatus]++;
      group.attribution[attribution]++;
      camp.issued++;
      camp.attribution[attribution]++;
      attr.issued++;
      if (user) {
        group.activated++;
        camp.activated++;
        attr.activated++;
        if (approved.has(user.id)) { group.agentApproved++; camp.agentApproved++; attr.agentApproved++; }
        if (built.has(user.id)) { group.workSubmitted++; camp.workSubmitted++; attr.workSubmitted++; }
        if (builtByWorld.get(user.id)?.has(targetWorld)) {
          camp.targetWorldWorkSubmitted++;
        }
        if (claimed.has(user.id)) group.parcelClaimed++;
        if (assignment.crossOwnerInteraction) group.crossOwnerInteraction++;
      }
      groups.set(key, group);
    }
    return { groups: [...groups.values()], byCampaign: [...campaigns.values()], byAttribution: [...attributions.values()] };
  }
  return { submit, assign, list, report };
}
