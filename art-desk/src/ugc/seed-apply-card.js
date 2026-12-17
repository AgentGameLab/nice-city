import { getLang, setLang } from './language.js';
import { safeFetchJson } from './request.js';
import { captureGeoAttribution } from './geo-attribution.js';

// Keep the registration vocabulary independent of the full city's Fluent catalogue.
const copy = {
  en: {
    coast: 'Nice City', bay: 'Moon Bay', title: 'Seed resident registration',
    note: 'Invitations go out by email in batches. You can explore without a code.',
    primaryIntent: 'What brings you here?',
    explore: 'Explore', participate: 'Join events', create: 'Make something', collaborate: 'Co-create', curious: 'Just curious',
    agentReadiness: 'How do you use AI today?',
    play_only: 'I just play', chat_only: 'Chat only', agent_new: 'New to Agents', agent_active: 'Regular Agent user', agent_builder: 'I build Agents',
    playDevice: 'Where will you play?', linux_other: 'Linux / other', unsure: 'Not sure',
    agentTools: 'Your tools · up to 3', custom_workflow: 'Custom workflow', other: 'Other',
    firstIdea: 'First idea · optional', example: 'A tidal instrument, trick track, street game or new sea route',
    email: 'Invitation email', more: 'More details · optional', availability: 'When could you join?',
    within_48h: 'Within 48 hours', within_7d: 'Within a week', later: 'Later',
    discoverySource: 'How did you hear about Nice City?',
    discoveryDetail: 'Which AI assistant? · optional',
    ai_assistant: 'AI assistant (ChatGPT / Gemini / DeepSeek / etc.)', github: 'GitHub',
    community: 'Reddit / Hacker News / Zhihu', social: 'X / WeChat / Video', friend: 'Friend / referral', search: 'Web search',
    contactBackup: 'Backup contact or portfolio',
    feedback: 'I’m happy to share feedback', submit: 'Request a seed invite', pending: 'Registering…',
    registered: 'Registration received', receipt: 'Registration reference', guest: 'Explore as a guest',
    copy: 'Copy desktop link', copied: 'Link copied', long: 'Use up to 80 characters.',
    invalid: 'Check your email and selections.', retry: 'Could not register. Please try again.', limit: 'Too many requests. Try again in a minute.',
  },
  'zh-CN': {
    coast: 'Nice City', bay: '月湾', title: '种子居民登记卡',
    note: '邀请码将分批发到邮箱。等信时，随时可以免码逛城。',
    primaryIntent: '入城后，最想先做什么？',
    explore: '逛逛世界', participate: '参加活动', create: '动手创作', collaborate: '找人共创', curious: '先看看',
    agentReadiness: '平时怎么用 AI？',
    play_only: '只想玩', chat_only: '只用来聊天', agent_new: '刚接触 Agent', agent_active: '常用 Agent', agent_builder: '自己做 Agent',
    playDevice: '打算用什么设备玩？', linux_other: 'Linux / 其他', unsure: '还没想好',
    agentTools: '常用工具 · 最多选 3 项', custom_workflow: '自建工作流', other: '其他',
    firstIdea: '第一件想做的作品 · 选填', example: '潮汐乐器、机关赛道、街头小游戏或新航路',
    email: '收邀请码的邮箱', more: '补充信息 · 选填', availability: '收到邀请后，什么时候能来？',
    within_48h: '48 小时内', within_7d: '一周内', later: '再晚一些',
    discoverySource: '你是从哪里知道 Nice City 的？',
    discoveryDetail: '具体是哪个 AI 助手？· 选填',
    ai_assistant: 'AI 助手（ChatGPT / Gemini / DeepSeek / 知乎直答等）', github: 'GitHub 开源仓',
    community: '知乎 / Reddit / Hacker News 等社区', social: '公众号 / 视频号 / X', friend: '朋友推荐', search: '搜索引擎',
    contactBackup: '备用联系方式或作品主页',
    feedback: '我愿意分享试玩反馈', submit: '申请种子邀请码', pending: '正在登记…',
    registered: '已登记', receipt: '登记凭证编号', guest: '先作为游客逛逛',
    copy: '复制电脑访问链接', copied: '链接已复制', long: '请控制在 80 个字以内。',
    invalid: '请检查邮箱和所选内容。', retry: '暂时无法登记，请稍后重试。', limit: '提交过于频繁，请一分钟后再试。',
  },
  ja: {
    coast: 'Nice City', bay: '月の入り江', title: '先行住民の登録カード',
    note: '招待コードは順次メールで届きます。待つ間もコードなしで街を歩けます。',
    primaryIntent: '街で最初に何をしたいですか？',
    explore: '街を散策', participate: 'イベントに参加', create: '作品づくり', collaborate: '共同制作', curious: 'まずは見学',
    agentReadiness: '普段の AI の使い方は？',
    play_only: '遊ぶだけ', chat_only: 'チャットのみ', agent_new: 'Agent 初心者', agent_active: 'よく Agent を使う', agent_builder: 'Agent を開発',
    playDevice: 'どの端末で遊びますか？', linux_other: 'Linux / その他', unsure: '未定',
    agentTools: '利用ツール · 3 つまで', custom_workflow: '独自のワークフロー', other: 'その他',
    firstIdea: '最初に作りたいもの · 任意', example: '潮の楽器、仕掛けコース、街角のゲーム、新航路など',
    email: '招待先のメールアドレス', more: '追加情報 · 任意', availability: '招待が届いたらいつ参加できますか？',
    within_48h: '48 時間以内', within_7d: '1 週間以内', later: 'その後',
    discoverySource: 'Nice City をどこで知りましたか？',
    discoveryDetail: 'どの AI アシスタントですか？· 任意',
    ai_assistant: 'AI アシスタント（ChatGPT / Gemini 等）', github: 'GitHub',
    community: 'Reddit / HN / コミュニティ', social: 'X / SNS / 動画', friend: '知人の紹介', search: '検索エンジン',
    contactBackup: '別の連絡先や作品ページ',
    feedback: 'プレイ後の感想を共有したい', submit: 'シード招待を申し込む', pending: '登録中…',
    registered: '登録を受け付けました', receipt: '登録番号', guest: 'ゲストで街を歩く',
    copy: 'PC 用のリンクをコピー', copied: 'コピーしました', long: '80 文字以内で入力してください。',
    invalid: 'メールアドレスと選択内容をご確認ください。', retry: '登録できませんでした。もう一度お試しください。', limit: '1 分ほど待ってからもう一度お試しください。',
  },
};
const names = { windows: 'Windows', mac: 'Mac', iphone_ipad: 'iPhone / iPad', android: 'Android',
  codex: 'Codex', claude_code: 'Claude Code', antigravity_gemini: 'Antigravity / Gemini',
  cursor: 'Cursor', openclaw: 'OpenClaw',
  chatgpt: 'ChatGPT', perplexity: 'Perplexity', deepseek: 'DeepSeek', doubao: '豆包 / Doubao',
  kimi: 'Kimi', claude: 'Claude', gemini: 'Gemini', zhihu_zhida: '知乎直答', yuanbao: '腾讯元宝', grok: 'Grok' };
