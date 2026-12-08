export const radarTitle = 'SuperPoE2 Map Radar'
export const radarDocument = `<!doctype html>
<html lang="zh-CN">
<meta charset="utf-8">
<title>${radarTitle}</title>
<style>
  html, body { margin: 0; width: 100%; height: 100%; overflow: hidden; background: transparent; }
  canvas { display: block; width: 100%; height: 100%; }
</style>
<canvas aria-hidden="true"></canvas>
<script>
  const canvas = document.querySelector('canvas');
  const ctx = canvas.getContext('2d');
  const colors = { exit: '#f1c77a', checkpoint: '#92e4da', reward: '#e7c3e7' };
  const routeColors = [
    '#a7edac', '#80d8ff', '#ffcb70', '#f3aacf',
    '#c5b0ff', '#ff8b7d', '#68e5d0', '#f2f0ad',
  ];
  window.drawRadar = ({ width, height, markers, route }) => {
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    ctx.clearRect(0, 0, width, height);
    const unit = window.devicePixelRatio || 1;
    ctx.font = '600 ' + 13 * unit + 'px Microsoft YaHei UI, sans-serif';
    ctx.textBaseline = 'middle';
    ctx.save();
    ctx.setLineDash([8 * unit, 7 * unit]);
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    for (const { points, style } of route?.paths ?? []) {
      ctx.beginPath();
      ctx.moveTo(route.origin.x, route.origin.y);
      for (const point of points) ctx.lineTo(point.x, point.y);
      ctx.lineDashOffset = -style * 4 * unit;
      ctx.lineWidth = 4 * unit;
      ctx.strokeStyle = 'rgba(18, 16, 11, .25)';
      ctx.globalAlpha = 1;
      ctx.stroke();
      ctx.lineWidth = 2.2 * unit;
      ctx.strokeStyle = routeColors[style];
      ctx.globalAlpha = .6;
      ctx.stroke();
    }
    ctx.restore();
    for (const { x, y, label, kind, selected, routeStyle } of markers) {
      const routeColor = routeColors[routeStyle];
      const color = colors[kind];
      const radius = (selected ? 5 : 4) * unit;
      if (selected || routeColor) {
        ctx.beginPath();
        ctx.arc(x, y, 9 * unit, 0, 2 * Math.PI);
        ctx.strokeStyle = routeColor ?? '#f7eed4';
        ctx.lineWidth = 1.5 * unit;
        ctx.stroke();
      }
      ctx.beginPath();
      if (kind === 'exit') {
        ctx.moveTo(x, y - radius);
        ctx.lineTo(x + radius, y);
        ctx.lineTo(x, y + radius);
        ctx.lineTo(x - radius, y);
        ctx.closePath();
      } else {
        ctx.arc(x, y, radius, 0, 2 * Math.PI);
      }
      ctx.fillStyle = '#181712';
      ctx.fill();
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.5 * unit;
      ctx.stroke();

      const labelWidth = Math.ceil(ctx.measureText(label).width) + 12 * unit;
      const labelHeight = 22 * unit;
      const labelX = x + labelWidth + 12 * unit > width ? Math.max(0, x - labelWidth - 8 * unit) : x + 8 * unit;
      const labelY = Math.max(0, Math.min(height - labelHeight, y - labelHeight / 2));
      ctx.fillStyle = 'rgba(19, 19, 16, .86)';
      ctx.fillRect(labelX, labelY, labelWidth, labelHeight);
      ctx.fillStyle = color;
      ctx.fillRect(labelX, labelY + 3 * unit, unit, labelHeight - 6 * unit);
      ctx.fillText(label, labelX + 6 * unit, labelY + labelHeight / 2);
    }
    if (route?.message) {
      const { origin } = route;
      const messageWidth = ctx.measureText(route.message).width + 14 * unit;
      const x = Math.max(0, Math.min(width - messageWidth, origin.x - messageWidth / 2));
      const y = Math.max(0, Math.min(height - 22 * unit, origin.y + 18 * unit));
      ctx.fillStyle = 'rgba(19, 19, 16, .86)';
      ctx.fillRect(x, y, messageWidth, 22 * unit);
      ctx.fillStyle = '#f1dfb3';
      ctx.fillText(route.message, x + 7 * unit, y + 11 * unit);
    }
  };
</script>
</html>`

