import { SUPPORTED_LANGS, TRANSLATIONS, WATERFALL_ICON_COLUMNS } from './i18n.js?v=33';

// 0. 开屏花型旋转加载进度（真实追踪首屏素材/字体/页面就绪并在完成后模糊淡出）
const pageLoader = document.getElementById('page-loader');
const loaderPercentEl = document.getElementById('loader-percent');
const loaderBarFillEl = document.getElementById('loader-bar-fill');
let pageLoaderFinished = !pageLoader;
const pageLoaderCallbacks = [];

function onPageLoaderSettled(cb) {
  if (pageLoaderFinished) {
    cb();
  } else {
    pageLoaderCallbacks.push(cb);
  }
}

if (pageLoader) {
  document.documentElement.classList.add('is-loading');
  const prefersReducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const startTime = performance.now();
  const minDurationMs = prefersReducedMotion ? 120 : 420;
  const maxWaitMs = 1350;

  let targetProgress = 24;
  let displayProgress = 0;
  let loadedReady = document.readyState === 'complete';
  let leavingStarted = false;

  const bumpTarget = val => {
    if (val > targetProgress) targetProgress = Math.min(100, val);
  };

  // 仅追踪首屏可见核心素材（字标 + 看板娘静态图 + 字体短超时），不再被非首屏或远端字体全量阻塞
  const heroWordmarkImg = document.querySelector('.hero-wordmark');
  const heroMascotImg = document.querySelector('.home-mascot-stage .mascot-art');
  const waitImg = (img, milestone) => new Promise(resolve => {
    if (!img || img.complete) {
      bumpTarget(milestone);
      resolve();
      return;
    }
    const done = () => { bumpTarget(milestone); resolve(); };
    img.addEventListener('load', done, { once: true });
    img.addEventListener('error', done, { once: true });
  });

  const markFullyLoaded = () => {
    if (loadedReady) return;
    loadedReady = true;
    bumpTarget(100);
  };

  const heroReadyPromises = [
    waitImg(heroWordmarkImg, 48),
    waitImg(heroMascotImg, 78)
  ];
  if (document.fonts?.ready) {
    heroReadyPromises.push(
      Promise.race([
        document.fonts.ready,
        new Promise(resolve => window.setTimeout(resolve, 480))
      ]).then(() => bumpTarget(90))
    );
  } else {
    bumpTarget(90);
  }

  Promise.all(heroReadyPromises).then(markFullyLoaded);
  if (loadedReady) {
    bumpTarget(100);
  } else {
    window.addEventListener('load', markFullyLoaded, { once: true });
  }
  window.setTimeout(markFullyLoaded, maxWaitMs);

  const finishLoader = () => {
    if (leavingStarted) return;
    leavingStarted = true;
    if (loaderPercentEl) loaderPercentEl.textContent = '100';
    if (loaderBarFillEl) loaderBarFillEl.style.transform = 'scaleX(1)';

    window.setTimeout(() => {
      document.documentElement.classList.remove('is-loading');
      document.body.classList.remove('is-page-loading');
      document.body.classList.add('is-page-revealing');
      pageLoader.classList.add('is-leaving');

      window.setTimeout(() => {
        pageLoader.hidden = true;
        document.body.classList.remove('is-page-revealing');
        pageLoaderFinished = true;
        while (pageLoaderCallbacks.length) {
          pageLoaderCallbacks.shift()?.();
        }
      }, prefersReducedMotion ? 140 : 480);
    }, prefersReducedMotion ? 30 : 80);
  };

  const tickLoader = now => {
    if (leavingStarted) return;
    const elapsed = now - startTime;
    const minRatio = Math.min(1, elapsed / minDurationMs);
    // 在真实加载完成前缓步攀升至最多 92%，确保进度连续自然
    const organicFloor = loadedReady ? 100 : Math.min(92, 16 + minRatio * 74);
    const goal = loadedReady
      ? (elapsed >= minDurationMs ? 100 : Math.min(96, minRatio * 96))
      : Math.max(targetProgress, organicFloor);

    const easeRate = loadedReady && elapsed >= minDurationMs ? 0.24 : 0.12;
    displayProgress += (goal - displayProgress) * easeRate;
    if (goal === 100 && displayProgress > 99.3) {
      displayProgress = 100;
    }

    const shownInt = Math.min(100, Math.round(displayProgress));
    if (loaderPercentEl) loaderPercentEl.textContent = String(shownInt);
    if (loaderBarFillEl) loaderBarFillEl.style.transform = `scaleX(${(displayProgress / 100).toFixed(4)})`;

    if (displayProgress >= 100 && loadedReady && elapsed >= minDurationMs) {
      finishLoader();
      return;
    }
    requestAnimationFrame(tickLoader);
  };

  requestAnimationFrame(tickLoader);
} else {
  document.body.classList.remove('is-page-loading');
}

// 1. 整页舞台追踪、沉浸式侧栏自适应变色与键盘翻页（无乒乓闪烁）
const stages = Array.from(document.querySelectorAll('.page-stage'));
const railLinks = Array.from(document.querySelectorAll('.rail-nav a'));
const mobileNavLinks = Array.from(document.querySelectorAll('.mobile-nav-list a'));
const railIndexEl = document.getElementById('rail-index');
const mobileMenuBtn = document.getElementById('mobile-menu-btn');
const mobileTopDrawer = document.getElementById('mobile-top-drawer');
const mobileMenuBackdrop = document.getElementById('mobile-menu-backdrop');
let mobileMenuOpen = false;
let currentStageIdx = -1;
let lockedTargetIdx = -1;
let unlockTimer = 0;
let scrollTicking = false;
let lastStableWidth = window.innerWidth;
let stableVh = Math.max(window.innerHeight, 560);
let isMobileViewport = lastStableWidth <= 1024;
let stageMetrics = [];
let cachedMaxScroll = 0;
let metricsRaf = 0;
let heroInView = true;
let dialogueInView = false;
let pluginsInView = false;
let mobileScrollPaused = false;
let mobileScrollResumeTimer = 0;

function measureStageMetrics() {
  metricsRaf = 0;
  if (!stages.length) return;
  const scrollY = window.scrollY || 0;
  stageMetrics = stages.map(stage => {
    const r = stage.getBoundingClientRect();
    return { top: r.top + scrollY, bottom: r.bottom + scrollY };
  });
  cachedMaxScroll = Math.max(0, document.documentElement.scrollHeight - stableVh);
}

function scheduleMeasureStageMetrics() {
  if (metricsRaf) return;
  metricsRaf = window.requestAnimationFrame(measureStageMetrics);
}

function updateStableViewport(force = false) {
  const w = window.innerWidth;
  // 手机端（尤其是 Edge / Safari）上下工具栏收起与展开只会改变 innerHeight，不触发宽度变化；
  // 忽略纯高度抖动，防止首屏高度、视差背景与章节探测跟随地址栏乱跳。
  if (!force && w <= 1024 && Math.abs(w - lastStableWidth) < 24) {
    return false;
  }
  lastStableWidth = w;
  isMobileViewport = w <= 1024;
  stableVh = Math.max(window.innerHeight, 560);
  if (isMobileViewport) {
    const lockedHeroH = Math.max(580, Math.min(window.innerHeight, 860));
    document.documentElement.style.setProperty('--mobile-hero-h', `${lockedHeroH}px`);
  } else {
    document.documentElement.style.removeProperty('--mobile-hero-h');
  }
  scheduleMeasureStageMetrics();
  return true;
}
updateStableViewport(true);

function setMobileMenuOpen(open, restoreFocus = false) {
  if (!mobileMenuBtn || !mobileTopDrawer) return;
  mobileMenuOpen = Boolean(open);
  document.body.classList.toggle('is-mobile-menu-open', mobileMenuOpen);
  mobileMenuBtn.setAttribute('aria-expanded', String(mobileMenuOpen));
  mobileTopDrawer.classList.toggle('is-open', mobileMenuOpen);
  mobileTopDrawer.setAttribute('aria-hidden', String(!mobileMenuOpen));
  mobileTopDrawer.inert = !mobileMenuOpen;
  mobileMenuBackdrop?.classList.toggle('is-open', mobileMenuOpen);
  const dict = TRANSLATIONS[activeLang] || TRANSLATIONS['zh-CN'];
  mobileMenuBtn.setAttribute('aria-label', mobileMenuOpen ? dict.menuCloseAria : dict.menuOpenAria);
  if (!mobileMenuOpen && restoreFocus) {
    mobileMenuBtn.focus({ preventScroll: true });
  }
}

