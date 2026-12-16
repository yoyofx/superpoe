import { defaultGameRadarMarkerScale } from '../../types/gameRadar.js'

import { gameRadarIconStyles } from '../../types/gameRadarIcons.js'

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
  const colors = { exit: '#f1c77a', checkpoint: '#92e4da', reward: '#e7c3e7', boss: '#ffa479', stairs: '#bfd5e7', temple: '#fb8d90', runestone: '#b0c8ff' };
  const iconStyles = ${JSON.stringify(gameRadarIconStyles)};
  const routeColors = [
    '#a7edac', '#80d8ff', '#ffcb70', '#f3aacf',
    '#c5b0ff', '#ff8b7d', '#68e5d0', '#f2f0ad',
  ];
  let outlinePath;
  window.setRadarOutline = ({ rings, radius }) => {
    const path = new Path2D();
    const trim = (dx, dy) => Math.min(0.25, radius / Math.hypot(dx, dy));
    for (const ring of rings) {
      for (let i = 0; i < ring.length; i += 2) {
        const previous = (i + ring.length - 2) % ring.length;
        const next = (i + 2) % ring.length;
        const x = ring[i];
        const y = ring[i + 1];
        const beforeX = ring[previous] - x;
        const beforeY = ring[previous + 1] - y;
        const afterX = ring[next] - x;
        const afterY = ring[next + 1] - y;
        const before = trim(beforeX, beforeY);
        const after = trim(afterX, afterY);
        if (i === 0) path.moveTo(x + beforeX * before, y + beforeY * before);
        else path.lineTo(x + beforeX * before, y + beforeY * before);
        path.quadraticCurveTo(x, y, x + afterX * after, y + afterY * after);
      }
      path.closePath();
    }
    outlinePath = path;
  };
  window.drawRadar = ({ width, height, viewport, markers, icons = [], route, outline, markerScale = ${defaultGameRadarMarkerScale} }) => {
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    ctx.clearRect(0, 0, width, height);
    const unit = window.devicePixelRatio || 1;
    const view = viewport && viewport.width > 0 && viewport.height > 0
      ? viewport
      : { x: 0, y: 0, width, height };
    ctx.save();
    ctx.beginPath();
    ctx.rect(view.x, view.y, view.width, view.height);
    ctx.clip();
    if (outline && outlinePath) {
      ctx.save();
      ctx.setTransform(outline.horizontal, 0, 0, outline.vertical, outline.x, outline.y);
      ctx.lineCap = 'round';
      ctx.lineWidth = 1.2 * unit / outline.horizontal;
      ctx.strokeStyle = 'rgba(184, 184, 184, .35)';
      ctx.stroke(outlinePath);
      ctx.restore();
    }
    ctx.textBaseline = 'middle';
    ctx.save();
    ctx.setLineDash([8 * unit, 7 * unit]);
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    for (const { points, style, approach, detached } of route?.paths ?? []) {
      if (!points.length) continue;
      const origin = detached ? points[0] : route.origin;
      ctx.beginPath();
      ctx.moveTo(origin.x, origin.y);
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
      if (approach) {
        const endpoint = points[points.length - 1];
        ctx.save();
        ctx.setLineDash([]);
        ctx.lineWidth = 1.5 * unit;
        ctx.beginPath();
        ctx.arc(endpoint.x, endpoint.y, 4 * unit, 0, 2 * Math.PI);
        ctx.stroke();
        ctx.restore();
      }
    }
    ctx.restore();
    const markerUnit = unit * markerScale / 100;
    ctx.save();
    ctx.textAlign = 'center';
    ctx.font = '700 ' + 11 * markerUnit + 'px Microsoft YaHei UI, sans-serif';
    for (const { x, y, kind } of icons) {
      const style = iconStyles[kind];
      if (!style) continue;
      const radius = style.radius * markerUnit;
      ctx.beginPath();
      ctx.arc(x, y, radius, 0, 2 * Math.PI);
      ctx.fillStyle = style.symbol ? 'rgba(21, 19, 16, .92)' : style.color;
      ctx.fill();
      ctx.strokeStyle = style.symbol ? style.color : 'rgba(21, 19, 16, .82)';
      ctx.lineWidth = markerUnit;
      ctx.stroke();
      if (style.symbol) {
        ctx.fillStyle = style.color;
        ctx.fillText(style.symbol, x, y);
      }
    }
    ctx.restore();
    const labelHeight = 28 * markerUnit;
    const labelPadding = 8 * markerUnit;
    const labelGap = 15 * markerUnit;
    ctx.font = '700 ' + 17 * markerUnit + 'px Microsoft YaHei UI, sans-serif';
    for (const { x, y, label, kind, selected, routeStyle, edgeDirection } of markers) {
      const routeColor = routeColors[routeStyle];
      const color = colors[kind];
      const radius = (selected ? 7 : 6) * markerUnit;
      if (selected || routeColor) {
        ctx.beginPath();
        ctx.arc(x, y, 11 * markerUnit, 0, 2 * Math.PI);
        ctx.strokeStyle = routeColor ?? '#f7eed4';
        ctx.lineWidth = 2 * markerUnit;
        ctx.stroke();
      }
      ctx.beginPath();
      if (kind === 'boss') {
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(edgeDirection ?? -Math.PI / 2);
        ctx.moveTo(radius, 0);
        ctx.lineTo(-radius, radius);
        ctx.lineTo(-radius, -radius);
        ctx.closePath();
        ctx.restore();
      } else if (kind === 'exit') {
        ctx.moveTo(x, y - radius);
        ctx.lineTo(x + radius, y);
        ctx.lineTo(x, y + radius);
        ctx.lineTo(x - radius, y);
        ctx.closePath();
      } else {
        ctx.arc(x, y, radius, 0, 2 * Math.PI);
      }
      ctx.fillStyle = edgeDirection === undefined ? '#181712' : color;
      ctx.fill();
      ctx.strokeStyle = color;
      ctx.lineWidth = 2 * markerUnit;
      ctx.stroke();

      const labelWidth = Math.min(view.width, Math.ceil(ctx.measureText(label).width) + 2 * labelPadding);
      const right = x + labelGap;
      const preferredX = right + labelWidth <= view.x + view.width ? right : x - labelGap - labelWidth;
      const labelX = Math.max(view.x, Math.min(view.x + view.width - labelWidth, preferredX));
      const labelY = Math.max(view.y, Math.min(view.y + view.height - labelHeight, y - labelHeight / 2));
      ctx.fillStyle = 'rgba(19, 19, 16, .92)';
      ctx.fillRect(labelX, labelY, labelWidth, labelHeight);
      ctx.fillStyle = color;
      ctx.fillRect(labelX, labelY + 4 * markerUnit, 2 * markerUnit, labelHeight - 8 * markerUnit);
      ctx.fillText(label, labelX + labelPadding, labelY + labelHeight / 2, labelWidth - 2 * labelPadding);
    }
    if (route?.message) {
      ctx.font = '600 ' + 13 * unit + 'px Microsoft YaHei UI, sans-serif';
      const { origin } = route;
      const messageWidth = ctx.measureText(route.message).width + 14 * unit;
      const x = Math.max(view.x, Math.min(view.x + view.width - messageWidth, origin.x - messageWidth / 2));
      const y = Math.max(view.y, Math.min(view.y + view.height - 22 * unit, origin.y + 18 * unit));
      ctx.fillStyle = 'rgba(19, 19, 16, .86)';
      ctx.fillRect(x, y, messageWidth, 22 * unit);
      ctx.fillStyle = '#f1dfb3';
      ctx.fillText(route.message, x + 7 * unit, y + 11 * unit);
    }
    ctx.restore();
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
    padding: 0;
    border: 1px solid transparent;
    border-radius: 3px;
    background: transparent;
    color: #b9b0a3;
    cursor: pointer;
  }
  .feature:hover, .feature:focus-visible {
    border-color: #88754f;
    background: #302719;
  }
  .feature:active { background: #42331d; }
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
  .toolbar-settings {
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
  .toolbar-settings:hover, .toolbar-settings:focus-visible { border-color: #d4b681; background: #42331d; }
  .toolbar-settings:active { background: #524023; }
</style>
<div class="toolbar" role="group" aria-label="游戏浮层工具栏">
  <div class="features"></div>
  <button class="toolbar-settings" type="button" title="打开游戏浮层页面" aria-label="打开游戏浮层页面">⚙︎</button>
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
      const feature = document.createElement('button');
      feature.type = 'button';
      feature.className = 'feature';
      feature.dataset.feature = entry.id;
      feature.dataset.tone = entry.tone;
      const title = entry.label + ' · ' + entry.text + ' · ' + entry.actionLabel;
      feature.title = title;
      feature.setAttribute('aria-label', entry.actionLabel + ' · ' + entry.text);
      feature.addEventListener('click', async () => {
        feature.title = title;
        try {
          await window.pob2OverlayToolbar.activateFeature(entry.id);
        } catch (error) {
          console.error(error);
          feature.title = entry.label + '操作失败，点击重试';
        }
      });
      const icon = document.createElement('span');
      icon.className = 'feature-icon';
      icon.setAttribute('aria-hidden', 'true');
      feature.append(icon);
      return feature;
    }));
    features.scrollLeft = scrollLeft;
  });
  const settings = document.querySelector('.toolbar-settings');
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