export const toolbarTitle = 'SuperPoE2 游戏浮层工具栏'
export const toolbarGlowInset = 8
export const toolbarDocument = `<!doctype html>
<html lang="zh-CN">
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<title>${toolbarTitle}</title>
<style>
  * { box-sizing: border-box; }
  html, body { width: 100%; height: 100%; margin: 0; overflow: hidden; background: transparent; }
  body { padding: ${toolbarGlowInset}px; }
  .toolbar {
    position: relative;
    display: flex;
    align-items: center;
    gap: 6px;
    height: 100%;
    border: 1px solid #65996d;
    border-radius: 4px;
    padding: 3px 5px;
    background: #1a1a13;
    color: #ead29b;
    font: 12px 'Segoe UI', 'Microsoft YaHei UI', sans-serif;
    white-space: nowrap;
  }
  .toolbar::after {
    content: '';
    position: absolute;
    inset: -1px;
    border: 1px solid #9ae9ab;
    border-radius: inherit;
    box-shadow: 0 0 7px 1px #6fe78d;
    pointer-events: none;
    animation: toolbar-glow 2.8s ease-in-out infinite alternate;
  }
  @keyframes toolbar-glow { from { opacity: .32; } to { opacity: .78; } }
  @media (prefers-reduced-motion: reduce) { .toolbar::after { animation: none; opacity: .54; } }
  .features { display: flex; gap: 3px; min-width: 0; overflow-x: auto; scrollbar-width: none; }
  .feature {
    position: relative;
    flex: 0 0 26px;
    height: 24px;
    display: grid;
    place-items: center;
    color: #b9b0a3;
  }
  .feature[data-tone='waiting'] { color: #e6c47d; }
  .feature[data-tone='active'] { color: #9cdbb4; }
  .feature[data-tone='failed'] { color: #eeab96; }
  .feature::after {
    content: '';
    position: absolute;
    right: 2px;
    bottom: 2px;
    width: 7px;
    height: 7px;
    border: 1px solid #1a1a13;
    border-radius: 50%;
    background: currentColor;
  }
  .feature-icon {
    position: relative;
    width: 15px;
    height: 15px;
    border: 1px solid currentColor;
    border-radius: 3px;
  }
  .feature[data-feature='map-radar'] .feature-icon { border-radius: 50%; }
  .feature[data-feature='map-radar'] .feature-icon::before {
    content: '';
    position: absolute;
    inset: 3px;
    border: 1px solid currentColor;
    border-radius: 50%;
  }
  .feature[data-feature='map-radar'] .feature-icon::after {
    content: '';
    position: absolute;
    top: 6px;
    left: 6px;
    width: 8px;
    height: 1px;
    background: currentColor;
    transform: rotate(-45deg);
    transform-origin: left;
  }
  .feature[data-feature='map-timer'] .feature-icon { border-radius: 50%; }
  .feature[data-feature='map-timer'] .feature-icon::before {
    content: '';
    position: absolute;
    top: 2px;
    left: 6px;
    width: 4px;
    height: 5px;
    border-left: 1px solid currentColor;
    border-bottom: 1px solid currentColor;
  }
  button {
    flex: none;
    height: 24px;
    width: 28px;
    padding: 0;
    border: 1px solid #88754f;
    border-radius: 3px;
    background: #302719;
    color: #f0deb7;
    font: 16px/1 'Segoe UI Symbol', sans-serif;
    cursor: pointer;
  }
  button:hover, button:focus-visible { border-color: #d4b681; background: #42331d; }
  button:active { background: #524023; }
</style>
<div class="toolbar" role="group" aria-label="游戏浮层工具栏">
  <div class="features"></div>
  <button type="button" title="打开游戏浮层页面" aria-label="打开游戏浮层页面">⚙︎</button>
</div>
<script>
  const features = document.querySelector('.features');
  features.addEventListener('wheel', event => {
    if (features.scrollWidth <= features.clientWidth || !event.deltaY) return;
    features.scrollLeft += event.deltaY;
  }, { passive: true });
  window.pob2OverlayToolbar.onChanged(entries => {
    const scrollLeft = features.scrollLeft;
    features.replaceChildren(...entries.map(entry => {
      const feature = document.createElement('div');
      feature.className = 'feature';
      feature.dataset.feature = entry.id;
      feature.dataset.tone = entry.tone;
      feature.title = entry.label + ' · ' + entry.text;
      feature.setAttribute('role', 'img');
      feature.setAttribute('aria-label', feature.title);
      const icon = document.createElement('span');
      icon.className = 'feature-icon';
      icon.setAttribute('aria-hidden', 'true');
      feature.append(icon);
      return feature;
    }));
    features.scrollLeft = scrollLeft;
  });
  const settings = document.querySelector('button');
  settings.addEventListener('click', async () => {
    try {
      await window.pob2OverlayToolbar.openSettings();
    } catch (error) {
      console.error(error);
      settings.title = '暂时无法打开游戏浮层页面，点击重试';
    }
  });
</script>
</html>`