if (mobileTopDrawer) {
  mobileTopDrawer.inert = true;
}

function setActiveStageByIndex(idx) {
  if (idx < 0 || idx >= stages.length) return;
  const stage = stages[idx];
  stage.classList.add('is-visited');
  if (idx === currentStageIdx) return;
  currentStageIdx = idx;

  for (let i = 0; i < stages.length; i++) {
    stages[i].classList.toggle('is-current', i === idx);
  }

  const indexCode = stage.dataset.index || String(idx + 1).padStart(2, '0');
  if (railIndexEl && railIndexEl.textContent !== indexCode) {
    railIndexEl.textContent = indexCode;
  }

  const theme = stage.dataset.theme || 'light';
  if (document.body.dataset.railTheme !== theme) {
    document.body.dataset.railTheme = theme;
  }

  const targetHref = `#${stage.id}`;
  for (const link of [...railLinks, ...mobileNavLinks]) {
    const isMatch = link.getAttribute('href') === targetHref;
    if (isMatch) {
      if (link.getAttribute('aria-current') !== 'location') {
        link.setAttribute('aria-current', 'location');
      }
    } else if (link.hasAttribute('aria-current')) {
      link.removeAttribute('aria-current');
    }
  }
}

function lockNavigationToStage(idx) {
  if (idx < 0 || idx >= stages.length) return;
  lockedTargetIdx = idx;
  setActiveStageByIndex(idx);
  clearTimeout(unlockTimer);
  unlockTimer = window.setTimeout(() => {
    lockedTargetIdx = -1;
    syncActiveStageFromScroll();
  }, 900);
}

function syncActiveStageFromScroll(scrollY = window.scrollY || 0) {
  scrollTicking = false;
  if (!stages.length) return;
  if (stageMetrics.length !== stages.length) measureStageMetrics();

  const probeY = scrollY + stableVh * 0.44;
  let foundIdx = 0;
  let bestDist = Infinity;

  for (let i = 0; i < stageMetrics.length; i++) {
    const m = stageMetrics[i];
    if (m.top <= probeY && m.bottom >= probeY) {
      foundIdx = i;
      bestDist = 0;
      break;
    }
    const dist = Math.min(Math.abs(m.top - probeY), Math.abs(m.bottom - probeY));
    if (dist < bestDist) {
      bestDist = dist;
      foundIdx = i;
    }
  }

  if (lockedTargetIdx !== -1) {
    if (foundIdx === lockedTargetIdx) {
      lockedTargetIdx = -1;
      clearTimeout(unlockTimer);
    } else {
      return;
    }
  }

  setActiveStageByIndex(foundIdx);
}

function pauseMascotDuringMobileScroll() {
  if (!isMobileViewport || !heroInView) return;
  if (!mobileScrollPaused) {
    mobileScrollPaused = true;
    syncMascotActiveState();
  }
  clearTimeout(mobileScrollResumeTimer);
  mobileScrollResumeTimer = window.setTimeout(() => {
    mobileScrollPaused = false;
    syncMascotActiveState();
  }, 140);
}

function onViewportScroll() {
  if (!vectorHydrated && (window.scrollY || 0) > 120) {
    hydrateDeferredVectors();
  }
  if (isMobileViewport) {
    pauseMascotDuringMobileScroll();
    if (!scrollTicking) {
      scrollTicking = true;
      window.requestAnimationFrame(() => {
        const y = window.scrollY || 0;
        syncActiveStageFromScroll(y);
        if (!reducedMotion.matches) {
          smoothScrollY = y;
          renderParallax(y);
        }
      });
    }
    return;
  }

  if (!scrollTicking) {
    scrollTicking = true;
    window.requestAnimationFrame(() => syncActiveStageFromScroll(window.scrollY || 0));
  }
  requestParallaxFrame();
  if (heroInView) scheduleMascotViewportSync();
}

if (stages.length) {
  stages[0].classList.add('is-in-view');
  setActiveStageByIndex(0);
  window.addEventListener('scroll', onViewportScroll, { passive: true });
  window.addEventListener('load', () => {
    measureStageMetrics();
    if (!reducedMotion.matches) renderParallax(window.scrollY || 0);
  }, { once: true });
  window.addEventListener('resize', () => {
    if (updateStableViewport(false)) {
      onViewportScroll();
    }
  }, { passive: true });
  window.addEventListener('orientationchange', () => {
    window.setTimeout(() => {
      updateStableViewport(true);
      onViewportScroll();
    }, 140);
  }, { passive: true });
  window.addEventListener('wheel', () => {
    if (lockedTargetIdx !== -1) {
      lockedTargetIdx = -1;
      clearTimeout(unlockTimer);
    }
  }, { passive: true });
  window.addEventListener('touchmove', () => {
    if (lockedTargetIdx !== -1) {
      lockedTargetIdx = -1;
      clearTimeout(unlockTimer);
    }
  }, { passive: true });

  if ('IntersectionObserver' in window) {
    const viewObserver = new IntersectionObserver(
      entries => {
        for (const entry of entries) {
          const target = entry.target;
          target.classList.toggle('is-in-view', entry.isIntersecting);
          if (entry.isIntersecting) {
            target.classList.add('is-visited');
          }
          if (target === stages[0]) {
            heroInView = entry.isIntersecting;
            syncMascotActiveState();
            if (!heroInView) {
              postToMascot({ type: 'kigtts-home' });
            } else if (!isMobileViewport) {
              scheduleMascotViewportSync();
            }
          } else if (target === stages[1]) {
            dialogueInView = entry.isIntersecting;
            if (dialogueInView) hydrateDeferredVectors();
            if (!dialogueInView) resetPreviewParallax();
          } else if (target === stages[2]) {
            pluginsInView = entry.isIntersecting;
            if (!pluginsInView) resetMarketParallax();
          }
        }
      },
      { rootMargin: '-12px 0px', threshold: 0 }
    );
    for (const s of stages) viewObserver.observe(s);
  } else {
    for (const s of stages) {
      s.classList.add('is-visited', 'is-in-view');
    }
  }
}

// 点击锚点跳转时直接锁定目标屏，避免平滑滚动途经中间屏导致左栏跳闪
document.addEventListener('click', e => {
  const anchor = e.target.closest('a[href^="#"]');
  if (!anchor) return;
  const hash = anchor.getAttribute('href');
  if (!hash || hash === '#' || hash === '#main') return;
  const idx = stages.findIndex(s => `#${s.id}` === hash);
  if (idx !== -1) {
    if (idx === 1) hydrateDeferredVectors();
    lockNavigationToStage(idx);
  }
});

// 桌面端方向键 / PageUp / PageDown 整页切换
window.addEventListener('keydown', e => {
  if (window.innerWidth <= 1024 || window.innerHeight < 700) return;
  if (e.altKey || e.ctrlKey || e.metaKey) return;
  const tag = document.activeElement?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || mobileMenuOpen) return;

  if (e.key === 'PageDown' || e.key === 'ArrowDown') {
    const targetIdx = currentStageIdx + 1;
    const targetStage = stages[targetIdx];
    if (targetStage) {
      e.preventDefault();
      lockNavigationToStage(targetIdx);
      targetStage.scrollIntoView({ behavior: 'smooth' });
    }
  } else if (e.key === 'PageUp' || e.key === 'ArrowUp') {
    const prevIdx = currentStageIdx - 1;
    const prev = stages[prevIdx];
    if (prev) {
      e.preventDefault();
      lockNavigationToStage(prevIdx);
      prev.scrollIntoView({ behavior: 'smooth' });
    }
  }
});

if (mobileMenuBtn && mobileTopDrawer) {
  mobileMenuBtn.addEventListener('click', () => {
    setMobileMenuOpen(!mobileMenuOpen, false);
  });
  mobileMenuBackdrop?.addEventListener('click', () => {
    setMobileMenuOpen(false, false);
  });
  mobileTopDrawer.addEventListener('click', e => {
    if (e.target.closest('a')) setMobileMenuOpen(false, false);
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && mobileMenuOpen) {
      setMobileMenuOpen(false, true);
    }
  });
  window.addEventListener('resize', () => {
    if (mobileMenuOpen && window.innerWidth > 1024) {
      setMobileMenuOpen(false, false);
    }
  }, { passive: true });
}

