import { defaultGameRadarMarkerScale, defaultGameRadarOutlineOpacity } from '../../types/gameRadar.js'

import { gameRadarIconStyles } from '../../types/gameRadarIcons.js'
import { superpoe2ToolbarLogoDataUrl } from './superpoe2ToolbarLogo.js'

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
  window.drawRadar = ({ width, height, viewport, markers, icons = [], route, outline, markerScale = ${defaultGameRadarMarkerScale}, outlineOpacity = ${defaultGameRadarOutlineOpacity} }) => {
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
      ctx.globalAlpha = Math.max(0, Math.min(1, outlineOpacity / 100));
      ctx.strokeStyle = '#b8b8b8';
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
      ctx.strokeStyle = 'rgba(4, 4, 4, .42)';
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
      ctx.fillStyle = style.symbol ? 'rgba(6, 6, 6, .92)' : style.color;
      ctx.fill();
      ctx.strokeStyle = style.symbol ? style.color : 'rgba(6, 6, 6, .82)';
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
        ctx.strokeStyle = routeColor ?? '#e5e5e5';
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
      ctx.fillStyle = edgeDirection === undefined ? '#060606' : color;
      ctx.fill();
      ctx.strokeStyle = color;
      ctx.lineWidth = 2 * markerUnit;
      ctx.stroke();

      const labelWidth = Math.min(view.width, Math.ceil(ctx.measureText(label).width) + 2 * labelPadding);
      const right = x + labelGap;
      const preferredX = right + labelWidth <= view.x + view.width ? right : x - labelGap - labelWidth;
      const labelX = Math.max(view.x, Math.min(view.x + view.width - labelWidth, preferredX));
      const labelY = Math.max(view.y, Math.min(view.y + view.height - labelHeight, y - labelHeight / 2));
      ctx.fillStyle = 'rgba(6, 6, 6, .92)';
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
      ctx.fillStyle = 'rgba(6, 6, 6, .86)';
      ctx.fillRect(x, y, messageWidth, 22 * unit);
      ctx.fillStyle = '#eaeaea';
      ctx.fillText(route.message, x + 7 * unit, y + 11 * unit);
    }
    ctx.restore();
  };
