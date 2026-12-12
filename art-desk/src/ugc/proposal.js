// The browser never runs creator code. Project the reviewed operations on a copy.
export function projectProposal(source, { ops, workId }) {
  const records = new Map(source.nodes.map(node => [node.id, node]));
  for (const op of ops) {
    const id = op.op === 'add' ? op.node.id : op.id || op.nodeId;
    const node = records.get(id);
    if (op.op === 'add' && !node && op.node.meta?.workId === workId) {
      records.set(id, structuredClone(op.node));
    } else if (node?.meta?.workId === workId && ['update', 'patch'].includes(op.op)) {
      const patch = op.patch || op.value;
      const next = { ...node };
      if (patch.name !== undefined) next.name = patch.name;
      for (const key of ['transform', 'params', 'overrides', 'meta']) {
        if (patch[key] !== undefined) next[key] = { ...node[key], ...patch[key] };
      }
      records.set(id, next);
    } else if (node?.meta?.workId === workId && ['remove', 'delete'].includes(op.op)) {
      records.delete(id);
    } else throw new Error('COLLAB_BASE_CHANGED');
  }
  return { ...source, nodes: [...records.values()] };
}

// Pure rehearsal. Only proposed blueprints are available, never an owner's hidden original.
export function rehearseMachines(nodes, workId) {
  const tracks = [];
  for (const node of nodes) {
    const rule = node.meta?.machine;
    if (node.meta?.workId !== workId || !Array.isArray(rule?.states)) continue;
    const states = new Map(rule.states.map(state => [state.id, state]));
    const initial = rule.initial;
    if (!states.has(initial)) throw new Error('INVALID_MACHINE');
    let id = initial;
    tracks.push({
      name: node.name || node.id,
      get state() { return id; },
      get signal() { return workId + '/' + (states.get(id).visual || id); },
      get events() { return Object.keys(states.get(id).on); },
      reset() { id = initial; },
      act(event) {
        const on = states.get(id).on;
        if (!Object.hasOwn(on, event) || !states.has(on[event])) throw new Error('MACHINE_EVENT_NOT_ALLOWED');
        id = on[event];
      },
    });
  }
  return tracks;
}

export function mountProposalReview({ proposal, t, swap, decide, back, error, tracks = [], signals }) {
  const panel = document.createElement('section');
  panel.className = 'nc-review';
  panel.setAttribute('aria-label', t('visit.preview'));
  const title = document.createElement('strong');
  title.textContent = t('visit.preview') + ' · ' + proposal.workId + ' v' + proposal.baseSubjectRev;
  panel.append(title);
  const details = document.createElement('details');
  const summary = document.createElement('summary');
  summary.textContent = t('visit.changes') + ' (' + proposal.ops.length + ')';
  const pre = document.createElement('pre');
  pre.textContent = JSON.stringify(proposal.ops, null, 2);
  details.append(summary, pre);
  panel.append(details);
  const actions = document.createElement('div');
  panel.append(actions);
  function button(label, run) {
    const el = document.createElement('button');
    el.type = 'button';
    el.className = 'ugc-btn ugc-btn-sm';
    el.textContent = t(label);
    el.addEventListener('click', async () => {
      for (const btn of actions.children) btn.disabled = true;
      try { await run(el); }
      catch (e) { error(e); }
      finally { for (const btn of actions.children) btn.disabled = false; }
    });
    actions.append(el);
    return el;
  }
  let changed = true;
  let updateControls;
  button('visit.before', async el => {
    await swap(!changed);
    changed = !changed;
    el.textContent = t(changed ? 'visit.before' : 'visit.after');
    approve.hidden = !changed;
    updateControls?.();
  });
  button('visit.close', back);
  button('visit.reject', () => decide('rejected'));
  const approve = button('gb.approveCollab', () => decide('approved'));
  approve.classList.add('ugc-btn-primary');
  if (tracks.length) {
    const sandbox = document.createElement('section');
    panel.append(sandbox);
    function redraw() {
      signals.clear();
      sandbox.replaceChildren();
      for (const item of tracks) {
        if (!changed) { item.reset(); continue; }
        signals.add(item.signal);
        const row = document.createElement('div');
        row.textContent = t('visit.preview') + ' · ' + item.name + ' · ' + item.state + ' ';
        for (const event of item.events) {
          const btn = document.createElement('button');
          btn.className = 'ugc-btn ugc-btn-sm';
          btn.type = 'button';
          btn.textContent = event;
          btn.addEventListener('click', () => { item.act(event); redraw(); });
          row.append(btn);
        }
        sandbox.append(row);
      }
    }
    updateControls = redraw;
    redraw();
  }
  document.body.classList.add('nc-reviewing');
  document.body.append(panel);
}
