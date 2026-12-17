const motionReduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

function particle(symbol, x, y, kind) {
  const element = document.createElement('span');
  element.className = 'reward-particle ' + kind;
  element.textContent = symbol;
  element.setAttribute('aria-hidden', 'true');
  element.style.left = x + 'px';
  element.style.top = y + 'px';
  document.body.append(element);
  return element;
}

export function celebrate(target, type = 'star', destination) {
  if (!target || motionReduced() || typeof Element.prototype.animate !== 'function') return Promise.resolve();
  const box = target instanceof Element ? target.getBoundingClientRect() : target;
  const x = box.left + box.width / 2, y = box.top + box.height / 2;
  const hearts = type === 'heart';
  const colors = hearts ? ['♥', '♥', '✦'] : ['★', '✦', '✧'];
  for (let i = 0; i < 9; i++) {
    const angle = (i / 9) * 2 * Math.PI;
    const radius = 24 + 15 * (i % 3);
    const item = particle(colors[i % colors.length], x, y, hearts ? 'heart' : 'gold');
    item.animate([
      { transform: 'translate(-50%,-50%) scale(.25)', opacity: .5 },
      { transform: 'translate(calc(-50% + ' + Math.cos(angle) * radius * .55 + 'px),calc(-50% + ' +
        Math.sin(angle) * radius * .55 + 'px)) scale(1.2)', opacity: 1, offset: .38 },
      { transform: 'translate(calc(-50% + ' + Math.cos(angle) * radius + 'px),calc(-50% + ' +
        Math.sin(angle) * radius + 'px)) rotate(' + (i * 31 - 100) + 'deg) scale(.4)', opacity: 0 },
    ], { duration: 510 + i * 9, easing: 'cubic-bezier(.15,.70,.32,1)' }).finished.catch(() => {}).finally(() => item.remove());
  }
  if (destination) {
    const end = destination.getBoundingClientRect();
    if (end.bottom < 0 || end.top > window.innerHeight) return Promise.resolve();
    const dx = end.left + end.width / 2 - x, dy = end.top + end.height / 2 - y;
    const shooting = particle(hearts ? '♥' : '★', x, y, (hearts ? 'heart' : 'gold') + ' reward-travel');
    return shooting.animate([
      { transform: 'translate(-50%,-50%) scale(.3)', opacity: 0 },
      { transform: 'translate(-50%,-65%) scale(1.4)', opacity: 1, offset: .23 },
      { transform: 'translate(calc(-50% + ' + dx + 'px),calc(-50% + ' + dy + 'px)) scale(.65)', opacity: .85 },
    ], { duration: 690, easing: 'cubic-bezier(.22,.75,.28,1)' }).finished.then(() => {
      destination.animate([{ transform:'scale(1)' }, { transform:'scale(1.22)' }, { transform:'scale(1)' }], { duration: 310 });
    }).catch(() => {}).finally(() => shooting.remove());
  }
  return Promise.resolve();
}

export function mountStarShelf({ button, dialog, counter, list, empty, caption, getReadings, hearts }) {
  function rowsFor(readings, which) {
    return readings.map(reading => {
      const row = document.createElement('li');
      const symbol = document.createElement('span');
      symbol.className = which === 'heart' ? 'heart-shape' : 'star-shape';
      symbol.setAttribute('aria-hidden', 'true');
      symbol.textContent = which === 'heart' ? '♥' : '★';
      const title = document.createElement('span');
      title.textContent = reading.title;
      row.append(symbol, title);
      return row;
    });
  }
  function render() {
    const readings = getReadings();
    const annotations = hearts?.getReadings() || [];
    counter.textContent = readings.length;
    if (hearts) hearts.counter.textContent = annotations.length;
    button.setAttribute('aria-label', readings.length + ' gold stars' + (hearts ? ' and ' + annotations.length + ' pink hearts' : '') + '. Open reading rewards.');
    if (!dialog.open) return;
    caption.textContent = readings.length === 1 ? '1 reading, 1 gold star' : readings.length + ' readings, ' + readings.length + ' gold stars';
    empty.hidden = Boolean(readings.length);
    list.replaceChildren(...rowsFor(readings, 'star'));
    if (hearts) {
      hearts.empty.hidden = Boolean(annotations.length);
      hearts.list.replaceChildren(...rowsFor(annotations, 'heart'));
    }
  }
  button.addEventListener('click', () => { dialog.showModal(); render(); });
  dialog.addEventListener('click', event => { if (event.target === dialog) dialog.close(); });
  return { render };
}