// 2. 全域连贯氛围底层与阻尼花型视差引擎（静止时自动休眠零占用）
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
const ambWashWarm = document.getElementById('amb-wash-warm');
const ambWashJade = document.getElementById('amb-wash-jade');
const ambF1 = document.getElementById('amb-f1');
const ambF2 = document.getElementById('amb-f2');
const ambF3 = document.getElementById('amb-f3');
const ambF4 = document.getElementById('amb-f4');
const ambF5 = document.getElementById('amb-f5');
const dlBloom1 = document.getElementById('dl-bloom-1');
const dlBloom2 = document.getElementById('dl-bloom-2');
const stageWatermarks = stages.map(s => s.querySelector('.bg-watermark'));

let smoothScrollY = window.scrollY || 0;
let parallaxRaf = 0;
let lastWarmOp = '';
let lastJadeOp = '';

function renderParallax(y) {
  const vh = stableVh;
  const flow = y / vh;

  if (ambWashWarm) {
    const warmStr = (Math.max(0, 1 - Math.abs(flow - 1.45) * 0.85) * 0.88).toFixed(3);
    if (warmStr !== lastWarmOp) {
      lastWarmOp = warmStr;
      ambWashWarm.style.opacity = warmStr;
    }
  }
  if (ambWashJade) {
    const jadeStr = (Math.max(0, Math.sin(Math.min(flow, 3.0) * 0.95)) * 0.78).toFixed(3);
    if (jadeStr !== lastJadeOp) {
      lastJadeOp = jadeStr;
      ambWashJade.style.opacity = jadeStr;
    }
  }

  if (ambF1) {
    ambF1.style.transform = `translate3d(${(Math.sin(flow * 0.9) * 36).toFixed(1)}px, ${(-y * 0.14).toFixed(1)}px, 0) rotate(${(y * 0.032).toFixed(2)}deg)`;
  }
  if (ambF2) {
    ambF2.style.transform = `translate3d(${(-Math.sin(flow * 0.75) * 28).toFixed(1)}px, ${(y * 0.085).toFixed(1)}px, 0) rotate(${(-y * 0.045).toFixed(2)}deg)`;
  }
  if (ambF3) {
    ambF3.style.transform = `translate3d(${(Math.cos(flow * 0.65) * 32).toFixed(1)}px, ${(-y * 0.175).toFixed(1)}px, 0) rotate(${(-14 + y * 0.026).toFixed(2)}deg)`;
  }
  if (ambF4) {
    ambF4.style.transform = `translate3d(${(Math.sin(flow * 1.15) * 50).toFixed(1)}px, ${(-y * 0.26).toFixed(1)}px, 0) rotate(${(y * 0.058).toFixed(2)}deg)`;
  }
  if (ambF5) {
    ambF5.style.transform = `translate3d(${(-Math.cos(flow * 1.3) * 42).toFixed(1)}px, ${(-y * 0.215).toFixed(1)}px, 0) rotate(${(-y * 0.082).toFixed(2)}deg)`;
  }

  const dlDelta = y - cachedMaxScroll;
  if (cachedMaxScroll > 0 && y > cachedMaxScroll - vh * 1.5) {
    if (dlBloom1) {
      dlBloom1.style.transform = `translate3d(0, ${(-dlDelta * 0.14).toFixed(1)}px, 0) rotate(${(y * 0.024).toFixed(2)}deg)`;
    }
    if (dlBloom2) {
      dlBloom2.style.transform = `translate3d(0, ${(-dlDelta * 0.22).toFixed(1)}px, 0) rotate(${(-y * 0.046).toFixed(2)}deg)`;
    }
  }

  for (let i = 0; i < stageMetrics.length; i++) {
    const wm = stageWatermarks[i];
    if (!wm) continue;
    const relTop = stageMetrics[i].top - y;
    const relBottom = stageMetrics[i].bottom - y;
    if (relBottom < -vh || relTop > vh * 2) continue;
    const shift = Math.max(-56, Math.min(56, -relTop * 0.11));
    wm.style.transform = `translate3d(0, ${shift.toFixed(1)}px, 0)`;
  }
}

function stepParallax() {
  parallaxRaf = 0;
  if (reducedMotion.matches) return;
  const targetY = window.scrollY || 0;
  const diff = targetY - smoothScrollY;
  if (Math.abs(diff) > 0.25) {
    smoothScrollY += diff * 0.14;
    renderParallax(smoothScrollY);
    parallaxRaf = window.requestAnimationFrame(stepParallax);
  } else {
    smoothScrollY = targetY;
    renderParallax(smoothScrollY);
  }
}

function requestParallaxFrame() {
  if (reducedMotion.matches || parallaxRaf) return;
  parallaxRaf = window.requestAnimationFrame(stepParallax);
}

if (!reducedMotion.matches) {
  renderParallax(smoothScrollY);
}

// 3. 首屏兔耳少女动态立绘交互（全屏鼠标追踪 + 手机重力感应）
const fallbackPic = document.querySelector('.home-mascot-stage picture');
const mascotImg = fallbackPic?.querySelector('img');
let mascotFrame;
let vpSyncRaf = 0;
let pointerRaf = 0;
let lastPointerX = 0;
let lastPointerY = 0;

function postToMascot(msg) {
  try {
    mascotFrame?.contentWindow?.postMessage(msg, '*');
  } catch {
    // 忽略沙箱加载前的瞬态异常
  }
}

let lastMascotActiveSent = null;
function syncMascotActiveState(force = false) {
  if (!mascotFrame || !mascotFrame.classList.contains('ready')) return;
  const active = heroInView && !mobileScrollPaused;
  if (!force && active === lastMascotActiveSent) return;
  lastMascotActiveSent = active;
  postToMascot({ type: 'kigtts-active', active });
}

function syncMascotViewport() {
  vpSyncRaf = 0;
  if (!mascotFrame || !mascotFrame.classList.contains('ready')) return;
  if (!heroInView) {
    postToMascot({ type: 'kigtts-home' });
    return;
  }
  const r = mascotFrame.getBoundingClientRect();
  if (!r.width || !r.height) return;
  postToMascot({
    type: 'kigtts-viewport',
    left: r.left,
    top: r.top,
    width: r.width,
    height: r.height,
    vw: window.innerWidth,
    vh: window.innerHeight
  });
}

function scheduleMascotViewportSync() {
  if (!mascotFrame || vpSyncRaf) return;
  vpSyncRaf = window.requestAnimationFrame(syncMascotViewport);
}

function syncMascot() {
  if (!fallbackPic || !mascotImg) return;
  if (reducedMotion.matches) {
    mascotFrame?.remove();
    mascotFrame = undefined;
    fallbackPic.hidden = false;
    return;
  }
  if (mascotFrame) return;

  const frame = document.createElement('iframe');
  frame.className = 'mascot-art mascot-frame';
  frame.title = 'KIGTTS 兔耳少女互动立绘';
  frame.tabIndex = -1;
  frame.setAttribute('scrolling', 'no');
  frame.setAttribute('sandbox', 'allow-scripts');
  frame.src = mascotImg.dataset.interactiveSrc || 'assets/mascot-interactive.html';
  frame.addEventListener('load', () => {
    if (mascotFrame !== frame) return;
    frame.classList.add('ready');
    fallbackPic.hidden = true;
    if (!isMobileViewport) {
      scheduleMascotViewportSync();
    }
    syncMascotActiveState(true);
  }, { once: true });
  mascotFrame = frame;
  fallbackPic.after(frame);
}

reducedMotion.addEventListener('change', syncMascot);
onPageLoaderSettled(syncMascot);

// 桌面端全屏鼠标跟随（首屏立绘 + 第 02/03 屏预览图分层视差，离屏自动零开销）
window.addEventListener('pointermove', e => {
  if (e.pointerType !== 'mouse' && e.pointerType !== 'pen') return;
  if (dialogueInView || pluginsInView) {
    const nx = ((e.clientX / Math.max(window.innerWidth, 1)) - 0.5) * 2;
    const ny = ((e.clientY / Math.max(window.innerHeight, 1)) - 0.5) * 2;
    setPreviewParallaxTarget(nx, ny);
  }
  if (!mascotFrame || !mascotFrame.classList.contains('ready')) return;
  if ((window.scrollY || 0) > window.innerHeight * 1.05) return;
  lastPointerX = e.clientX;
  lastPointerY = e.clientY;
  if (!pointerRaf) {
    pointerRaf = window.requestAnimationFrame(() => {
      pointerRaf = 0;
      postToMascot({ type: 'kigtts-pointer', clientX: lastPointerX, clientY: lastPointerY });
    });
  }
}, { passive: true });