const options = {
  primaryIntent: ['explore','participate','create','collaborate','curious'],
  agentReadiness: ['play_only','chat_only','agent_new','agent_active','agent_builder'],
  playDevice: ['windows','mac','iphone_ipad','android','linux_other','unsure'],
  agentTools: ['codex','claude_code','antigravity_gemini','cursor','openclaw','custom_workflow','other','unsure'],
  availability: ['within_48h','within_7d','later'],
  discoverySource: ['ai_assistant','github','community','social','friend','search','other'],
  discoveryDetail: ['chatgpt','perplexity','deepseek','doubao','kimi','claude','gemini','zhihu_zhida','yuanbao','grok','other'],
};

export function guestStayBucket(ms) {
  return ms <= 0 ? 'none' : ms < 60000 ? 'under_1m' : ms <= 300000 ? '1m_to_5m' : 'over_5m';
}

function resolveCampaign() {
  const qs = new URLSearchParams(location.search);
  const raw = qs.get('campaign') || qs.get('utm_source') || '';
  const clean = raw.replace(/[^A-Za-z0-9_.-]/g, '').slice(0, 48);
  const key = 'agl:seed_campaign';
  if (clean) {
    try { if (!sessionStorage.getItem(key)) sessionStorage.setItem(key, clean); } catch {}
    return clean;
  }
  try { return (sessionStorage.getItem(key) || '').replace(/[^A-Za-z0-9_.-]/g, '').slice(0, 48); } catch { return ''; }
}

