const languageButton = document.querySelector('[data-language]');
const menuButton = document.querySelector('[data-menu]');
const navigation = document.querySelector('#site-nav');
const mobileNavigation = window.matchMedia('(max-width: 570px)');
const lightbox = document.querySelector('[data-lightbox]');
const lightboxImage = lightbox.querySelector('[data-lightbox-image]');
const lightboxCaption = lightbox.querySelector('[data-lightbox-caption]');
const description = document.querySelector('meta[name="description"]');
const qqDialog = document.querySelector('[data-qq-dialog]');
const qqTrigger = document.querySelector('[data-qq-trigger]');
const defaultDescription = description.content;
const defaultTitle = document.title;
const translatable = [...document.querySelectorAll('[data-en], [data-en-label], [data-en-alt]')].map((node) => ({
  node,
  text: node.textContent,
  label: node.getAttribute('aria-label'),
  alt: node.getAttribute('alt'),
}));
let previewTrigger;

function applyLanguage(english) {
  document.documentElement.lang = english ? 'en' : 'zh-CN';
  document.title = english ? 'SuperPoE2 · Path of Exile 2 Desktop Toolkit' : defaultTitle;
  description.content = english
    ? 'SuperPoE2 is a Path of Exile 2 desktop toolkit for Map Radar, campaign racing, PoB2 builds, damage analysis, live loot filters, marketplace monitoring, and the PoE2 Assistant.'
    : defaultDescription;
  languageButton.textContent = english ? '中' : 'EN';
  languageButton.setAttribute('aria-label', english ? '切换到中文' : 'Switch to English');

  for (const { node, text, label, alt } of translatable) {
    if (node.dataset.en !== undefined) node.textContent = english ? node.dataset.en : text;
    if (node.dataset.enLabel !== undefined) node.setAttribute('aria-label', english ? node.dataset.enLabel : label);
    if (node.dataset.enAlt !== undefined) node.alt = english ? node.dataset.enAlt : alt;
  }
}

function setMenu(open) {
  navigation.classList.toggle('is-open', open);
  menuButton.setAttribute('aria-expanded', String(open));
}

languageButton.addEventListener('click', () => applyLanguage(document.documentElement.lang !== 'en'));
menuButton.addEventListener('click', () => setMenu(menuButton.getAttribute('aria-expanded') !== 'true'));
navigation.addEventListener('click', (event) => {
  if (event.target.closest('a')) setMenu(false);
});
mobileNavigation.addEventListener('change', () => setMenu(false));
document.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape' || menuButton.getAttribute('aria-expanded') !== 'true') return;
  setMenu(false);
  menuButton.focus();
});

const sectionNavigation = document.querySelector('[data-section-nav]');
if (sectionNavigation) {
  const sectionLinks = [...sectionNavigation.querySelectorAll('[data-section-link]')];
  const sections = sectionLinks
    .map((link) => document.querySelector(link.getAttribute('href')))
    .filter(Boolean);
  let sectionFrame;

  function syncActiveSection() {
    sectionFrame = undefined;
    const marker = window.innerHeight * 0.38;
    let activeSection;

    for (const section of sections) {
      if (section.getBoundingClientRect().top <= marker) activeSection = section;
    }

    for (const link of sectionLinks) {
      const active = activeSection?.id === link.getAttribute('href').slice(1);
      link.classList.toggle('is-active', active);
      if (active) link.setAttribute('aria-current', 'location');
      else link.removeAttribute('aria-current');
    }
  }

  function requestSectionSync() {
    if (sectionFrame) return;
    sectionFrame = requestAnimationFrame(syncActiveSection);
  }

  window.addEventListener('scroll', requestSectionSync, { passive: true });
  window.addEventListener('resize', requestSectionSync);
  syncActiveSection();
}

for (const button of document.querySelectorAll('[data-preview]')) {
  button.addEventListener('click', () => {
    const image = button.querySelector('img');
    previewTrigger = button;
    lightbox.classList.toggle('lightbox-tall', button.hasAttribute('data-preview-tall'));
    lightboxImage.src = image.currentSrc || image.src;
    lightboxImage.alt = image.alt;
    lightboxCaption.textContent = image.alt;
    lightbox.showModal();
  });
}
lightbox.addEventListener('click', (event) => {
  if (event.target === lightbox) lightbox.close();
});
lightbox.addEventListener('close', () => {
  lightboxImage.removeAttribute('src');
  previewTrigger?.focus();
});

if (qqDialog && qqTrigger) {
  qqTrigger.addEventListener('click', () => qqDialog.showModal());
  qqDialog.addEventListener('click', (event) => {
    if (event.target === qqDialog) qqDialog.close();
  });
  qqDialog.addEventListener('close', () => qqTrigger.focus());
}

document.querySelector('[data-year]').textContent = String(new Date().getFullYear());

for (const gallery of document.querySelectorAll('[data-gallery]')) {
  const track = gallery.querySelector('.gallery-track');
  const cards = [...track.children];
  const previous = gallery.querySelector('[data-gallery-prev]');
  const next = gallery.querySelector('[data-gallery-next]');
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  let target;

  function syncControls() {
    const limit = track.scrollWidth - track.clientWidth;
    previous.disabled = track.scrollLeft <= 1;
    next.disabled = track.scrollLeft >= limit - 1;
  }

  function scrollGallery(direction) {
    const origin = cards[0].offsetLeft;
    const limit = track.scrollWidth - track.clientWidth;
    const stops = [...new Set(cards.map((card) => Math.min(limit, card.offsetLeft - origin)))];
    const left = target ?? track.scrollLeft;
    const stop = direction > 0
      ? stops.find((offset) => offset > left + 1)
      : stops.findLast((offset) => offset < left - 1);
    if (stop === undefined) return;
    target = stop;
    track.scrollTo({ left: stop, behavior: reducedMotion.matches ? 'instant' : 'smooth' });
    if (reducedMotion.matches) target = undefined;
  }

  previous.addEventListener('click', () => scrollGallery(-1));
  next.addEventListener('click', () => scrollGallery(1));
  track.addEventListener('scroll', syncControls, { passive: true });
  track.addEventListener('scrollend', () => { target = undefined; });
  track.addEventListener('pointerdown', () => { target = undefined; }, { passive: true });
  track.addEventListener('wheel', () => { target = undefined; }, { passive: true });
  new ResizeObserver(() => { target = undefined; syncControls(); }).observe(track);
  syncControls();
}