document.documentElement.addEventListener('mouseleave', () => {
  postToMascot({ type: 'kigtts-home' });
  setPreviewParallaxTarget(0, 0);
});
window.addEventListener('blur', () => {
  postToMascot({ type: 'kigtts-home' });
  setPreviewParallaxTarget(0, 0);
});
window.addEventListener('message', e => {
  if (!mascotFrame || e.source !== mascotFrame.contentWindow) return;
  if (e.data && e.data.type === 'kigtts-interact') {
    if (mobileScrollPaused) {
      mobileScrollPaused = false;
      clearTimeout(mobileScrollResumeTimer);
      syncMascotActiveState(true);
    }
  }
});

// 移动端重力感应 / 陀螺仪倾角跟随（兼容 Android 直连与 iOS 手势授权）
let hasOrientationSensor = false;
let baseTiltY = null;
let baseGravY = null;
let gyroRaf = 0;
let lastGyroSentAt = 0;
let pendingGyroX = 0;
let pendingGyroY = 0;

function flushGyro(now) {
  gyroRaf = 0;
  if (mobileScrollPaused) return;
  if (now - lastGyroSentAt < 30) return;
  lastGyroSentAt = now;
  if (heroInView && mascotFrame && mascotFrame.classList.contains('ready')) {
    postToMascot({ type: 'kigtts-gyro', x: pendingGyroX, y: pendingGyroY });
  }
  if (dialogueInView || pluginsInView) {
    setPreviewParallaxTarget(pendingGyroX, pendingGyroY);
  }
}

function queueGyro(nx, ny) {
  if (mobileScrollPaused) return;
  if (!heroInView && !dialogueInView && !pluginsInView) return;
  pendingGyroX = Math.max(-1, Math.min(1, nx));
  pendingGyroY = Math.max(-1, Math.min(1, ny));
  if (!gyroRaf) {
    gyroRaf = window.requestAnimationFrame(flushGyro);
  }
}

function handleDeviceOrientation(e) {
  if (e.gamma == null || e.beta == null) return;
  if (mobileScrollPaused) return;
  if (!heroInView && !dialogueInView && !pluginsInView) return;
  hasOrientationSensor = true;

  const angle = window.screen?.orientation?.angle ?? window.orientation ?? 0;
  let tiltX = e.gamma;
  let tiltY = e.beta;
  if (angle === 90) {
    tiltX = e.beta;
    tiltY = -e.gamma;
  } else if (angle === -90 || angle === 270) {
    tiltX = -e.beta;
    tiltY = e.gamma;
  } else if (angle === 180) {
    tiltX = -e.gamma;
    tiltY = -e.beta;
  }

  if (baseTiltY === null) {
    baseTiltY = tiltY;
  } else {
    baseTiltY += (tiltY - baseTiltY) * 0.015;
  }

  queueGyro(tiltX / 25, (tiltY - baseTiltY) / 22);
}

function handleDeviceMotion(e) {
  if (hasOrientationSensor) return;
  if (mobileScrollPaused) return;
  if (!heroInView && !dialogueInView && !pluginsInView) return;
  const ag = e.accelerationIncludingGravity;
  if (!ag || ag.x == null || ag.y == null) return;

  if (baseGravY === null) {
    baseGravY = ag.y;
  } else {
    baseGravY += (ag.y - baseGravY) * 0.02;
  }

  queueGyro(-ag.x / 5.0, -(ag.y - baseGravY) / 4.5);
}

let motionBound = false;
function bindMotionSensors() {
  if (motionBound) return;
  motionBound = true;
  window.addEventListener('deviceorientation', handleDeviceOrientation, { passive: true });
  window.addEventListener('devicemotion', handleDeviceMotion, { passive: true });
}

if (typeof window.DeviceOrientationEvent !== 'undefined') {
  if (typeof window.DeviceOrientationEvent.requestPermission === 'function') {
    const unlockMotion = () => {
      window.DeviceOrientationEvent.requestPermission()
        .then(state => {
          if (state === 'granted') bindMotionSensors();
        })
        .catch(() => {});
    };
    window.addEventListener('touchend', unlockMotion, { once: true, passive: true });
    window.addEventListener('click', unlockMotion, { once: true, passive: true });
  } else {
    bindMotionSensors();
  }
}

// 4. 第 02 屏：8 页横向功能图册翻页控制 + 多功能实时交互预览
const albumTabsContainer = document.querySelector('.album-tabs');
const albumTabs = Array.from(document.querySelectorAll('.album-tab'));
const albumTrack = document.getElementById('album-track');
const albumViewport = document.getElementById('album-viewport');
const albumSpreads = Array.from(document.querySelectorAll('.album-spread'));
const albumPrevBtn = document.getElementById('album-prev');
const albumFwdBtn = document.getElementById('album-fwd');
const albumIdxLabel = document.getElementById('album-idx-label');

const liveBubble = document.getElementById('live-bubble');
const liveBubbleText = document.getElementById('live-bubble-text');
const phraseBtns = document.querySelectorAll('.phrase-btn');
const floatDemo = document.getElementById('float-demo');
const floatOrbBtn = document.getElementById('float-orb-btn');
const lockNotifBtn = document.getElementById('lock-notif-btn');
const lockPopupPanel = document.getElementById('lock-popup-panel');
const lockSpeakBtn = document.getElementById('lock-speak-btn');
const themeDemo = document.getElementById('theme-demo');
const themeSwatches = document.querySelectorAll('.theme-swatch');
const themeDarkBtn = document.getElementById('theme-dark-btn');
const cameraDemo = document.getElementById('camera-demo');
const camFxBtns = document.querySelectorAll('.cam-fx-btn');
const camShutterBtn = document.getElementById('cam-shutter-btn');
const spreadArts = albumSpreads.map(s => s.querySelector('.spread-art'));
const marketArtStage = document.querySelector('.market-art-stage');

let previewTx = 0;
let previewTy = 0;
let previewX = 0;
let previewY = 0;
let previewParallaxRaf = 0;

function applyPreviewVars(el, x, y) {
  if (!el) return;
  el.style.setProperty('--apx', x.toFixed(3));
  el.style.setProperty('--apy', y.toFixed(3));
}

function resetPreviewParallax() {
  for (const el of spreadArts) applyPreviewVars(el, 0, 0);
}

function resetMarketParallax() {
  applyPreviewVars(marketArtStage, 0, 0);
}

function stepPreviewParallax() {
  previewParallaxRaf = 0;
  if (reducedMotion.matches) return;
  previewX += (previewTx - previewX) * 0.14;
  previewY += (previewTy - previewY) * 0.14;
  const activeArt = spreadArts[currentSlideIdx];
  if (dialogueInView && activeArt) {
    applyPreviewVars(activeArt, previewX, previewY);
  }
  if (pluginsInView && marketArtStage) {
    applyPreviewVars(marketArtStage, previewX, previewY);
  }
  if (Math.abs(previewTx - previewX) > 0.002 || Math.abs(previewTy - previewY) > 0.002) {
    previewParallaxRaf = window.requestAnimationFrame(stepPreviewParallax);
  }
}

function setPreviewParallaxTarget(nx, ny) {
  if (reducedMotion.matches) return;
  previewTx = Math.max(-1, Math.min(1, nx));
  previewTy = Math.max(-1, Math.min(1, ny));
  if (!previewParallaxRaf) {
    previewParallaxRaf = window.requestAnimationFrame(stepPreviewParallax);
  }
}

// Slide 03/05/08 共享纯矢量素材按需加载器（接近第 02 屏时以 .txt 载入再转 image/svg+xml Blob，既规避热铁盒大体积 .svg 502，也不阻塞首屏加载与解码显存）
const deferredVectorImgs = Array.from(document.querySelectorAll('img[data-svg-src]'));
let vectorHydrated = false;
function hydrateDeferredVectors() {
  if (vectorHydrated || !deferredVectorImgs.length) return;
  vectorHydrated = true;
  const groups = new Map();
  for (const img of deferredVectorImgs) {
    const src = img.dataset.svgSrc;
    if (!src) continue;
    if (!groups.has(src)) groups.set(src, []);
    groups.get(src).push(img);
  }
  for (const [src, imgs] of groups) {
    fetch(src)
      .then(res => {
        if (!res.ok) throw new Error(String(res.status));
        return res.text();
      })
      .then(svgText => {
        const url = URL.createObjectURL(new Blob([svgText], { type: 'image/svg+xml;charset=utf-8' }));
        for (const img of imgs) {
          img.src = url;
        }
      })
      .catch(() => {
        for (const img of imgs) {
          if (img.dataset.fallbackSrc) {
            img.src = img.dataset.fallbackSrc;
          }
        }
      });
  }
}
// 首屏零阻塞：用户向下轻滑（>120px）、点击第 02 屏导航或切换图册页时立即静默预载，到达第 02 屏前即完成无损矢量解码
if ((window.scrollY || 0) > 120 || window.location.hash === '#dialogue') {
  onPageLoaderSettled(hydrateDeferredVectors);
}