function environment() {
  const ua = navigator.userAgent;
  const geo = captureGeoAttribution();
  const browserFamily = /MicroMessenger/i.test(ua) ? 'wechat' : /Edg/i.test(ua) ? 'edge' :
    /Firefox|FxiOS/i.test(ua) ? 'firefox' : /Chrome|CriOS/i.test(ua) ? 'chrome' : /Safari/i.test(ua) ? 'safari' : 'other';
  return { browserFamily, gpuApiAvailable: Boolean(navigator.gpu), uiLocale: getLang(),
    applyDevice: /Mobile|Android|iPad/i.test(ua) ? 'mobile' : ua ? 'desktop' : 'unknown',
    campaign: geo.campaign || '',
    referrerHost: geo.referrer_host || '',
    aiEngine: geo.ai_engine || '',
    utmSource: geo.utm_source || '',
    utmMedium: geo.utm_medium || '',
    landingPath: geo.landing_path || '',
    attributionSessionId: geo.session_id || '' };
}

function emblem(bay) {
  return `<svg class="nc-horizon" viewBox="0 0 144 72" fill="none" aria-hidden="true">
    <g fill="currentColor">${bay
      ? '<path d="M95 6a18 18 0 1 0 21 26A20 20 0 0 1 95 6Z"/><circle cx="132" cy="13" r="1.5"/><circle cx="58" cy="20" r="1"/>'
      : '<path d="M73 42a22 22 0 0 1 44 0Z"/>'}
    <path d="M38 40l2-17h5l2 17 14 5H16zM38 22l4.5-4 4.5 4z"/></g>
    <path stroke="currentColor" stroke-linecap="round" d="M4 46h134m-68 5h46m-32 5h23m-17 5h6M30 52h14m-24 5h8m94-23 6-3 5 1"/>
  </svg>`;
}