</script>
</html>`

export const toolbarTitle = 'SuperPoE2 游戏浮层工具栏'
export const toolbarGlowInset = 8
export const toolbarBaseWidth = 76
export const gameOverlayFeatureIcons = {
  'map-radar': '<svg viewBox="0 0 24 24" fill="none" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9.2" fill="currentColor" fill-opacity=".05" stroke="currentColor" stroke-width="1.6"/><path d="M12 12V2.8a9.2 9.2 0 0 1 7.54 3.92Z" fill="currentColor" fill-opacity=".24"/><path d="M12 12l7.54-5.28" stroke="currentColor" stroke-width="1.8"/><circle cx="12" cy="12" r="1.45" fill="currentColor"/><circle cx="8.7" cy="15.2" r="1.35" fill="currentColor" opacity=".82"/><circle cx="14.7" cy="16.1" r="1.1" fill="currentColor" opacity=".6"/></svg>',
  'controller-coop': '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 5.5h8c2.2 0 3.5 1.7 4 4l1.4 6.3c.6 3.1-2.2 4.4-4.1 2.4L15 15.7H9l-2.3 2.5c-1.9 2-4.7.7-4.1-2.4L4 9.5c.5-2.3 1.8-4 4-4Z"/><path d="M6.2 10.7h4M8.2 8.7v4M15 11.7h.1M17.3 9.5h.1"/></svg>',
  'map-timer': '<svg viewBox="0 0 24 24" fill="none" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9.2" fill="currentColor" fill-opacity=".05" stroke="currentColor" stroke-width="1.6"/><circle cx="12" cy="12" r="6.2" stroke="currentColor" stroke-width="1" opacity=".28"/><path d="M12 3.5v1.3M20.5 12h-1.3M12 20.5v-1.3M3.5 12h1.3" stroke="currentColor" stroke-width="1.2" opacity=".65"/><path d="M12 12L8.2 9.8" stroke="currentColor" stroke-width="1.8"/><path d="M12 12l5-2.9" stroke="currentColor" stroke-width="1.8"/><circle cx="12" cy="12" r="1.5" fill="currentColor"/></svg>',
  'market-enhancement': '<svg viewBox="0 0 24 24" fill="none" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4.2 9.4 5.9 4.8h12.2l1.7 4.6" fill="currentColor" fill-opacity=".05" stroke="currentColor" stroke-width="1.6"/><path d="M3.5 9.4h17l-1.3 2.5a2.2 2.2 0 0 1-3.9.1 2.2 2.2 0 0 1-3.9 0 2.2 2.2 0 0 1-3.9-.1Z" stroke="currentColor" stroke-width="1.5"/><path d="M5.2 12v7.4h13.6V12" stroke="currentColor" stroke-width="1.6"/><path d="M9 19.4v-4.1h6v4.1" stroke="currentColor" stroke-width="1.6"/><path d="M8.4 6.6h7.2" stroke="currentColor" stroke-width="1.1" opacity=".55"/></svg>',
  'macros': '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3.5" y="5" width="17" height="14" rx="2.2" stroke-width="1.6"/><path d="M7 9h2M15 9h2M7 13h2M15 13h2M10.5 9h3M10.5 13h3" stroke-width="1.6"/><path d="M9 19v1.6M15 19v1.6" stroke-width="1.4"/> </svg>',
  'reference-browser': '<svg viewBox="0 0 24 24" fill="none" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4.2 5.6c2.5-.5 5-.2 7.3 1.1v12c-2.3-1.3-4.8-1.6-7.3-1.1Z" fill="currentColor" fill-opacity=".06" stroke="currentColor" stroke-width="1.55"/><path d="M19.8 5.6c-2.5-.5-5-.2-7.3 1.1v12c2.3-1.3 4.8-1.6 7.3-1.1Z" fill="currentColor" fill-opacity=".06" stroke="currentColor" stroke-width="1.55"/><path d="M12 6.7v12" stroke="currentColor" stroke-width="1.45" opacity=".82"/><path d="M7 9.2c.9-.1 1.8 0 2.7.4M7 12.2c.9-.1 1.8 0 2.7.4M14.3 9.6c.9-.4 1.8-.5 2.7-.4M14.3 12.6c.9-.4 1.8-.5 2.7-.4" stroke="currentColor" stroke-width="1" opacity=".62"/></svg>',
  'equipment-calculator': '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4.5" y="2.8" width="15" height="18.4" rx="2" stroke-width="1.6"/><rect x="7.5" y="5.6" width="9" height="3.2" rx=".6" fill="currentColor" fill-opacity=".12" stroke-width="1.1"/><path d="M8 12h.1M12 12h.1M16 12h.1M8 15.5h.1M12 15.5h.1M16 15.5h.1M8 19h.1M12 19h4" stroke-width="2.1"/></svg>',
} as const

export const toolbarDocument = `<!doctype html>
<html lang="zh-CN">
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<title>${toolbarTitle}</title>
<style>
  * { box-sizing: border-box; }
  html, body { width: 100%; height: 100%; margin: 0; overflow: hidden; background: transparent; }
  body { padding: ${toolbarGlowInset}px; }
  .toolbar {
    position: relative;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 5px;
    height: 100%;
    border: 1px solid #494949;
    border-radius: 6px;
    padding: 3px 5px;
    background: linear-gradient(180deg, #131313 0%, #080808 100%);
    color: #e8e8e8;
    font: 12px 'Segoe UI', 'Microsoft YaHei UI', sans-serif;
    white-space: nowrap;
    cursor: grab;
    user-select: none;
    box-shadow: inset 0 1px 0 rgba(255, 255, 255, .08), inset 0 -1px 0 rgba(0, 0, 0, .56), 0 5px 16px rgba(0, 0, 0, .48);
  }
  .toolbar-logo {
    flex: none;
    width: 30px;
    height: 24px;
    display: block;
    padding: 0 3px;
    object-fit: contain;
    border-radius: 5px;
    filter: drop-shadow(0 1px 3px rgba(0, 0, 0, .9)) saturate(1.08);
    cursor: inherit;
    user-select: none;
  }
  .toolbar.is-dragging, .toolbar.is-dragging .toolbar-logo, .toolbar.is-dragging .feature, .toolbar.is-dragging .toolbar-settings {
    cursor: grabbing;
  }
  .toolbar::after {
    content: '';
    position: absolute;
    inset: -1px;
    border: 1px solid rgba(195, 195, 195, .48);
    border-radius: inherit;
    box-shadow: 0 0 9px 1px rgba(195, 195, 195, .18), inset 0 0 6px rgba(195, 195, 195, .06);
    pointer-events: none;
    animation: toolbar-glow 3.2s ease-in-out infinite alternate;
  }
  @keyframes toolbar-glow { from { opacity: .26; } to { opacity: .58; } }
  @media (prefers-reduced-motion: reduce) { .toolbar::after { animation: none; opacity: .44; } }
  .features { display: flex; gap: 3px; min-width: 0; overflow-x: auto; scrollbar-width: none; }
  .feature {
    position: relative;
    flex: 0 0 26px;
    height: 26px;
    display: grid;
    place-items: center;
    padding: 0;
    border: 1px solid transparent;
    border-radius: 5px;
    background: transparent;
    color: #bebebe;
    cursor: pointer;
    transition: background-color .12s ease, border-color .12s ease, filter .12s ease, transform .08s ease;
  }
  .feature[data-tone='waiting'] { color: #e6c47d; }
  .feature[data-tone='active'] { color: #9cdbb4; background: rgba(86, 174, 116, .08); }
  .feature[data-tone='failed'] { color: #eeab96; background: rgba(208, 99, 75, .10); }
  .feature[data-kind='action'] { color: #e6e6e6; background: rgba(195, 195, 195, .065); }
  .feature:hover, .feature:focus-visible {
    border-color: #6c6c6c;
    background: rgba(29, 29, 29, .88);
    filter: brightness(1.12);
  }
  .feature:active { background: #0e0e0e; transform: translateY(1px); }
  .feature::after {
    content: '';
    position: absolute;
    right: 2px;
    bottom: 2px;
    width: 5px;
    height: 5px;
    border: 1px solid #040404;
    border-radius: 50%;
    background: currentColor;
    box-shadow: 0 0 3px currentColor;
  }
  .feature[data-kind='action']::after { display: none; }
  .feature[data-tone='off']::after { opacity: .72; box-shadow: none; }
  .feature-icon {
    width: 18px;
    height: 18px;
    display: grid;
    place-items: center;
    pointer-events: none;
  }
  .feature-icon svg {
    width: 18px;
    height: 18px;
    display: block;
    overflow: visible;
    filter: drop-shadow(0 1px 1px rgba(0, 0, 0, .45));
  }
  .toolbar-settings {
    flex: none;
    height: 26px;
    width: 24px;
    display: grid;
    place-items: center;
    padding: 0;
    border: 1px solid transparent;
    border-radius: 5px;
    background: transparent;
    color: #dddddd;
    cursor: pointer;
    transition: background-color .12s ease, border-color .12s ease, color .12s ease, transform .08s ease;
  }
  .toolbar-settings-icon { width: 18px; height: 18px; display: block; }
  .toolbar-settings:hover, .toolbar-settings:focus-visible { border-color: #6c6c6c; background: rgba(29, 29, 29, .88); color: #f8f8f8; }
  .toolbar-settings:active { background: #0e0e0e; transform: translateY(1px); }
</style>
<div class="toolbar" role="group" aria-label="游戏浮层工具栏">
  <img class="toolbar-logo" src="${superpoe2ToolbarLogoDataUrl}" alt="SuperPoE2" width="24" height="24" draggable="false" title="点击打开 SuperPoE2，按住可拖动工具栏">
  <div class="features"></div>
  <button class="toolbar-settings" type="button" title="打开游戏浮层页面" aria-label="打开游戏浮层页面">
    <svg class="toolbar-settings-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  </button>
</div>
<script>
  const featureIcons = ${JSON.stringify(gameOverlayFeatureIcons)};
  const toolbar = document.querySelector('.toolbar');
  let drag = null;
  const finishDrag = event => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    const openMainWindow = drag.logo && !drag.moved;
    const pointerId = drag.pointerId;
    drag = null;
    toolbar.classList.remove('is-dragging');
    if (toolbar.hasPointerCapture(pointerId)) toolbar.releasePointerCapture(pointerId);
    const finish = window.pob2OverlayToolbar.finishMove?.();
    if (finish) finish.catch(error => console.error(error));
    if (openMainWindow) {
      const open = window.pob2OverlayToolbar.openSettings?.();
      if (open) open.catch(error => console.error(error));
    }
  };
  toolbar.addEventListener('pointerdown', event => {
    if (event.button !== 0 || (event.target instanceof Element && event.target.closest('button'))) return;
    drag = {
      pointerId: event.pointerId,
      x: event.screenX,
      y: event.screenY,
      logo: event.target instanceof Element && Boolean(event.target.closest('.toolbar-logo')),
      moved: false,
    };
    toolbar.setPointerCapture(event.pointerId);
    toolbar.classList.add('is-dragging');
    event.preventDefault();
  });
  toolbar.addEventListener('pointermove', event => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    const dx = event.screenX - drag.x;
    const dy = event.screenY - drag.y;
    if (!dx && !dy) return;
    drag.moved = true;
    drag.x = event.screenX;
    drag.y = event.screenY;
    window.pob2OverlayToolbar.moveBy?.(dx, dy);
  });
  toolbar.addEventListener('pointerup', finishDrag);
  toolbar.addEventListener('pointercancel', finishDrag);
  toolbar.addEventListener('lostpointercapture', finishDrag);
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
      feature.dataset.kind = entry.kind;
      if (entry.kind === 'status') feature.dataset.tone = entry.tone;
      const title = entry.kind === 'action'
        ? entry.label + ' · ' + entry.actionLabel
        : entry.label + ' · ' + entry.text + ' · ' + entry.actionLabel;
      feature.title = title;
      feature.setAttribute('aria-label', entry.kind === 'action' ? entry.actionLabel : entry.actionLabel + ' · ' + entry.text);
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
      icon.innerHTML = featureIcons[entry.id] || '';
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

export const coopOverlayTitle = 'SuperPoE2 手柄双开状态'
export const coopOverlayDocument = `<!doctype html>
<html lang="zh-CN">
<meta charset="utf-8">
<title>${coopOverlayTitle}</title>
<style>
  body {
    margin: 0;
    height: 100vh;
    display: grid;
    place-items: center;
    background: transparent;
    font: 13px "Segoe UI", "Microsoft YaHei", sans-serif;
  }
  main {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 0 14px;
    height: 30px;
    border: 1px solid #494949;
    border-radius: 16px;
    background: linear-gradient(#191919, #080808);
    box-shadow: inset 0 1px #ffffff14, 0 3px 7px #0008;
    color: #ccc;
  }
  strong {
    font-size: 15px;
    color: #a9d9c2;
    text-shadow: 0 0 8px #a9d9c244;
  }
  strong[data-warning] { color: #ffcb70; }
  @keyframes switched {
    from { border-color: #a9d9c2; box-shadow: 0 0 7px #a9d9c266, inset 0 0 10px #a9d9c233; }
  }
</style>
<main>双开<strong></strong></main>
<script>
  const badge = document.querySelector('main');
  const label = document.querySelector('strong');
  window.setCoopStatus = text => {
    label.textContent = text;
    label.toggleAttribute('data-warning', text.includes('离线') || text.includes('等待'));
    badge.style.animation = 'none';
    void badge.offsetWidth;
    badge.style.animation = 'switched 420ms ease-out';
  };
</script>
</html>`