// Slide 03: 纯矢量特效相机实时切换表情特效（原图 / 嘻嘻 / 不嘻嘻 / 智慧 / 圆框眼镜）+ 快门试拍闪光
let camFlashTimer = 0;
if (cameraDemo) {
  for (const btn of camFxBtns) {
    btn.addEventListener('click', () => {
      const fx = btn.dataset.effect || 'none';
      cameraDemo.dataset.effect = fx;
      for (const b of camFxBtns) {
        const active = b === btn;
        b.classList.toggle('is-active', active);
        b.setAttribute('aria-pressed', String(active));
      }
    });
  }
  camShutterBtn?.addEventListener('click', () => {
    cameraDemo.classList.remove('is-flashing');
    void cameraDemo.offsetWidth;
    cameraDemo.classList.add('is-flashing');
    clearTimeout(camFlashTimer);
    camFlashTimer = window.setTimeout(() => {
      cameraDemo.classList.remove('is-flashing');
    }, 380);
  });
}

let activeLang = 'zh-CN';
let activeSpeechLocale = 'zh-CN';
let activePhraseIdx = '1';
let currentSlideIdx = 0;
const totalSlides = albumSpreads.length;

function goToSlide(rawIdx, focusTab = false) {
  if (!albumTrack || !totalSlides) return;
  const destIdx = ((rawIdx % totalSlides) + totalSlides) % totalSlides;
  if (destIdx > 0) hydrateDeferredVectors();
  currentSlideIdx = destIdx;
  albumTrack.style.setProperty('--album-idx', String(destIdx));
  if (albumViewport) albumViewport.scrollLeft = 0;

  if (albumIdxLabel) {
    albumIdxLabel.textContent = String(destIdx + 1).padStart(2, '0');
  }

  for (let i = 0; i < albumTabs.length; i++) {
    const active = i === destIdx;
    const tab = albumTabs[i];
    tab.classList.toggle('is-active', active);
    tab.setAttribute('aria-selected', String(active));
    tab.tabIndex = active ? 0 : -1;
    if (active && albumTabsContainer) {
      const targetLeft = tab.offsetLeft - (albumTabsContainer.clientWidth - tab.offsetWidth) / 2;
      albumTabsContainer.scrollTo({
        left: Math.max(0, targetLeft),
        behavior: reducedMotion.matches ? 'auto' : 'smooth'
      });
      if (focusTab) tab.focus({ preventScroll: true });
    }
  }

  for (let i = 0; i < albumSpreads.length; i++) {
    const visible = i === destIdx;
    albumSpreads[i].setAttribute('aria-hidden', String(!visible));
    albumSpreads[i].inert = !visible;
    if (!visible) applyPreviewVars(spreadArts[i], 0, 0);
  }
  if (dialogueInView && spreadArts[destIdx]) {
    applyPreviewVars(spreadArts[destIdx], previewX, previewY);
  }
}

goToSlide(0, false);

for (const tab of albumTabs) {
  tab.addEventListener('click', () => {
    goToSlide(Number(tab.dataset.slide || 0), false);
  });
}

albumTabsContainer?.addEventListener('keydown', e => {
  if (e.key === 'ArrowRight') {
    e.preventDefault();
    goToSlide(currentSlideIdx + 1, true);
  } else if (e.key === 'ArrowLeft') {
    e.preventDefault();
    goToSlide(currentSlideIdx - 1, true);
  } else if (e.key === 'Home') {
    e.preventDefault();
    goToSlide(0, true);
  } else if (e.key === 'End') {
    e.preventDefault();
    goToSlide(totalSlides - 1, true);
  }
});

albumPrevBtn?.addEventListener('click', () => goToSlide(currentSlideIdx - 1, false));
albumFwdBtn?.addEventListener('click', () => goToSlide(currentSlideIdx + 1, false));

// 处于第 02 屏时支持键盘左右方向键直接翻阅图册
window.addEventListener('keydown', e => {
  if (e.altKey || e.ctrlKey || e.metaKey) return;
  if (stages[currentStageIdx]?.id !== 'dialogue') return;
  const activeEl = document.activeElement;
  const tag = activeEl?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || mobileMenuOpen) return;
  if (albumTabsContainer?.contains(activeEl)) return;

  if (e.key === 'ArrowRight') {
    e.preventDefault();
    goToSlide(currentSlideIdx + 1, false);
  } else if (e.key === 'ArrowLeft') {
    e.preventDefault();
    goToSlide(currentSlideIdx - 1, false);
  }
});

// 触屏左右滑动与触控板横向轻扫翻页
if (albumViewport) {
  let swipeStartX = 0;
  let swipeStartY = 0;
  let trackingSwipe = false;

  albumViewport.addEventListener('pointerdown', e => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (e.target.closest('button, a')) return;
    swipeStartX = e.clientX;
    swipeStartY = e.clientY;
    trackingSwipe = true;
  }, { passive: true });

  albumViewport.addEventListener('pointerup', e => {
    if (!trackingSwipe) return;
    trackingSwipe = false;
    const dx = e.clientX - swipeStartX;
    const dy = e.clientY - swipeStartY;
    if (Math.abs(dx) > 36 && Math.abs(dx) > Math.abs(dy) * 1.2) {
      goToSlide(dx < 0 ? currentSlideIdx + 1 : currentSlideIdx - 1, false);
    }
  }, { passive: true });

  albumViewport.addEventListener('pointercancel', () => {
    trackingSwipe = false;
  }, { passive: true });

  let wheelCooldownUntil = 0;
  albumViewport.addEventListener('wheel', e => {
    if (Math.abs(e.deltaX) > 34 && Math.abs(e.deltaX) > Math.abs(e.deltaY) * 1.35) {
      e.preventDefault();
      const now = performance.now();
      if (now < wheelCooldownUntil) return;
      wheelCooldownUntil = now + 460;
      goToSlide(e.deltaX > 0 ? currentSlideIdx + 1 : currentSlideIdx - 1, false);
    }
  }, { passive: false });
}

function updateLiveBubble(text, animate = true) {
  if (!liveBubble || !liveBubbleText) return;
  liveBubbleText.textContent = text;
  if (!animate) return;
  liveBubble.classList.remove('pop');
  void liveBubble.offsetWidth;
  liveBubble.classList.add('pop');
  setTimeout(() => liveBubble.classList.remove('pop'), 360);
}

function speakSampleText(text, triggerBtn) {
  for (const b of phraseBtns) b.classList.remove('is-speaking');
  lockSpeakBtn?.classList.remove('is-speaking');
  triggerBtn?.classList.add('is-speaking');

  if ('speechSynthesis' in window && text) {
    window.speechSynthesis.cancel();
    duckBgmForSpeech();
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = activeSpeechLocale;
    utter.rate = 1.02;
    const finishSpeech = () => {
      triggerBtn?.classList.remove('is-speaking');
      unduckBgmAfterSpeech();
    };
    utter.onend = finishSpeech;
    utter.onerror = finishSpeech;
    window.speechSynthesis.speak(utter);
  } else if (triggerBtn) {
    setTimeout(() => triggerBtn.classList.remove('is-speaking'), 1200);
  }
}

for (const btn of phraseBtns) {
  btn.addEventListener('click', () => {
    activePhraseIdx = btn.dataset.phraseIdx || '1';
    if (btn.dataset.bubble) updateLiveBubble(btn.dataset.bubble, true);
    speakSampleText(btn.dataset.say, btn);
  });
}

// Slide 06: 实机悬浮球（贴边半隐圆球 ↔ 12瓣花朵关闭钮 + 5项半圆弧轮盘）展开 / 收起演示
if (floatDemo && floatOrbBtn) {
  floatOrbBtn.setAttribute('aria-expanded', 'true');
  floatOrbBtn.addEventListener('click', () => {
    const open = floatDemo.classList.toggle('is-open');
    floatOrbBtn.setAttribute('aria-expanded', String(open));
  });
  floatDemo.querySelector('.ros-backdrop')?.addEventListener('click', () => {
    const open = floatDemo.classList.toggle('is-open');
    floatOrbBtn.setAttribute('aria-expanded', String(open));
  });
}