// Keep one mounted card when the shell refreshes its world or auth data.
export function createSeedApplyCard({ base = '/api/v4', context, onGuest, standalone = false }) {
  const card = document.createElement('section');
  card.className = 'nc-register';
  const { entryWorld, moon = entryWorld === 'moon-bay' } = context();
  card.dataset.sky = moon ? 'moon' : 'sun';
  function sendApplyTelemetry(eventType) {
    try {
      const geo = captureGeoAttribution();
      const payload = JSON.stringify({
        event_type: eventType,
        session_id: geo.session_id,
        landing_path: geo.landing_path,
        page_path: location.pathname || '/apply',
        referrer_host: geo.referrer_host,
        ai_engine: geo.ai_engine,
        utm_source: geo.utm_source,
        utm_medium: geo.utm_medium,
        campaign_id: geo.campaign || geo.utm_campaign || '',
        creative_id: geo.utm_content || '',
        platform: geo.utm_source || geo.ai_engine || '',
        worldSlug: entryWorld || 'polite-coast',
        device_class: /Mobile|Android|iPad/i.test(navigator.userAgent || '') ? 'mobile' : 'desktop',
      });
      if (navigator.sendBeacon) navigator.sendBeacon(`${base}/telemetry/ingest`, new Blob([payload], { type: 'application/json' }));
    } catch {}
  }
  sendApplyTelemetry('apply_view');
  const link = new URL('/', location.origin);
  link.searchParams.set('world', entryWorld);
  let receipt = '', busy = false;
  function render() {
    const lang = getLang(), text = copy[lang];
    const form = card.querySelector('form');
    const previous = form && new FormData(form);
    const expanded = form?.querySelector('details').open;
    const group = (name, multi = false) => `<fieldset><legend>${text[name]}</legend><div class="nc-options">
      ${options[name].map(value => `<label><input type="${multi ? 'checkbox' : 'radio'}" name="${name}" value="${value}" ${multi ? '' : 'required'}>
        <span>${names[value] || text[value]}</span></label>`).join('')}</div></fieldset>`;
    const line = (name, placeholder) => `<label class="nc-line">${text[name]}<input type="text" name="${name}" placeholder="${placeholder}"></label>`;
    card.innerHTML = `
      ${standalone ? `<nav><strong>Nice City</strong><div>${[['en','EN'],['zh-CN','中'],['ja','日']].map(([id,label]) =>
        `<button type="button" lang="${id}" data-lang="${id}" aria-pressed="${lang === id}">${label}</button>`).join('')}</div></nav>` : ''}
      <header>${emblem(moon)}<strong>${moon ? text.bay : text.coast}</strong>
        <h2 tabindex="-1">${receipt ? text.registered : text.title}</h2></header>
      <p>${text.note}</p>
      ${receipt ? `<div class="nc-receipt" role="status">${text.receipt}<output></output></div>
        <button class="nc-apply-main" type="button" data-guest>${text.guest}</button>
        <button type="button" data-copy>${text.copy}</button>` : `
      <form>
        ${group('primaryIntent')}
        <div class="nc-unfold" data-idea><div>${line('firstIdea', text.example)}</div></div>
        ${group('agentReadiness')}
        <div class="nc-unfold" data-tools><div>${group('agentTools', true)}</div></div>
        ${group('playDevice')}
        <label class="nc-line">${text.email}<input name="email" type="email" autocomplete="email" required maxlength="254" placeholder="you@example.com"></label>
        <input type="text" name="website" hidden tabindex="-1" autocomplete="off">
        <details ${expanded ? 'open' : ''}><summary>${text.more}</summary>
          <label class="nc-line">${text.discoverySource}<select name="discoverySource"><option value="">—</option>
            ${options.discoverySource.map(v => `<option value="${v}">${text[v]}</option>`).join('')}</select></label>
          <div class="nc-unfold" data-ai-detail><div><label class="nc-line">${text.discoveryDetail}<select name="discoveryDetail"><option value="">—</option>
            ${options.discoveryDetail.map(v => `<option value="${v}">${names[v] || text[v]}</option>`).join('')}</select></label></div></div>
          <label class="nc-line">${text.availability}<select name="availability"><option value="">—</option>
            ${options.availability.map(v => `<option value="${v}">${text[v]}</option>`).join('')}</select></label>
          ${line('contactBackup', '@handle · GitHub · https://')}
        </details>
        <label class="nc-feedback"><input type="checkbox" name="feedbackOptIn">${text.feedback}</label>
        <div role="alert"></div>
        <button type="submit" class="nc-apply-main" ${busy ? 'disabled' : ''}>${busy ? text.pending : text.submit}</button>
      </form>`}`;
    if (standalone) document.title = text.title + ' · Nice City';
    if (receipt) {
      card.querySelector('output').textContent = receipt;
      card.querySelector('[data-guest]').onclick = () => onGuest(link.href);
      const button = card.querySelector('[data-copy]');
      button.onclick = async () => {
        try { await navigator.clipboard.writeText(link.href); button.textContent = text.copied; }
        catch {
          const input = document.createElement('input');
          input.readOnly = true;
          input.value = link.href;
          input.setAttribute('aria-label', text.copy);
          button.replaceWith(input);
          input.select();
        }
      };
      return;
    }
    const next = card.querySelector('form');
    if (previous) for (const input of next.elements) {
      if (!input.name) continue;
      if (['checkbox','radio'].includes(input.type)) input.checked = previous.getAll(input.name).includes(input.value);
      else input.value = previous.get(input.name) || '';
    } else {
      try {
        const draft = JSON.parse(sessionStorage.getItem('agl:seed_draft_v1') || 'null');
        if (draft?.firstIdea && next.elements.firstIdea && !next.elements.firstIdea.value) {
          const createRadio = next.querySelector('input[name="primaryIntent"][value="create"]');
          if (createRadio) createRadio.checked = true;
          next.elements.firstIdea.value = String(draft.firstIdea).slice(0, 80);
        }
      } catch {}
    }
    function update() {
      const data = next.elements;
      const idea = ['create','collaborate'].includes(data.primaryIntent.value);
      const showTools = data.agentReadiness.value.startsWith('agent_');
      const showAiDetail = data.discoverySource?.value === 'ai_assistant';
      next.querySelector('[data-idea]').inert = !idea;
      next.querySelector('[data-tools]').inert = !showTools;
      const aiDetailBox = next.querySelector('[data-ai-detail]');
      if (aiDetailBox) aiDetailBox.inert = !showAiDetail;
      if (data.discoveryDetail) data.discoveryDetail.disabled = !showAiDetail;
      data.firstIdea.disabled = !idea;
      const max = [...data.agentTools].filter(input => input.checked).length >= 3;
      for (const box of data.agentTools) box.disabled = !showTools || (max && !box.checked);
      for (const input of [data.firstIdea, data.contactBackup]) {
        input.setCustomValidity([...input.value.trim()].length > 80 ? text.long : '');
      }
    }
    update();
    next.oninput = update;
    next.onsubmit = async event => {
      event.preventDefault();
      if (busy) return;
      const data = new FormData(next);
      const { entryWorld, entryPoint, sceneLoaded, guestTriedMachine, guestStayBucket } = context();
      const payload = { ...environment(), entryWorld, entryPoint, sceneLoaded, guestTriedMachine, guestStayBucket, ...Object.fromEntries(data),
        agentTools: data.getAll('agentTools'), availability: data.get('availability') || null,
        discoverySource: data.get('discoverySource') || null,
        discoveryDetail: data.get('discoverySource') === 'ai_assistant' ? (data.get('discoveryDetail') || null) : null,
        feedbackOptIn: data.has('feedbackOptIn') };
      busy = true;
      const submit = next.querySelector('[type=submit]');
      submit.disabled = true;
      submit.textContent = text.pending;
      next.querySelector('[role=alert]').textContent = '';
      const result = await safeFetchJson(base + '/public/seed-applications', { method: 'POST', body: JSON.stringify(payload) });
      busy = false;
      if (result.ok && result.data?.accepted && result.data.receiptCode) {
        receipt = result.data.receiptCode;
        sendApplyTelemetry('apply_submit');
        render();
        card.querySelector('h2').focus();
      } else {
        const messages = copy[getLang()];
        const button = card.querySelector('[type=submit]');
        button.disabled = false;
        button.textContent = messages.submit;
        card.querySelector('[role=alert]').textContent = result.status === 429 ? messages.limit :
          result.status === 422 ? messages.invalid : messages.retry;
      }
    };
  }
  card.addEventListener('click', event => {
    const lang = event.target.closest('[data-lang]')?.dataset.lang;
    if (lang) {
      setLang(lang);
      render();
      card.querySelector('[aria-pressed=true]').focus();
    }
  });
  render();
  return { card, render };
}
