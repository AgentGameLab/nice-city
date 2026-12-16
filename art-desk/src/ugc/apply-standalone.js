import { createSeedApplyCard } from './seed-apply-card.js';

const requested = new URLSearchParams(location.search).get('world');
const entryWorld = requested && /^[a-z0-9][a-z0-9-]{1,48}$/.test(requested) ? requested : 'polite-coast';
const { card } = createSeedApplyCard({
  standalone: true,
  context: () => ({ entryWorld, entryPoint: 'standalone_apply' }),
  onGuest: url => location.assign(url),
});
document.body.dataset.sky = card.dataset.sky;
document.getElementById('registration').append(card);