// Slide 07: 锁屏实况通知点按弹出临时字幕 + 朗读演示
lockNotifBtn?.addEventListener('click', () => {
  if (!lockPopupPanel) return;
  lockPopupPanel.classList.remove('pop');
  void lockPopupPanel.offsetWidth;
  lockPopupPanel.classList.add('pop');
  setTimeout(() => lockPopupPanel.classList.remove('pop'), 380);
});

lockSpeakBtn?.addEventListener('click', () => {
  const dict = TRANSLATIONS[activeLang] || TRANSLATIONS['zh-CN'];
  speakSampleText(dict.f7LockCard, lockSpeakBtn);
});

// Slide 08: 多彩主题色板与深色外观实时预览
for (const swatch of themeSwatches) {
  swatch.addEventListener('click', () => {
    const palette = swatch.dataset.palette || 'teal';
    if (themeDemo) themeDemo.dataset.palette = palette;
    for (const s of themeSwatches) {
      const active = s === swatch;
      s.classList.toggle('is-active', active);
      s.setAttribute('aria-pressed', String(active));
    }
  });
}

themeDarkBtn?.addEventListener('click', () => {
  if (!themeDemo) return;
  const isDark = themeDemo.dataset.dark !== 'true';
  themeDemo.dataset.dark = String(isDark);
  themeDarkBtn.classList.toggle('is-active', isDark);
  themeDarkBtn.setAttribute('aria-pressed', String(isDark));
});

// 5. 第 03 屏：限定区域内的轻量纯图标瀑布流渲染 + 四语言国际化切换
const waterfallEl = document.getElementById('market-waterfall');
const langPicker = document.getElementById('lang-picker');
const langTrigger = document.getElementById('lang-trigger');
const langMenu = document.getElementById('lang-menu');
const langCurrentLabel = document.getElementById('lang-current-label');
const langOpts = document.querySelectorAll('.lang-opt');
const mobileLangBtns = document.querySelectorAll('.m-lang-btn');
const metaDescEl = document.querySelector('meta[name="description"]');
let langMenuOpen = false;

function setLangMenuOpen(open, restoreFocus = false) {
  if (!langPicker || !langTrigger || !langMenu) return;
  langMenuOpen = Boolean(open);
  langPicker.classList.toggle('is-open', langMenuOpen);
  langTrigger.setAttribute('aria-expanded', String(langMenuOpen));
  langMenu.setAttribute('aria-hidden', String(!langMenuOpen));
  langMenu.inert = !langMenuOpen;
  if (!langMenuOpen && restoreFocus) {
    langTrigger.focus({ preventScroll: true });
  }
}

if (langMenu) {
  langMenu.inert = true;
}

function renderWaterfall() {
  if (!waterfallEl || waterfallEl.childElementCount > 0) return;
  waterfallEl.innerHTML = WATERFALL_ICON_COLUMNS.map(col => {
    const doubled = [...col, ...col];
    const tilesHtml = doubled.map(item => (
      `<div class="wf-art-tile tone-${item.tone} shape-${item.shape}">
        <svg class="icon"><use href="#${item.icon}"/></svg>
      </div>`
    )).join('');
    return `<div class="wf-col">${tilesHtml}</div>`;
  }).join('');
}
renderWaterfall();

function normalizeLang(raw) {
  if (!raw) return 'zh-CN';
  const low = raw.toLowerCase();
  if (low.startsWith('ja')) return 'ja';
  if (low.startsWith('ko')) return 'ko';
  if (low.startsWith('en')) return 'en';
  if (low.startsWith('zh-tw') || low.startsWith('zh-hk') || low.startsWith('zh-mo') || low.includes('hant')) {
    return 'zh-TW';
  }
  return 'zh-CN';
}

// 6. 下载区动态二维码（默认官网二维码，悬停 QQ 群/群号切换对应群二维码）、一键复制与 Cookie/BGM 管理
const copyBtn = document.getElementById('copy-group');
const copyLabel = document.getElementById('copy-group-label');
const dlPrimaryRow = document.getElementById('dl-primary-row');
const dlBtnModelscope = document.getElementById('dl-btn-modelscope');
const dlBtnGithub = document.getElementById('dl-btn-github');
const dlQrBox = document.getElementById('dl-qr-box');
const dlQrTitle = document.getElementById('dl-qr-title');
const dlQrSub = document.getElementById('dl-qr-sub');
const dlQrImgs = Array.from(document.querySelectorAll('.dl-qr-img'));
const dlQqTriggers = Array.from(document.querySelectorAll('.dl-qq-trigger'));
let dlQrMode = 'site';
let copyTimer = 0;

function syncDownloadOrderUi(lang = activeLang) {
  if (!dlPrimaryRow || !dlBtnModelscope || !dlBtnGithub) return;
  const preferModelscope = lang === 'zh-CN';
  if (preferModelscope) {
    dlPrimaryRow.append(dlBtnModelscope, dlBtnGithub);
    dlBtnModelscope.className = 'btn btn-lime';
    dlBtnGithub.className = 'btn-glass';
  } else {
    dlPrimaryRow.append(dlBtnGithub, dlBtnModelscope);
    dlBtnGithub.className = 'btn btn-lime';
    dlBtnModelscope.className = 'btn-glass';
  }
}

function syncDownloadQrUi(mode = dlQrMode) {
  if (!dlQrBox) return;
  const nextMode = mode === 'group1' || mode === 'group2' ? mode : 'site';
  dlQrMode = nextMode;
  dlQrBox.dataset.qrMode = nextMode;
  for (const img of dlQrImgs) {
    img.classList.toggle('is-visible', img.dataset.qrImg === nextMode);
  }
  const dict = TRANSLATIONS[activeLang] || TRANSLATIONS['zh-CN'];
  if (nextMode === 'group1') {
    if (dlQrTitle) dlQrTitle.textContent = dict.dlQrTitle1;
    if (dlQrSub) dlQrSub.textContent = dict.dlQrSub1;
  } else if (nextMode === 'group2') {
    if (dlQrTitle) dlQrTitle.textContent = dict.dlQrTitle2;
    if (dlQrSub) dlQrSub.textContent = dict.dlQrSub2;
  } else {
    if (dlQrTitle) dlQrTitle.textContent = dict.dlQrTitleSite;
    if (dlQrSub) dlQrSub.textContent = dict.dlQrSubSite;
  }
}

for (const trigger of dlQqTriggers) {
  const targetMode = trigger.dataset.qrMode || 'group2';
  trigger.addEventListener('pointerenter', e => {
    if (e.pointerType && e.pointerType !== 'mouse' && e.pointerType !== 'pen') return;
    syncDownloadQrUi(targetMode);
  });
  trigger.addEventListener('pointerleave', e => {
    if (e.pointerType && e.pointerType !== 'mouse' && e.pointerType !== 'pen') return;
    syncDownloadQrUi('site');
  });
  trigger.addEventListener('focus', () => {
    syncDownloadQrUi(targetMode);
  });
  trigger.addEventListener('blur', () => {
    syncDownloadQrUi('site');
  });
}

// Cookie 与本地存储同意管理（仅在用户同意后才持久化语言与背景音乐偏好）
const COOKIE_CONSENT_KEY = 'kigtts_cookie_consent';
const COOKIE_MAX_AGE = 60 * 60 * 24 * 180; // 180 天
const LANG_STORAGE_KEY = 'kigtts-lang';
const BGM_STORAGE_KEY = 'kigtts-bgm';

const cookieBanner = document.getElementById('cookie-banner');
const cookieStatusEl = document.getElementById('cookie-status');
const cookieCloseBtn = document.getElementById('cookie-close');
const cookieAcceptBtn = document.getElementById('cookie-accept');
const cookieDeclineBtn = document.getElementById('cookie-decline');
const cookieSettingsBtn = document.getElementById('cookie-settings-btn');
const cookieDetailsEl = document.getElementById('cookie-details');

function readCookieConsent() {
  try {
    const pairs = document.cookie ? document.cookie.split(';') : [];
    for (const part of pairs) {
      const idx = part.indexOf('=');
      if (idx === -1) continue;
      const k = part.slice(0, idx).trim();
      if (k === COOKIE_CONSENT_KEY) {
        const val = decodeURIComponent(part.slice(idx + 1).trim());
        if (val === 'accepted' || val === 'declined') return val;
      }
    }
  } catch {
    // 忽略异常环境下的 Cookie 访问限制
  }
  try {
    const fallback = localStorage.getItem(COOKIE_CONSENT_KEY);
    if (fallback === 'accepted' || fallback === 'declined') return fallback;
  } catch {
    // 忽略隐私模式存储限制
  }
  return null;
}

function writeCookieConsent(state) {
  const secureFlag = window.location.protocol === 'https:' ? '; Secure' : '';
  try {
    document.cookie = `${COOKIE_CONSENT_KEY}=${encodeURIComponent(state)}; Path=/; Max-Age=${COOKIE_MAX_AGE}; SameSite=Lax${secureFlag}`;
  } catch {
    // 忽略 file:// 或沙盒环境的 Cookie 写入限制
  }
  try {
    localStorage.setItem(COOKIE_CONSENT_KEY, state);
  } catch {
    // 忽略隐私模式存储限制
  }
}

let cookieConsent = readCookieConsent();
let cookieHideTimer = 0;

function canStorePreferences() {
  return cookieConsent === 'accepted';
}

function clearOptionalPreferences() {
  try {
    localStorage.removeItem(LANG_STORAGE_KEY);
    localStorage.removeItem(BGM_STORAGE_KEY);
  } catch {
    // 忽略隐私模式存储限制
  }
}

if (cookieConsent === 'declined') {
  clearOptionalPreferences();
}

// 音频文件已预降 -10 dB（-22.8 LUFS），配合 0.60 播放音量 ≈ 原曲 18% 柔和氛围；支持渐入渐出、首次交互解锁、朗读避让与切页自动暂停
const bgmAudio = document.getElementById('site-bgm');
const bgmButtons = [
  document.getElementById('bgm-toggle'),
  document.getElementById('bgm-toggle-mobile')
].filter(Boolean);

const BGM_TARGET_VOL = 0.60;
const BGM_DUCK_VOL = 0.14;

let bgmDesired = true;
let bgmIsPlaying = false;
let bgmDucked = false;
let bgmPausedByVisibility = false;
let bgmFadeRaf = 0;
let bgmDuckFallbackTimer = 0;
let bgmUnlockBound = false;
let bgmOpSeq = 0;

if (canStorePreferences()) {
  try {
    if (localStorage.getItem(BGM_STORAGE_KEY) === 'off') {
      bgmDesired = false;
    }
  } catch {
    // 忽略隐私模式存储限制
  }
}

const LOCALE_FONT_URLS = {
  'zh-TW': 'https://fonts.googleapis.com/css2?family=Noto+Sans+TC:wght@400..900&display=swap',
  ja: 'https://fonts.googleapis.com/css2?family=Noto+Sans+JP:wght@400..900&display=swap',
  ko: 'https://fonts.googleapis.com/css2?family=Noto+Sans+KR:wght@400..900&display=swap'
};
const loadedLocaleFonts = new Set(['zh-CN', 'en']);
function ensureLocaleFont(code) {
  if (loadedLocaleFonts.has(code)) return;
  const href = LOCALE_FONT_URLS[code];
  if (!href) return;
  loadedLocaleFonts.add(code);
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = href;
  document.head.appendChild(link);
}

let initialLangHydrated = false;
function applyLanguage(code, persist = true) {
  const normalized = TRANSLATIONS[code] ? code : normalizeLang(code);
  const dict = TRANSLATIONS[normalized];
  const langMeta = SUPPORTED_LANGS.find(l => l.code === normalized) || SUPPORTED_LANGS[0];
  const isInitialZhDefault = !initialLangHydrated && normalized === 'zh-CN';
  initialLangHydrated = true;
  activeLang = normalized;
  activeSpeechLocale = langMeta.speech;
  ensureLocaleFont(normalized);

  if (!isInitialZhDefault) {
    document.documentElement.lang = normalized;
    document.title = dict.metaTitle;
    if (metaDescEl) metaDescEl.setAttribute('content', dict.metaDesc);
    if (langCurrentLabel) langCurrentLabel.textContent = langMeta.label;

    for (const el of document.querySelectorAll('[data-i18n]')) {
      const key = el.dataset.i18n;
      if (key && dict[key] != null && el.textContent !== dict[key]) {
        el.textContent = dict[key];
      }
    }
    for (const el of document.querySelectorAll('[data-i18n-aria]')) {
      const key = el.dataset.i18nAria;
      if (key && dict[key] != null && el.getAttribute('aria-label') !== dict[key]) {
        el.setAttribute('aria-label', dict[key]);
      }
    }
    for (const el of document.querySelectorAll('[data-i18n-title]')) {
      const key = el.dataset.i18nTitle;
      if (key && dict[key] != null && el.getAttribute('title') !== dict[key]) {
        el.setAttribute('title', dict[key]);
      }
    }
    for (const el of document.querySelectorAll('[data-i18n-alt]')) {
      const key = el.dataset.i18nAlt;
      if (key && dict[key] != null && el.getAttribute('alt') !== dict[key]) {
        el.setAttribute('alt', dict[key]);
      }
    }
  }

  for (const btn of phraseBtns) {
    const idx = btn.dataset.phraseIdx;
    if (idx && dict[`p${idx}Bubble`]) {
      btn.dataset.bubble = dict[`p${idx}Bubble`];
      btn.dataset.say = dict[`p${idx}Say`];
    }
  }

  const bubbleKey = `p${activePhraseIdx}Bubble`;
  updateLiveBubble(dict[bubbleKey] || dict.p1Bubble, false);

  for (const opt of langOpts) {
    opt.classList.toggle('is-active', opt.dataset.lang === normalized);
  }
  for (const mBtn of mobileLangBtns) {
    mBtn.classList.toggle('is-active', mBtn.dataset.lang === normalized);
  }

  syncBgmUi();
  syncCookieUi();
  syncDownloadOrderUi(normalized);
  syncDownloadQrUi(dlQrMode);
  if (mobileMenuBtn) {
    mobileMenuBtn.setAttribute('aria-label', mobileMenuOpen ? dict.menuCloseAria : dict.menuOpenAria);
  }
  if (!isInitialZhDefault) {
    scheduleMeasureStageMetrics();
  }

  if (persist && canStorePreferences()) {
    try {
      localStorage.setItem(LANG_STORAGE_KEY, normalized);
    } catch {
      // 忽略隐私模式存储限制
    }
  }
}

for (const opt of langOpts) {
  opt.addEventListener('click', () => {
    applyLanguage(opt.dataset.lang || 'zh-CN', true);
    setLangMenuOpen(false, false);
  });
}

for (const mBtn of mobileLangBtns) {
  mBtn.addEventListener('click', () => {
    applyLanguage(mBtn.dataset.lang || 'zh-CN', true);
    setMobileMenuOpen(false, false);
  });
}

if (langPicker && langTrigger) {
  langTrigger.addEventListener('click', () => {
    setLangMenuOpen(!langMenuOpen, false);
  });
  document.addEventListener('click', e => {
    if (langMenuOpen && !langPicker.contains(e.target)) {
      setLangMenuOpen(false, false);
    }
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && langMenuOpen) {
      setLangMenuOpen(false, true);
    }
  });
}

let initialLang = 'zh-CN';
try {
  const saved = canStorePreferences() ? localStorage.getItem(LANG_STORAGE_KEY) : null;
  initialLang = saved ? normalizeLang(saved) : normalizeLang(navigator.language);
} catch {
  initialLang = normalizeLang(navigator.language);
}
applyLanguage(initialLang, false);

copyBtn?.addEventListener('click', async () => {
  const group = copyBtn.dataset.group || '1124376820';
  const dict = TRANSLATIONS[activeLang] || TRANSLATIONS['zh-CN'];
  try {
    await navigator.clipboard.writeText(group);
    if (copyLabel) copyLabel.textContent = dict.dlCopiedLabel;
    clearTimeout(copyTimer);
    copyTimer = window.setTimeout(() => {
      const latestDict = TRANSLATIONS[activeLang] || TRANSLATIONS['zh-CN'];
      if (copyLabel) copyLabel.textContent = latestDict.dlCopyLabel;
    }, 2000);
  } catch {
    if (copyLabel) copyLabel.textContent = dict.dlCopyLabel;
  }
});

// 7. 官网柔和背景音乐控制器
function getBgmActiveTargetVol() {
  return bgmDucked ? BGM_DUCK_VOL : BGM_TARGET_VOL;
}

function syncBgmUi() {
  const dict = TRANSLATIONS[activeLang] || TRANSLATIONS['zh-CN'];
  const label = bgmIsPlaying ? dict.bgmPauseAria : dict.bgmPlayAria;
  for (const btn of bgmButtons) {
    btn.classList.toggle('is-playing', bgmIsPlaying);
    btn.setAttribute('aria-pressed', String(bgmIsPlaying));
    if (label) {
      btn.setAttribute('aria-label', label);
      btn.setAttribute('title', label);
    }
  }
}

function fadeBgmVolume(targetVol, durationMs, onDone) {
  if (!bgmAudio) {
    onDone?.();
    return;
  }
  cancelAnimationFrame(bgmFadeRaf);
  const clampedTarget = Math.max(0, Math.min(1, targetVol));
  const startVol = bgmAudio.volume;
  if (durationMs <= 0 || Math.abs(clampedTarget - startVol) < 0.002) {
    bgmAudio.volume = clampedTarget;
    onDone?.();
    return;
  }
  const startTime = performance.now();
  const step = now => {
    const t = Math.min(1, (now - startTime) / durationMs);
    const eased = 1 - Math.pow(1 - t, 3);
    bgmAudio.volume = Math.max(0, Math.min(1, startVol + (clampedTarget - startVol) * eased));
    if (t < 1) {
      bgmFadeRaf = requestAnimationFrame(step);
    } else {
      bgmFadeRaf = 0;
      onDone?.();
    }
  };
  bgmFadeRaf = requestAnimationFrame(step);
}

function unbindBgmUnlock() {
  if (!bgmUnlockBound) return;
  bgmUnlockBound = false;
  document.removeEventListener('pointerdown', handleFirstInteractionUnlock, true);
  document.removeEventListener('keydown', handleFirstInteractionUnlock, true);
}

function handleFirstInteractionUnlock(e) {
  const target = e?.target;
  if (target instanceof Element && target.closest('#cookie-banner') && !target.closest('#cookie-accept')) {
    return;
  }
  unbindBgmUnlock();
  if (!bgmDesired || document.hidden) return;
  if (target instanceof Element && target.closest('#bgm-toggle, #bgm-toggle-mobile')) {
    return;
  }
  startBgm(900);
}

function bindBgmUnlock() {
  if (bgmUnlockBound || !bgmDesired) return;
  bgmUnlockBound = true;
  document.addEventListener('pointerdown', handleFirstInteractionUnlock, { capture: true, passive: true });
  document.addEventListener('keydown', handleFirstInteractionUnlock, { capture: true, passive: true });
}

function startBgm(fadeMs = 600) {
  if (!bgmAudio) return Promise.resolve(false);
  const seq = ++bgmOpSeq;
  cancelAnimationFrame(bgmFadeRaf);
  bgmAudio.volume = 0;
  let playPromise;
  try {
    playPromise = bgmAudio.play();
  } catch {
    bgmIsPlaying = false;
    syncBgmUi();
    bindBgmUnlock();
    return Promise.resolve(false);
  }
  return Promise.resolve(playPromise).then(
    () => {
      if (seq !== bgmOpSeq || !bgmDesired) {
        bgmAudio.pause();
        return false;
      }
      bgmIsPlaying = true;
      bgmPausedByVisibility = false;
      unbindBgmUnlock();
      syncBgmUi();
      fadeBgmVolume(getBgmActiveTargetVol(), fadeMs);
      return true;
    },
    () => {
      if (seq !== bgmOpSeq) return false;
      bgmIsPlaying = false;
      syncBgmUi();
      bindBgmUnlock();
      return false;
    }
  );
}

function stopBgm(fadeMs = 260) {
  if (!bgmAudio) return;
  ++bgmOpSeq;
  bgmIsPlaying = false;
  syncBgmUi();
  fadeBgmVolume(0, fadeMs, () => {
    if (!bgmIsPlaying) {
      bgmAudio.pause();
    }
  });
}

function duckBgmForSpeech() {
  bgmDucked = true;
  clearTimeout(bgmDuckFallbackTimer);
  if (bgmIsPlaying && bgmAudio && !bgmAudio.paused) {
    fadeBgmVolume(BGM_DUCK_VOL, 180);
  }
  bgmDuckFallbackTimer = window.setTimeout(() => {
    unduckBgmAfterSpeech();
  }, 8000);
}

function unduckBgmAfterSpeech() {
  bgmDucked = false;
  clearTimeout(bgmDuckFallbackTimer);
  if (bgmIsPlaying && bgmAudio && !bgmAudio.paused) {
    fadeBgmVolume(BGM_TARGET_VOL, 500);
  }
}

function persistBgmPreference(isOn) {
  if (!canStorePreferences()) return;
  try {
    localStorage.setItem(BGM_STORAGE_KEY, isOn ? 'on' : 'off');
  } catch {
    // 忽略隐私模式存储限制
  }
}

// 8. Cookie 与本地存储说明横幅交互
function syncCookieUi() {
  if (!cookieStatusEl) return;
  const dict = TRANSLATIONS[activeLang] || TRANSLATIONS['zh-CN'];
  if (cookieConsent === 'accepted') {
    cookieStatusEl.textContent = dict.cookieStatusAccepted;
    cookieStatusEl.hidden = false;
  } else if (cookieConsent === 'declined') {
    cookieStatusEl.textContent = dict.cookieStatusDeclined;
    cookieStatusEl.hidden = false;
  } else {
    cookieStatusEl.textContent = '';
    cookieStatusEl.hidden = true;
  }
  if (cookieCloseBtn) {
    cookieCloseBtn.hidden = !cookieConsent;
  }
}

function openCookieBanner(expandDetails = false) {
  if (!cookieBanner) return;
  clearTimeout(cookieHideTimer);
  syncCookieUi();
  if (cookieDetailsEl) {
    cookieDetailsEl.open = expandDetails;
  }
  cookieBanner.hidden = false;
  requestAnimationFrame(() => {
    cookieBanner.classList.add('is-open');
  });
}

function closeCookieBanner() {
  if (!cookieBanner) return;
  cookieBanner.classList.remove('is-open');
  clearTimeout(cookieHideTimer);
  cookieHideTimer = window.setTimeout(() => {
    if (!cookieBanner.classList.contains('is-open')) {
      cookieBanner.hidden = true;
    }
  }, 300);
}

function setCookieConsentDecision(state) {
  cookieConsent = state;
  writeCookieConsent(state);
  if (state === 'accepted') {
    try {
      localStorage.setItem(LANG_STORAGE_KEY, activeLang);
      localStorage.setItem(BGM_STORAGE_KEY, bgmDesired ? 'on' : 'off');
    } catch {
      // 忽略隐私模式存储限制
    }
  } else {
    clearOptionalPreferences();
  }
  syncCookieUi();
  closeCookieBanner();
}

if (cookieBanner) {
  cookieAcceptBtn?.addEventListener('click', () => {
    setCookieConsentDecision('accepted');
  });
  cookieDeclineBtn?.addEventListener('click', () => {
    setCookieConsentDecision('declined');
  });
  cookieCloseBtn?.addEventListener('click', () => {
    closeCookieBanner();
  });
  cookieSettingsBtn?.addEventListener('click', () => {
    openCookieBanner(true);
    cookieAcceptBtn?.focus({ preventScroll: true });
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && cookieConsent && !cookieBanner.hidden) {
      closeCookieBanner();
    }
  });

  syncCookieUi();
  if (!cookieConsent) {
    onPageLoaderSettled(() => {
      if (!cookieConsent) {
        openCookieBanner(false);
      }
    });
  }
}

if (bgmAudio) {
  for (const btn of bgmButtons) {
    btn.addEventListener('click', () => {
      unbindBgmUnlock();
      if (bgmIsPlaying) {
        bgmDesired = false;
        bgmPausedByVisibility = false;
        persistBgmPreference(false);
        stopBgm(260);
      } else {
        bgmDesired = true;
        persistBgmPreference(true);
        startBgm(520);
      }
    });
  }

  bgmAudio.addEventListener('pause', () => {
    if (bgmIsPlaying && !bgmPausedByVisibility) {
      bgmIsPlaying = false;
      syncBgmUi();
    }
  });

  bgmAudio.addEventListener('play', () => {
    if (!bgmIsPlaying && !bgmPausedByVisibility && bgmDesired) {
      bgmIsPlaying = true;
      syncBgmUi();
    }
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      if (bgmIsPlaying && !bgmAudio.paused) {
        bgmPausedByVisibility = true;
        cancelAnimationFrame(bgmFadeRaf);
        bgmAudio.pause();
      }
    } else if (bgmPausedByVisibility && bgmDesired) {
      bgmPausedByVisibility = false;
      startBgm(500);
    }
  });

  syncBgmUi();
  onPageLoaderSettled(() => {
    if (bgmDesired && !document.hidden && !bgmIsPlaying) {
      startBgm(950);
    }
  });
}
