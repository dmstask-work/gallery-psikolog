(function () {
  'use strict';

  const GITHUB_CFG = {
    owner: 'dmstask-work',
    repo: 'gallery-psikolog',
    branch: 'main',
    tokenStorageKey: 'gallery_psikolog_gh_pat'
  };

  const IMAGE_EXT_RE = /\.(png|jpe?g|webp|gif|bmp)$/i;
  const MAX_WEBP_DIM = 1800;
  const WEBP_QUALITY = 0.85;
  const MAX_ZIP_BYTES = 35 * 1024 * 1024; // 35 MB
  const MAX_ZIP_IMAGES = 120;
  const SYNC_COOLDOWN_MS = 3 * 60 * 1000; // 3 menit per target galeri
  const GALLERY_BATCH_SIZE = 12;

  const state = {
    activeTab: 'psikolog',
    selectedCategory: 'all',
    searchQuery: '',
    lastSyncedAt: null,
    categories: [],
    psychologists: [],
    katalogSop: [],
    filteredItems: [],
    renderedCount: 0,
    scrollObserver: null,
    currentZoomItem: null,
    zoom: {
      scale: 1,
      minScale: 0.5,
      maxScale: 3.5,
      step: 0.25,
      x: 0,
      y: 0,
      isDragging: false,
      startX: 0,
      startY: 0
    },
    sync: {
      isOpen: false,
      token: '',
      target: 'katalog-sop',
      parsedEntries: [],
      parsedCategories: [],
      isRunning: false,
      cooldownTimer: null
    }
  };

  const els = {
    galleryGrid: document.getElementById('galleryGrid'),
    categoryFilterBar: document.getElementById('categoryFilterBar'),
    searchInput: document.getElementById('searchInput'),
    clearSearchBtn: document.getElementById('clearSearchBtn'),
    toastContainer: document.getElementById('toastContainer'),
    backToTopBtn: document.getElementById('backToTopBtn'),
    siteHeader: document.querySelector('.site-header'),

    tabPsikolog: document.getElementById('tabPsikolog'),
    tabKatalogSop: document.getElementById('tabKatalogSop'),
    countPsikolog: document.getElementById('countPsikolog'),
    countKatalogSop: document.getElementById('countKatalogSop'),

    zoomModal: document.getElementById('zoomModal'),
    zoomLabelText: document.getElementById('zoomLabelText'),
    zoomImageName: document.getElementById('zoomImageName'),
    zoomLevelText: document.getElementById('zoomLevelText'),
    zoomViewport: document.getElementById('zoomViewport'),
    zoomStage: document.getElementById('zoomStage'),
    zoomImage: document.getElementById('zoomImage'),
    btnZoomIn: document.getElementById('btnZoomIn'),
    btnZoomOut: document.getElementById('btnZoomOut'),
    btnZoomReset: document.getElementById('btnZoomReset'),
    btnZoomCopyPhoto: document.getElementById('btnZoomCopyPhoto'),
    btnZoomClose: document.getElementById('btnZoomClose'),
    zoomCaptionBar: document.getElementById('zoomCaptionBar'),
    zoomCaptionText: document.getElementById('zoomCaptionText'),
    btnZoomCopyCaption: document.getElementById('btnZoomCopyCaption'),

    btnOpenSync: document.getElementById('btnOpenSync'),
    syncModal: document.getElementById('syncModal'),
    btnSyncClose: document.getElementById('btnSyncClose'),
    syncLoginView: document.getElementById('syncLoginView'),
    syncUploadView: document.getElementById('syncUploadView'),
    syncTokenInput: document.getElementById('syncTokenInput'),
    btnSyncLogin: document.getElementById('btnSyncLogin'),
    syncLoginError: document.getElementById('syncLoginError'),
    btnSyncLogout: document.getElementById('btnSyncLogout'),

    targetBtnSop: document.getElementById('targetBtnSop'),
    targetBtnPsikolog: document.getElementById('targetBtnPsikolog'),
    syncTargetHint: document.getElementById('syncTargetHint'),
    zipDropZone: document.getElementById('zipDropZone'),
    zipFileInput: document.getElementById('zipFileInput'),
    zipDropTitle: document.getElementById('zipDropTitle'),
    zipDropSub: document.getElementById('zipDropSub'),
    zipPreviewBox: document.getElementById('zipPreviewBox'),
    syncProgressWrap: document.getElementById('syncProgressWrap'),
    syncProgressFill: document.getElementById('syncProgressFill'),
    syncProgressLabel: document.getElementById('syncProgressLabel'),
    syncStatusBox: document.getElementById('syncStatusBox'),
    btnStartZipSync: document.getElementById('btnStartZipSync'),
    syncLastNote: document.getElementById('syncLastNote')
  };

  function parseNameFromFilename(filename) {
    if (!filename) return 'Item';
    let clean = filename.split('/').pop().split('\\').pop();
    clean = clean.replace(/\.[^/.]+$/, '');
    try {
      clean = decodeURIComponent(clean);
    } catch (_) {}
    return clean.trim();
  }

  function slugify(text) {
    return String(text || '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'item';
  }

  const SOP_CATEGORY_RULES = [
    { id: 'asesmen', name: 'Asesmen', aliases: ['asesmen', 'assesmen', 'assessment', 'assesment'] },
    { id: 'terapi', name: 'Terapi', aliases: ['terapi', 'therapy'] },
    { id: 'konseling', name: 'Konseling', aliases: ['konseling', 'counseling'] },
    { id: 'psikolog', name: 'Psikolog', aliases: ['psikolog'] }
  ];

  function parseSopTitle(rawBaseName) {
    const clean = String(rawBaseName || '').trim();
    if (!clean) {
      return {
        categoryId: 'lainnya',
        categoryName: 'Lainnya',
        name: 'Katalog SOP'
      };
    }

    const match = clean.match(/^([^\s\-–—]+)(?:[\s\-–—]+(.*))?$/);
    if (match) {
      const firstWord = match[1].trim().toLowerCase();
      const rest = (match[2] || '').trim();
      const matchedRule = SOP_CATEGORY_RULES.find((rule) => rule.aliases.includes(firstWord));

      if (matchedRule) {
        return {
          categoryId: matchedRule.id,
          categoryName: matchedRule.name,
          name: rest || matchedRule.name
        };
      }
    }

    return {
      categoryId: 'lainnya',
      categoryName: 'Lainnya',
      name: clean
    };
  }

  function sortSopCategories(categories) {
    const order = ['asesmen', 'terapi', 'konseling', 'psikolog', 'lainnya'];
    return [...categories].sort((a, b) => {
      const idxA = order.indexOf(a.id);
      const idxB = order.indexOf(b.id);
      return (idxA === -1 ? 99 : idxA) - (idxB === -1 ? 99 : idxB);
    });
  }

  function smartSortImages(items) {
    return items.sort((a, b) => {
      const nameA = (a.name || '').toLowerCase();
      const nameB = (b.name || '').toLowerCase();
      const baseA = nameA.replace(/\s*\(\d+\)$/, '');
      const baseB = nameB.replace(/\s*\(\d+\)$/, '');

      if (baseA !== baseB) {
        return baseA.localeCompare(baseB, 'id', { numeric: true });
      }

      const partA = nameA.match(/\((\d+)\)$/);
      const partB = nameB.match(/\((\d+)\)$/);
      const numA = partA ? parseInt(partA[1], 10) : 1;
      const numB = partB ? parseInt(partB[1], 10) : 1;
      return numA - numB;
    });
  }

  function formatDateTimeId(isoString) {
    if (!isoString) return 'Belum pernah sync';
    try {
      const d = new Date(isoString);
      return new Intl.DateTimeFormat('id-ID', {
        dateStyle: 'medium',
        timeStyle: 'short'
      }).format(d);
    } catch (_) {
      return isoString;
    }
  }

  function imageElementToPngBlob(imgElement) {
    return new Promise((resolve, reject) => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = imgElement.naturalWidth || 600;
        canvas.height = imgElement.naturalHeight || 750;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(imgElement, 0, 0);
        canvas.toBlob((blob) => {
          if (blob) resolve(blob);
          else reject(new Error('Canvas to Blob failed'));
        }, 'image/png');
      } catch (err) {
        reject(err);
      }
    });
  }

  async function getImagePngBlob(item, cardElement) {
    const imgEl = cardElement ? cardElement.querySelector('.card-img') : null;
    if (imgEl && imgEl.complete && imgEl.naturalWidth > 0) {
      try {
        return await imageElementToPngBlob(imgEl);
      } catch (_) {}
    }

    return new Promise((resolve, reject) => {
      const img = new Image();
      img.crossOrigin = 'Anonymous';
      img.onload = () => {
        imageElementToPngBlob(img).then(resolve).catch(reject);
      };
      img.onerror = () => reject(new Error('Image load failed'));
      img.src = item.dataUri || item.image;
    });
  }

  function blobToBase64Raw(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const res = String(reader.result || '');
        const commaIdx = res.indexOf(',');
        resolve(commaIdx >= 0 ? res.slice(commaIdx + 1) : res);
      };
      reader.onerror = () => reject(new Error('Gagal membaca blob gambar'));
      reader.readAsDataURL(blob);
    });
  }

  function convertImageBlobToWebpBase64(inputBlob) {
    return new Promise((resolve, reject) => {
      const objUrl = URL.createObjectURL(inputBlob);
      const img = new Image();
      img.onload = () => {
        URL.revokeObjectURL(objUrl);
        let width = img.naturalWidth || img.width;
        let height = img.naturalHeight || img.height;

        if (Math.max(width, height) > MAX_WEBP_DIM) {
          const ratio = MAX_WEBP_DIM / Math.max(width, height);
          width = Math.round(width * ratio);
          height = Math.round(height * ratio);
        }

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, width, height);

        canvas.toBlob(
          (webpBlob) => {
            if (webpBlob && webpBlob.type === 'image/webp') {
              blobToBase64Raw(webpBlob).then((b64) => resolve({ base64: b64, ext: 'webp' })).catch(reject);
            } else {
              blobToBase64Raw(inputBlob).then((b64) => resolve({ base64: b64, ext: 'png' })).catch(reject);
            }
          },
          'image/webp',
          WEBP_QUALITY
        );
      };
      img.onerror = () => {
        URL.revokeObjectURL(objUrl);
        reject(new Error('File gambar tidak valid'));
      };
      img.src = objUrl;
    });
  }

  async function loadGalleryData() {
    try {
      const res = await fetch(`data/manifest.json?t=${Date.now()}`, { cache: 'no-store' });
      if (res.ok) {
        const manifest = await res.json();
        state.lastSyncedAt = manifest.lastSyncedAt || null;
        state.psychologists = smartSortImages(
          (manifest.psychologists || []).map((item, idx) => ({
            id: item.id || `psikolog-${idx + 1}`,
            filename: item.filename || item.image || '',
            name: item.name || parseNameFromFilename(item.filename || item.image),
            image: item.image || '',
            caption: item.caption || ''
          }))
        );
        state.katalogSop = (manifest.katalogSop || []).map((item, idx) => ({
          id: item.id || `sop-${idx + 1}`,
          categoryId: item.categoryId || 'lainnya',
          categoryName: item.categoryName || 'Lainnya',
          filename: item.filename || item.image || '',
          name: item.name || parseNameFromFilename(item.filename || item.image),
          caption: (item.caption || '').trim(),
          image: item.image || ''
        }));

        // Bangun daftar kategori aktif dari item Katalog SOP
        const catMap = new Map();
        (manifest.categories || []).forEach((c) => {
          if (c && c.id && c.name) catMap.set(c.id, { id: c.id, name: c.name });
        });
        state.katalogSop.forEach((item) => {
          if (item.categoryId && !catMap.has(item.categoryId)) {
            catMap.set(item.categoryId, { id: item.categoryId, name: item.categoryName || item.categoryId });
          }
        });
        state.categories = sortSopCategories(
          Array.from(catMap.values()).filter((cat) =>
            state.katalogSop.some((i) => i.categoryId === cat.id)
          )
        );

        updateTabCounts();
        renderCategoryFilterBar();
        renderGallery();
        return;
      }
    } catch (_) {}

    // Fallback ke /api/images untuk kompatibilitas server lokal
    try {
      const res = await fetch('/api/images');
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data)) {
          state.psychologists = smartSortImages(
            data.map((item, idx) => ({
              id: `psikolog-${idx + 1}`,
              filename: item.filename || item.image || '',
              name: parseNameFromFilename(item.filename || item.image),
              image: item.image || `assets/daftar-psikolog/${item.filename}`,
              caption: ''
            }))
          );
          updateTabCounts();
          renderGallery();
          return;
        }
      }
    } catch (_) {}

    els.galleryGrid.innerHTML = `
      <div class="empty-state">
        <div class="empty-state-icon">⚠️</div>
        <h3 class="empty-state-title">Data Galeri Belum Tersedia</h3>
        <p class="empty-state-text">Pastikan file <code>data/manifest.json</code> tersedia atau jalankan server lokal.</p>
      </div>
    `;
  }

  function updateTabCounts() {
    els.countPsikolog.textContent = String(state.psychologists.length);
    els.countKatalogSop.textContent = String(state.katalogSop.length);
    if (els.syncLastNote) {
      els.syncLastNote.textContent = state.lastSyncedAt
        ? `Terakhir sync: ${formatDateTimeId(state.lastSyncedAt)}`
        : '';
    }
  }

  function switchTab(tabName) {
    if (tabName !== 'psikolog' && tabName !== 'katalog-sop') return;
    state.activeTab = tabName;

    const isPsikolog = tabName === 'psikolog';
    els.tabPsikolog.classList.toggle('active', isPsikolog);
    els.tabPsikolog.setAttribute('aria-selected', String(isPsikolog));
    els.tabKatalogSop.classList.toggle('active', !isPsikolog);
    els.tabKatalogSop.setAttribute('aria-selected', String(!isPsikolog));

    els.searchInput.placeholder = isPsikolog
      ? 'Cari nama psikolog...'
      : 'Cari Katalog SOP atau kategori...';

    try {
      window.history.replaceState(null, '', `#${tabName}`);
    } catch (_) {}

    renderCategoryFilterBar();
    renderGallery();
  }

  function renderCategoryFilterBar() {
    if (!els.categoryFilterBar) return;

    // Filter kategori hanya tampil di tab Katalog SOP jika ada minimal 1 kategori
    if (state.activeTab !== 'katalog-sop' || state.categories.length === 0) {
      els.categoryFilterBar.style.display = 'none';
      return;
    }

    if (
      state.selectedCategory !== 'all' &&
      !state.categories.some((c) => c.id === state.selectedCategory)
    ) {
      state.selectedCategory = 'all';
    }

    const chipsHtml = [
      `<span class="filter-label">KATEGORI:</span>`,
      `<button class="category-chip ${state.selectedCategory === 'all' ? 'active' : ''}" data-cat="all">Semua (${state.katalogSop.length})</button>`
    ];

    state.categories.forEach((cat) => {
      const count = state.katalogSop.filter((i) => i.categoryId === cat.id).length;
      const isActive = state.selectedCategory === cat.id;
      chipsHtml.push(
        `<button class="category-chip ${isActive ? 'active' : ''}" data-cat="${escapeHtml(cat.id)}">${escapeHtml(cat.name)} (${count})</button>`
      );
    });

    els.categoryFilterBar.innerHTML = chipsHtml.join('');
    els.categoryFilterBar.style.display = 'flex';

    els.categoryFilterBar.querySelectorAll('.category-chip').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.selectedCategory = btn.dataset.cat || 'all';
        renderCategoryFilterBar();
        renderGallery();
      });
    });
  }

  function getFilteredItems() {
    const q = state.searchQuery;
    if (state.activeTab === 'psikolog') {
      if (!q) return state.psychologists;
      return state.psychologists.filter(
        (item) =>
          item.name.toLowerCase().includes(q) ||
          item.filename.toLowerCase().includes(q)
      );
    }

    return state.katalogSop.filter((item) => {
      if (state.selectedCategory !== 'all' && item.categoryId !== state.selectedCategory) {
        return false;
      }
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        (item.categoryName || '').toLowerCase().includes(q) ||
        (item.caption || '').toLowerCase().includes(q)
      );
    });
  }

  function buildCardHtml(item, index, isSop) {
    const imageSrc = item.dataUri || item.image;
    const isAboveFold = index < 4;
    const loadingAttr = isAboveFold ? 'eager' : 'lazy';
    const priorityAttr = isAboveFold ? ' fetchpriority="high"' : '';
    const categoryBadge = isSop && item.categoryName
      ? `<span class="card-category-badge">${escapeHtml(item.categoryName)}</span>`
      : '';
    const captionPreview = isSop && item.caption
      ? `<p class="card-caption-preview">${escapeHtml(item.caption)}</p>`
      : '';
    const copyCaptionBtn = isSop && item.caption
      ? `<button class="btn-copy-caption" data-index="${index}" title="Salin Caption ke Clipboard"><span>📝</span><span>Salin Caption</span></button>`
      : '';
    const secondaryActionBtn = isSop
      ? `<button class="btn-copy-quick btn-download-png" data-index="${index}" title="Unduh Foto sebagai PNG">
              <span>⬇️</span>
              <span>Download</span>
            </button>`
      : `<button class="btn-copy-quick" data-index="${index}" title="Salin Foto ke Clipboard">
              <span>📋</span>
              <span>Salin</span>
            </button>`;

    return `
      <article class="psychologist-card" data-index="${index}" id="card-${escapeHtml(item.id)}">
        <div class="card-image-wrap is-loading" title="Klik foto untuk salin ke clipboard">
          <img src="${imageSrc}" alt="${escapeHtml(item.name)}" class="card-img" loading="${loadingAttr}" decoding="async"${priorityAttr}>
          <div class="copy-hover-badge">
            <span>📋</span>
            <span>Klik Salin Foto</span>
          </div>
          <div class="copied-overlay-pulse">
            <span class="pulse-check">✓</span>
            <span>FOTO TERSALIN!</span>
          </div>
        </div>

        <div class="card-bottom-bar">
          ${categoryBadge}
          <h3 class="card-name-title">${escapeHtml(item.name)}</h3>
          ${captionPreview}
          <div class="card-actions-row">
            <button class="btn-detail-trigger" data-index="${index}" title="Buka Detail &amp; Zoom Foto">
              <span>🔍</span>
              <span>Detail</span>
            </button>
            ${secondaryActionBtn}
          </div>
          ${copyCaptionBtn}
        </div>
      </article>
    `;
  }

  function disconnectScrollObserver() {
    if (state.scrollObserver) {
      state.scrollObserver.disconnect();
      state.scrollObserver = null;
    }
    const oldSentinel = document.getElementById('galleryLoadMoreSentinel');
    if (oldSentinel && oldSentinel.parentNode) {
      oldSentinel.parentNode.removeChild(oldSentinel);
    }
  }

  function appendNextGalleryBatch() {
    const items = state.filteredItems;
    const isSop = state.activeTab === 'katalog-sop';
    const start = state.renderedCount;
    if (start >= items.length) {
      disconnectScrollObserver();
      return;
    }

    const end = Math.min(start + GALLERY_BATCH_SIZE, items.length);
    const fragment = document.createDocumentFragment();
    const tempWrap = document.createElement('div');
    const htmlParts = [];

    for (let i = start; i < end; i++) {
      htmlParts.push(buildCardHtml(items[i], i, isSop));
    }
    tempWrap.innerHTML = htmlParts.join('');

    const newCards = Array.from(tempWrap.children);
    newCards.forEach((cardEl) => {
      bindSingleCardEvents(cardEl, items);
      fragment.appendChild(cardEl);
    });

    const sentinel = document.getElementById('galleryLoadMoreSentinel');
    if (sentinel && sentinel.parentNode === els.galleryGrid) {
      els.galleryGrid.insertBefore(fragment, sentinel);
    } else {
      els.galleryGrid.appendChild(fragment);
    }

    state.renderedCount = end;

    if (state.renderedCount >= items.length) {
      disconnectScrollObserver();
    } else {
      ensureLoadMoreSentinel();
    }
  }

  function ensureLoadMoreSentinel() {
    let sentinel = document.getElementById('galleryLoadMoreSentinel');
    if (!sentinel) {
      sentinel = document.createElement('div');
      sentinel.id = 'galleryLoadMoreSentinel';
      sentinel.className = 'gallery-load-sentinel';
      sentinel.innerHTML = '<span class="sentinel-pill">Memuat foto lainnya...</span>';
      els.galleryGrid.appendChild(sentinel);
    }

    if (!state.scrollObserver && typeof IntersectionObserver !== 'undefined') {
      state.scrollObserver = new IntersectionObserver(
        (entries) => {
          if (entries.some((e) => e.isIntersecting)) {
            appendNextGalleryBatch();
          }
        },
        { rootMargin: '420px 0px' }
      );
      state.scrollObserver.observe(sentinel);
    } else if (typeof IntersectionObserver === 'undefined') {
      appendNextGalleryBatch();
    }
  }

  function renderGallery() {
    disconnectScrollObserver();
    const items = getFilteredItems();
    const isSop = state.activeTab === 'katalog-sop';
    state.filteredItems = items;
    state.renderedCount = 0;

    if (items.length === 0) {
      if (isSop && state.katalogSop.length === 0) {
        els.galleryGrid.innerHTML = `
          <div class="empty-state">
            <div class="empty-state-icon">📋</div>
            <h3 class="empty-state-title">Katalog SOP Belum Tersedia</h3>
            <p class="empty-state-text">Klik tombol <strong>🔄 Sync</strong> di pojok kanan atas lalu unggah file <code>.zip</code> hasil download PNG dari Canva.</p>
            <button class="btn-retro" id="emptyOpenSyncBtn">🔄 Sync dari ZIP Canva</button>
          </div>
        `;
        const openBtn = document.getElementById('emptyOpenSyncBtn');
        if (openBtn) openBtn.addEventListener('click', openSyncModal);
        return;
      }

      els.galleryGrid.innerHTML = `
        <div class="empty-state">
          <div class="empty-state-icon">🔍</div>
          <h3 class="empty-state-title">${isSop ? 'Katalog SOP Tidak Ditemukan' : 'Psikolog Tidak Ditemukan'}</h3>
          <p class="empty-state-text">Tidak ada item yang cocok dengan filter atau pencarian saat ini.</p>
          <button class="btn-retro" id="resetSearchBtn">⟲ Reset Filter &amp; Pencarian</button>
        </div>
      `;
      const resetBtn = document.getElementById('resetSearchBtn');
      if (resetBtn) {
        resetBtn.addEventListener('click', () => {
          els.searchInput.value = '';
          state.searchQuery = '';
          state.selectedCategory = 'all';
          els.clearSearchBtn.style.display = 'none';
          renderCategoryFilterBar();
          renderGallery();
          els.searchInput.focus();
        });
      }
      return;
    }

    els.galleryGrid.innerHTML = '';
    appendNextGalleryBatch();
  }

  function bindSingleCardEvents(card, currentItems) {
    const index = parseInt(card.dataset.index, 10);
    const item = currentItems[index];
    if (!item) return;

    const wrap = card.querySelector('.card-image-wrap');
    const img = card.querySelector('.card-img');
    if (img && wrap) {
      const markLoaded = () => wrap.classList.remove('is-loading');
      if (img.complete && img.naturalWidth > 0) {
        markLoaded();
      } else {
        img.addEventListener('load', markLoaded, { once: true });
        img.addEventListener('error', markLoaded, { once: true });
      }
      wrap.addEventListener('click', () => {
        executeCopyImageToClipboard(item, card);
      });
    }

    const detailBtn = card.querySelector('.btn-detail-trigger');
    if (detailBtn) {
      detailBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        openZoomModal(item);
      });
    }

    const copyBtn = card.querySelector('.btn-copy-quick:not(.btn-download-png)');
    if (copyBtn) {
      copyBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        executeCopyImageToClipboard(item, card);
      });
    }

    const downloadBtn = card.querySelector('.btn-download-png');
    if (downloadBtn) {
      downloadBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        downloadImageAsPng(item, card);
      });
    }

    const captionBtn = card.querySelector('.btn-copy-caption');
    if (captionBtn) {
      captionBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (item.caption) copyTextToClipboard(item.caption);
      });
    }
  }

  async function copyTextToClipboard(text) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        showToast('Caption Berhasil Tersalin!');
        return;
      }
    } catch (_) {}

    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand('copy');
      showToast('Caption Berhasil Tersalin!');
    } catch (_) {
      showToast('Gagal menyalin caption.');
    }
    document.body.removeChild(ta);
  }

  async function executeCopyImageToClipboard(item, cardElement) {
    const pulseOverlay = cardElement ? cardElement.querySelector('.copied-overlay-pulse') : null;

    try {
      try { window.focus(); } catch (_) {}

      const blob = await getImagePngBlob(item, cardElement);
      let isCopied = false;

      if (navigator.clipboard && typeof window.ClipboardItem !== 'undefined') {
        try {
          const clipboardItem = new ClipboardItem({ 'image/png': blob });
          await navigator.clipboard.write([clipboardItem]);
          isCopied = true;
        } catch (_) {
          try {
            const clipboardItem = new ClipboardItem({ 'image/png': Promise.resolve(blob) });
            await navigator.clipboard.write([clipboardItem]);
            isCopied = true;
          } catch (_) {}
        }
      }

      if (isCopied) {
        if (pulseOverlay) {
          pulseOverlay.classList.add('active');
          setTimeout(() => pulseOverlay.classList.remove('active'), 850);
        }

        if (cardElement) {
          cardElement.classList.add('just-copied');
          setTimeout(() => cardElement.classList.remove('just-copied'), 850);
        }

        showToast('Foto Berhasil Tersalin!');
      } else {
        handleDownloadFallback(item);
      }
    } catch (_) {
      handleDownloadFallback(item);
    }
  }

  async function downloadImageAsPng(item, cardElement) {
    const safeName = String(item.name || item.id || 'katalog-sop')
      .replace(/[<>:"/\\|?*]+/g, '')
      .trim() || 'katalog-sop';
    const pngFilename = `${safeName}.png`;

    try {
      const blob = await getImagePngBlob(item, cardElement);
      const blobUrl = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = blobUrl;
      link.download = pngFilename;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);
      showToast('Foto PNG Berhasil Diunduh!');
    } catch (_) {
      handleDownloadFallback(item);
    }
  }

  function handleDownloadFallback(item) {
    const link = document.createElement('a');
    link.href = item.dataUri || item.image;
    link.download = item.filename || `${item.name}.webp`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);

    showToast('Foto Berhasil Diunduh!');
  }

  /* ===== Zoom Modal ===== */
  function openZoomModal(item) {
    state.currentZoomItem = item;
    const isSop = state.activeTab === 'katalog-sop';
    els.zoomLabelText.textContent = isSop
      ? `KATALOG SOP • ${(item.categoryName || 'LAINNYA').toUpperCase()}`
      : 'DETAIL PSIKOLOG:';
    els.zoomImageName.textContent = item.name;
    els.zoomImage.src = item.dataUri || item.image;

    if (item.caption) {
      els.zoomCaptionText.textContent = item.caption;
      els.zoomCaptionBar.style.display = 'flex';
    } else {
      els.zoomCaptionText.textContent = '';
      els.zoomCaptionBar.style.display = 'none';
    }

    resetZoomState();
    els.zoomModal.classList.add('open');
    document.body.style.overflow = 'hidden';
  }

  function closeZoomModal() {
    state.currentZoomItem = null;
    els.zoomModal.classList.remove('open');
    document.body.style.overflow = '';
  }

  function resetZoomState() {
    state.zoom.scale = 1;
    state.zoom.x = 0;
    state.zoom.y = 0;
    updateZoomTransform();
  }

  function setZoom(newScale) {
    const clamped = Math.max(state.zoom.minScale, Math.min(state.zoom.maxScale, newScale));
    state.zoom.scale = Math.round(clamped * 100) / 100;
    if (state.zoom.scale <= 1) {
      state.zoom.x = 0;
      state.zoom.y = 0;
    }
    updateZoomTransform();
  }

  function updateZoomTransform() {
    const pct = Math.round(state.zoom.scale * 100);
    els.zoomLevelText.textContent = `${pct}%`;
    els.zoomStage.style.transform = `translate(${state.zoom.x}px, ${state.zoom.y}px) scale(${state.zoom.scale})`;
    els.zoomStage.style.cursor = state.zoom.scale > 1 ? (state.zoom.isDragging ? 'grabbing' : 'grab') : 'default';
  }

  function bindZoomModalEvents() {
    els.btnZoomIn.addEventListener('click', (e) => {
      e.stopPropagation();
      setZoom(state.zoom.scale + state.zoom.step);
    });

    els.btnZoomOut.addEventListener('click', (e) => {
      e.stopPropagation();
      setZoom(state.zoom.scale - state.zoom.step);
    });

    els.btnZoomReset.addEventListener('click', (e) => {
      e.stopPropagation();
      resetZoomState();
    });

    els.btnZoomCopyPhoto.addEventListener('click', (e) => {
      e.stopPropagation();
      if (state.currentZoomItem) {
        executeCopyImageToClipboard(state.currentZoomItem, null);
      }
    });

    els.btnZoomCopyCaption.addEventListener('click', (e) => {
      e.stopPropagation();
      if (state.currentZoomItem && state.currentZoomItem.caption) {
        copyTextToClipboard(state.currentZoomItem.caption);
      }
    });

    els.btnZoomClose.addEventListener('click', closeZoomModal);
    els.zoomModal.addEventListener('click', (e) => {
      if (e.target === els.zoomModal || e.target === els.zoomViewport) {
        closeZoomModal();
      }
    });

    els.zoomViewport.addEventListener('wheel', (e) => {
      e.preventDefault();
      const delta = e.deltaY < 0 ? state.zoom.step : -state.zoom.step;
      setZoom(state.zoom.scale + delta);
    }, { passive: false });

    els.zoomViewport.addEventListener('mousedown', (e) => {
      if (e.button !== 0 || state.zoom.scale <= 1) return;
      state.zoom.isDragging = true;
      state.zoom.startX = e.clientX - state.zoom.x;
      state.zoom.startY = e.clientY - state.zoom.y;
      els.zoomStage.classList.add('is-panning');
    });

    window.addEventListener('mousemove', (e) => {
      if (!state.zoom.isDragging) return;
      state.zoom.x = e.clientX - state.zoom.startX;
      state.zoom.y = e.clientY - state.zoom.startY;
      updateZoomTransform();
    });

    window.addEventListener('mouseup', () => {
      if (state.zoom.isDragging) {
        state.zoom.isDragging = false;
        els.zoomStage.classList.remove('is-panning');
        updateZoomTransform();
      }
    });

    els.zoomStage.addEventListener('dblclick', (e) => {
      e.preventDefault();
      if (state.zoom.scale === 1) setZoom(1.75);
      else resetZoomState();
    });

    let initialPinchDistance = null;
    let initialPinchScale = 1;

    els.zoomViewport.addEventListener('touchstart', (e) => {
      if (e.touches.length === 1 && state.zoom.scale > 1) {
        state.zoom.isDragging = true;
        state.zoom.startX = e.touches[0].clientX - state.zoom.x;
        state.zoom.startY = e.touches[0].clientY - state.zoom.y;
      } else if (e.touches.length === 2) {
        state.zoom.isDragging = false;
        initialPinchDistance = Math.hypot(
          e.touches[0].clientX - e.touches[1].clientX,
          e.touches[0].clientY - e.touches[1].clientY
        );
        initialPinchScale = state.zoom.scale;
      }
    }, { passive: true });

    els.zoomViewport.addEventListener('touchmove', (e) => {
      if (e.touches.length === 1 && state.zoom.isDragging) {
        state.zoom.x = e.touches[0].clientX - state.zoom.startX;
        state.zoom.y = e.touches[0].clientY - state.zoom.startY;
        updateZoomTransform();
      } else if (e.touches.length === 2 && initialPinchDistance) {
        const dist = Math.hypot(
          e.touches[0].clientX - e.touches[1].clientX,
          e.touches[0].clientY - e.touches[1].clientY
        );
        const factor = dist / initialPinchDistance;
        setZoom(initialPinchScale * factor);
      }
    }, { passive: true });

    els.zoomViewport.addEventListener('touchend', () => {
      state.zoom.isDragging = false;
      initialPinchDistance = null;
    });

    document.addEventListener('keydown', (e) => {
      if (!state.currentZoomItem) return;
      if (e.key === '+' || e.key === '=') {
        setZoom(state.zoom.scale + state.zoom.step);
      } else if (e.key === '-' || e.key === '_') {
        setZoom(state.zoom.scale - state.zoom.step);
      } else if (e.key === '0') {
        resetZoomState();
      }
    });
  }

  /* ===== Sync ZIP Modal (GitHub Git Tree Atomic Commit) ===== */
  async function ghRequest(path, options = {}) {
    const token = state.sync.token;
    const res = await fetch(`https://api.github.com${path}`, {
      ...options,
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${token}`,
        'X-GitHub-Api-Version': '2022-11-28',
        ...(options.headers || {})
      }
    });

    if (res.status === 204) return null;
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.message || `GitHub API Error (${res.status})`);
    }
    return data;
  }

  function getCooldownKey(target) {
    return `gallery_last_sync_ts_${target}`;
  }

  function getCooldownRemainingMs(target) {
    const raw = localStorage.getItem(getCooldownKey(target));
    if (!raw) return 0;
    const elapsed = Date.now() - parseInt(raw, 10);
    return Math.max(0, SYNC_COOLDOWN_MS - elapsed);
  }

  function recordTargetSyncTimestamp(target) {
    localStorage.setItem(getCooldownKey(target), String(Date.now()));
  }

  function updateSyncCooldownUI() {
    if (state.sync.cooldownTimer) {
      clearInterval(state.sync.cooldownTimer);
      state.sync.cooldownTimer = null;
    }

    const tick = () => {
      if (state.sync.isRunning) return;
      const remMs = getCooldownRemainingMs(state.sync.target);
      if (remMs > 0) {
        const secs = Math.ceil(remMs / 1000);
        const mins = Math.floor(secs / 60);
        const remSecs = secs % 60;
        const label = mins > 0 ? `${mins}m ${remSecs}d` : `${remSecs}d`;
        els.btnStartZipSync.disabled = true;
        els.btnStartZipSync.textContent = `⏳ Tunggu ${label} untuk sync lagi`;
      } else {
        els.btnStartZipSync.textContent = '🔄 Sync & Update Sekarang';
        els.btnStartZipSync.disabled = state.sync.parsedEntries.length === 0;
        if (state.sync.cooldownTimer) {
          clearInterval(state.sync.cooldownTimer);
          state.sync.cooldownTimer = null;
        }
      }
    };

    tick();
    if (getCooldownRemainingMs(state.sync.target) > 0) {
      state.sync.cooldownTimer = setInterval(tick, 1000);
    }
  }

  function openSyncModal() {
    state.sync.isOpen = true;
    els.syncModal.classList.add('open');
    document.body.style.overflow = 'hidden';

    // Bersihkan token lama dari localStorage demi keamanan (kini pakai sessionStorage)
    try { localStorage.removeItem(GITHUB_CFG.tokenStorageKey); } catch (_) {}

    setSyncTarget(state.activeTab === 'psikolog' ? 'psikolog' : 'katalog-sop');
    resetZipSelection();
    els.syncStatusBox.style.display = 'none';
    els.syncProgressWrap.style.display = 'none';

    const savedToken = sessionStorage.getItem(GITHUB_CFG.tokenStorageKey) || '';
    if (savedToken) {
      state.sync.token = savedToken;
      verifyTokenAndShowUpload();
    } else {
      showSyncLogin();
    }
  }

  function closeSyncModal() {
    if (state.sync.isRunning) return;
    state.sync.isOpen = false;
    els.syncModal.classList.remove('open');
    document.body.style.overflow = '';
    if (state.sync.cooldownTimer) {
      clearInterval(state.sync.cooldownTimer);
      state.sync.cooldownTimer = null;
    }
  }

  function showSyncLogin(errorMsg = '') {
    els.syncLoginView.style.display = 'block';
    els.syncUploadView.style.display = 'none';
    if (errorMsg) {
      els.syncLoginError.textContent = errorMsg;
      els.syncLoginError.style.display = 'block';
    } else {
      els.syncLoginError.style.display = 'none';
    }
  }

  async function verifyTokenAndShowUpload() {
    try {
      await ghRequest(`/repos/${GITHUB_CFG.owner}/${GITHUB_CFG.repo}`);
      els.syncLoginView.style.display = 'none';
      els.syncUploadView.style.display = 'block';
      updateTabCounts();
      updateSyncCooldownUI();
    } catch (err) {
      sessionStorage.removeItem(GITHUB_CFG.tokenStorageKey);
      state.sync.token = '';
      showSyncLogin(`Token GitHub tidak valid: ${err.message}`);
    }
  }

  function setSyncTarget(target) {
    state.sync.target = target;
    const isSop = target === 'katalog-sop';
    els.targetBtnSop.classList.toggle('active', isSop);
    els.targetBtnPsikolog.classList.toggle('active', !isSop);

    els.syncTargetHint.innerHTML = isSop
      ? '<strong>Kata pertama</strong> nama file otomatis dikelompokkan ke kategori <strong>Asesmen</strong>, <strong>Terapi</strong>, <strong>Konseling</strong>, <strong>Psikolog</strong>, atau selain itu masuk ke <strong>Lainnya</strong>.'
      : 'Nama file di dalam <code>.zip</code> langsung dipakai sebagai <strong>Nama Psikolog</strong> (mendukung urutan slide <code>(2)</code>). Seluruh foto lama akan diperbarui sesuai isi ZIP.';

    if (state.sync.parsedEntries.length > 0) {
      renderZipPreview();
    }
    updateSyncCooldownUI();
  }

  function resetZipSelection() {
    state.sync.parsedEntries = [];
    state.sync.parsedCategories = [];
    els.zipFileInput.value = '';
    els.zipDropTitle.innerHTML = 'Klik atau Seret File <code>.zip</code> Hasil Download Canva';
    els.zipDropSub.textContent = 'Maks. 120 gambar & ukuran ZIP ≤ 35 MB • Otomatis konversi ke WebP';
    els.zipPreviewBox.style.display = 'none';
    updateSyncCooldownUI();
  }

  async function handleZipFileSelected(file) {
    if (!file) return;
    if (typeof JSZip === 'undefined') {
      showSyncStatus('Library JSZip gagal dimuat. Periksa koneksi internet lalu refresh halaman.', 'error');
      return;
    }

    if (file.size > MAX_ZIP_BYTES) {
      const sizeMb = (file.size / (1024 * 1024)).toFixed(1);
      resetZipSelection();
      showSyncStatus(
        `Ukuran file ZIP (${sizeMb} MB) melebihi batas aman <strong>35 MB</strong>. Kompres atau kurangi jumlah gambar di ZIP terlebih dahulu.`,
        'error'
      );
      return;
    }

    els.syncStatusBox.style.display = 'none';
    els.zipDropTitle.textContent = `Membaca ${file.name}...`;
    els.btnStartZipSync.disabled = true;

    try {
      const zip = await JSZip.loadAsync(file);
      const entries = [];

      zip.forEach((relativePath, zipEntry) => {
        if (zipEntry.dir) return;
        const base = relativePath.split('/').pop();
        if (!base || base.startsWith('.') || relativePath.includes('__MACOSX/')) return;
        if (!IMAGE_EXT_RE.test(base)) return;

        entries.push({
          rawFilename: base,
          baseName: parseNameFromFilename(base),
          zipEntry
        });
      });

      if (entries.length === 0) {
        resetZipSelection();
        showSyncStatus('Tidak ditemukan file gambar (.png/.jpg/.webp) di dalam file ZIP tersebut.', 'error');
        return;
      }

      if (entries.length > MAX_ZIP_IMAGES) {
        resetZipSelection();
        showSyncStatus(
          `Jumlah gambar di ZIP (${entries.length} foto) melebihi batas aman maksimal <strong>${MAX_ZIP_IMAGES} gambar</strong> per sync.`,
          'error'
        );
        return;
      }

      entries.sort((a, b) => a.baseName.localeCompare(b.baseName, 'id', { numeric: true, sensitivity: 'base' }));

      state.sync.parsedEntries = entries;
      els.zipDropTitle.textContent = `📦 ${file.name}`;
      els.zipDropSub.textContent = `${entries.length} gambar siap di-sync • Klik di sini jika ingin ganti file ZIP`;
      renderZipPreview();
      updateSyncCooldownUI();
    } catch (err) {
      resetZipSelection();
      showSyncStatus(`Gagal membaca file ZIP: ${err.message}`, 'error');
    }
  }

  function renderZipPreview() {
    const entries = state.sync.parsedEntries;
    if (entries.length === 0) {
      els.zipPreviewBox.style.display = 'none';
      return;
    }

    const isSop = state.sync.target === 'katalog-sop';
    if (isSop) {
      const catCounts = new Map();
      const parsed = entries.map((e) => {
        const info = parseSopTitle(e.baseName);
        if (!catCounts.has(info.categoryId)) {
          catCounts.set(info.categoryId, { id: info.categoryId, name: info.categoryName, count: 0 });
        }
        catCounts.get(info.categoryId).count += 1;
        return info;
      });
      state.sync.parsedCategories = sortSopCategories(Array.from(catCounts.values()));

      const chipsHtml = state.sync.parsedCategories
        .map((c) => `<span class="zip-preview-chip">${escapeHtml(c.name)} (${c.count})</span>`)
        .join('');

      const samplesHtml = parsed
        .slice(0, 6)
        .map((p) => `<li>• <strong>[${escapeHtml(p.categoryName)}]</strong> ${escapeHtml(p.name)}</li>`)
        .join('');
      const moreNote = parsed.length > 6 ? `<li>… dan ${parsed.length - 6} item lainnya</li>` : '';

      els.zipPreviewBox.innerHTML = `
        <div class="zip-preview-summary">${entries.length} Katalog SOP • ${state.sync.parsedCategories.length} Kategori Terdeteksi:</div>
        <div class="zip-preview-chips">${chipsHtml}</div>
        <ul class="zip-preview-samples">${samplesHtml}${moreNote}</ul>
      `;
    } else {
      const samplesHtml = entries
        .slice(0, 6)
        .map((e) => `<li>• ${escapeHtml(e.baseName)}</li>`)
        .join('');
      const moreNote = entries.length > 6 ? `<li>… dan ${entries.length - 6} foto lainnya</li>` : '';

      els.zipPreviewBox.innerHTML = `
        <div class="zip-preview-summary">${entries.length} Foto Psikolog Terdeteksi:</div>
        <ul class="zip-preview-samples">${samplesHtml}${moreNote}</ul>
      `;
    }

    els.zipPreviewBox.style.display = 'block';
  }

  function setSyncProgress(pct, label) {
    els.syncProgressWrap.style.display = 'block';
    els.syncProgressFill.style.width = `${Math.max(0, Math.min(100, pct))}%`;
    els.syncProgressLabel.textContent = label;
  }

  function showSyncStatus(html, variant) {
    els.syncStatusBox.innerHTML = html;
    els.syncStatusBox.className = `sync-status-box ${variant || ''}`.trim();
    els.syncStatusBox.style.display = 'block';
  }

  async function runPool(items, concurrency, worker) {
    const results = new Array(items.length);
    let nextIdx = 0;

    async function runner() {
      while (nextIdx < items.length) {
        const idx = nextIdx++;
        results[idx] = await worker(items[idx], idx);
      }
    }

    const workers = Array.from({ length: Math.min(concurrency, items.length) }, () => runner());
    await Promise.all(workers);
    return results;
  }

  async function executeZipSyncToGitHub() {
    const entries = state.sync.parsedEntries;
    if (entries.length === 0 || state.sync.isRunning) return;
    if (getCooldownRemainingMs(state.sync.target) > 0) {
      updateSyncCooldownUI();
      return;
    }

    state.sync.isRunning = true;
    els.btnStartZipSync.disabled = true;
    els.btnSyncClose.disabled = true;
    els.syncStatusBox.style.display = 'none';

    const isSop = state.sync.target === 'katalog-sop';
    const targetPrefix = isSop ? 'assets/katalog-sop/' : 'assets/daftar-psikolog/';
    const repoBase = `/repos/${GITHUB_CFG.owner}/${GITHUB_CFG.repo}`;

    try {
      // 1. Konversi semua gambar di ZIP ke .webp
      setSyncProgress(5, `Mengonversi gambar ke WebP (0/${entries.length})...`);
      const usedFilenames = new Set();
      const preparedItems = [];

      for (let i = 0; i < entries.length; i++) {
        const entry = entries[i];
        const rawBlob = await entry.zipEntry.async('blob');
        const converted = await convertImageBlobToWebpBase64(rawBlob);

        let filename;
        let manifestItem;

        if (isSop) {
          const parsed = parseSopTitle(entry.baseName);
          let baseSlug = slugify(`${parsed.categoryId}-${parsed.name}`);
          let candidate = `${baseSlug}.${converted.ext}`;
          let dup = 2;
          while (usedFilenames.has(candidate)) {
            candidate = `${baseSlug}-${dup++}.${converted.ext}`;
          }
          usedFilenames.add(candidate);
          filename = candidate;

          manifestItem = {
            id: `sop-${i + 1}-${baseSlug}`,
            categoryId: parsed.categoryId,
            categoryName: parsed.categoryName,
            filename,
            name: parsed.name,
            caption: '',
            image: `${targetPrefix}${filename}`
          };
        } else {
          const safeDisplay = entry.baseName.replace(/[<>:"/\\|?*]+/g, '').trim() || `psikolog-${i + 1}`;
          let candidate = `${safeDisplay}.${converted.ext}`;
          let dup = 2;
          while (usedFilenames.has(candidate.toLowerCase())) {
            candidate = `${safeDisplay} (${dup++}).${converted.ext}`;
          }
          usedFilenames.add(candidate.toLowerCase());
          filename = candidate;

          manifestItem = {
            id: `psikolog-${i + 1}`,
            filename,
            name: safeDisplay,
            image: `${targetPrefix}${filename}`
          };
        }

        preparedItems.push({
          repoPath: `${targetPrefix}${filename}`,
          base64: converted.base64,
          manifestItem
        });

        const pct = 5 + Math.round(((i + 1) / entries.length) * 35);
        setSyncProgress(pct, `Mengonversi gambar ke WebP (${i + 1}/${entries.length})...`);
      }

      // 2. Ambil HEAD commit & tree saat ini dari GitHub
      setSyncProgress(42, 'Membaca struktur repository GitHub...');
      const refData = await ghRequest(`${repoBase}/git/ref/heads/${GITHUB_CFG.branch}`);
      const latestCommitSha = refData.object.sha;
      const commitData = await ghRequest(`${repoBase}/git/commits/${latestCommitSha}`);
      const baseTreeSha = commitData.tree.sha;
      const currentTree = await ghRequest(`${repoBase}/git/trees/${baseTreeSha}?recursive=1`);

      const existingTargetPaths = (currentTree.tree || [])
        .filter((node) => node.type === 'blob' && node.path.startsWith(targetPrefix))
        .map((node) => node.path);

      // 3. Upload semua blob gambar secara paralel (batch 4)
      let uploadedCount = 0;
      const newBlobEntries = await runPool(preparedItems, 4, async (item) => {
        const blobRes = await ghRequest(`${repoBase}/git/blobs`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            content: item.base64,
            encoding: 'base64'
          })
        });
        uploadedCount++;
        const pct = 45 + Math.round((uploadedCount / preparedItems.length) * 43);
        setSyncProgress(pct, `Mengunggah ke GitHub (${uploadedCount}/${preparedItems.length})...`);
        return {
          path: item.repoPath,
          mode: '100644',
          type: 'blob',
          sha: blobRes.sha
        };
      });

      // 4. Susun data/manifest.json baru (pertahankan galeri satunya!)
      setSyncProgress(90, 'Memperbarui data/manifest.json...');
      const newPsychologists = isSop
        ? state.psychologists.map(({ id, filename, name, image }) => ({ id, filename, name, image }))
        : smartSortImages(preparedItems.map((p) => p.manifestItem));

      const newKatalogSop = isSop
        ? preparedItems.map((p) => p.manifestItem)
        : state.katalogSop.map(({ id, categoryId, categoryName, filename, name, caption, image }) => ({
            id,
            categoryId,
            categoryName,
            filename,
            name,
            caption: caption || '',
            image
          }));

      const newCategories = isSop
        ? sortSopCategories(
            Array.from(
              new Map(
                newKatalogSop.map((i) => [i.categoryId, { id: i.categoryId, name: i.categoryName }])
              ).values()
            )
          )
        : state.categories;

      const manifestObj = {
        version: 2,
        lastSyncedAt: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
        categories: newCategories,
        psychologists: newPsychologists,
        katalogSop: newKatalogSop
      };

      const manifestBlob = await ghRequest(`${repoBase}/git/blobs`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          content: JSON.stringify(manifestObj, null, 2) + '\n',
          encoding: 'utf-8'
        })
      });

      // 5. Hapus file lama di folder target yang sudah tidak ada di ZIP baru
      const newPathSet = new Set(newBlobEntries.map((b) => b.path));
      const deleteEntries = existingTargetPaths
        .filter((oldPath) => !newPathSet.has(oldPath))
        .map((oldPath) => ({
          path: oldPath,
          mode: '100644',
          type: 'blob',
          sha: null
        }));

      const treeEntries = [
        ...newBlobEntries,
        ...deleteEntries,
        {
          path: 'data/manifest.json',
          mode: '100644',
          type: 'blob',
          sha: manifestBlob.sha
        }
      ];

      // 6. Buat Tree, Commit, dan update ref branch main (1 atomic commit!)
      setSyncProgress(95, 'Menyimpan commit ke GitHub...');
      const newTree = await ghRequest(`${repoBase}/git/trees`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          base_tree: baseTreeSha,
          tree: treeEntries
        })
      });

      const commitMsg = isSop
        ? `chore(sync): update ${newKatalogSop.length} Katalog SOP dari ZIP Canva`
        : `chore(sync): update ${newPsychologists.length} Galeri Psikolog dari ZIP`;

      const newCommit = await ghRequest(`${repoBase}/git/commits`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: commitMsg,
          tree: newTree.sha,
          parents: [latestCommitSha]
        })
      });

      await ghRequest(`${repoBase}/git/refs/heads/${GITHUB_CFG.branch}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sha: newCommit.sha })
      });

      recordTargetSyncTimestamp(state.sync.target);
      setSyncProgress(100, 'Selesai!');
      showSyncStatus(
        `✅ <strong>Berhasil!</strong> ${preparedItems.length} foto (${isSop ? 'Katalog SOP' : 'Galeri Psikolog'}) tersimpan ke GitHub. Render.com otomatis deploy dalam ~30–60 detik — silakan refresh halaman setelah itu.`,
        'success'
      );
      showToast('Sync ZIP ke GitHub Berhasil!');
      resetZipSelection();
    } catch (err) {
      showSyncStatus(`❌ Gagal sync ke GitHub: ${escapeHtml(err.message)}`, 'error');
    } finally {
      state.sync.isRunning = false;
      els.btnSyncClose.disabled = false;
      updateSyncCooldownUI();
    }
  }

  function bindSyncEvents() {
    els.btnOpenSync.addEventListener('click', openSyncModal);
    els.btnSyncClose.addEventListener('click', closeSyncModal);
    els.syncModal.addEventListener('click', (e) => {
      if (e.target === els.syncModal) closeSyncModal();
    });

    els.btnSyncLogin.addEventListener('click', async () => {
      const token = els.syncTokenInput.value.trim();
      if (!token) {
        showSyncLogin('Masukkan GitHub Token Tim terlebih dahulu.');
        return;
      }
      els.btnSyncLogin.disabled = true;
      els.btnSyncLogin.textContent = 'Memeriksa token...';
      state.sync.token = token;
      sessionStorage.setItem(GITHUB_CFG.tokenStorageKey, token);
      await verifyTokenAndShowUpload();
      els.btnSyncLogin.disabled = false;
      els.btnSyncLogin.textContent = '🔓 Lanjutkan';
    });

    els.syncTokenInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') els.btnSyncLogin.click();
    });

    els.btnSyncLogout.addEventListener('click', () => {
      if (state.sync.isRunning) return;
      sessionStorage.removeItem(GITHUB_CFG.tokenStorageKey);
      localStorage.removeItem(GITHUB_CFG.tokenStorageKey);
      state.sync.token = '';
      els.syncTokenInput.value = '';
      resetZipSelection();
      showSyncLogin();
      showToast('Token berhasil dihapus dari browser');
    });

    els.targetBtnSop.addEventListener('click', () => setSyncTarget('katalog-sop'));
    els.targetBtnPsikolog.addEventListener('click', () => setSyncTarget('psikolog'));

    els.zipDropZone.addEventListener('click', () => {
      if (!state.sync.isRunning) els.zipFileInput.click();
    });

    els.zipDropZone.addEventListener('keydown', (e) => {
      if ((e.key === 'Enter' || e.key === ' ') && !state.sync.isRunning) {
        e.preventDefault();
        els.zipFileInput.click();
      }
    });

    els.zipFileInput.addEventListener('change', (e) => {
      const file = e.target.files && e.target.files[0];
      if (file) handleZipFileSelected(file);
    });

    els.zipDropZone.addEventListener('dragover', (e) => {
      e.preventDefault();
      if (!state.sync.isRunning) els.zipDropZone.classList.add('dragover');
    });

    els.zipDropZone.addEventListener('dragleave', () => {
      els.zipDropZone.classList.remove('dragover');
    });

    els.zipDropZone.addEventListener('drop', (e) => {
      e.preventDefault();
      els.zipDropZone.classList.remove('dragover');
      if (state.sync.isRunning) return;
      const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (file) handleZipFileSelected(file);
    });

    els.btnStartZipSync.addEventListener('click', executeZipSyncToGitHub);
  }

  function bindGlobalEvents() {
    els.tabPsikolog.addEventListener('click', () => switchTab('psikolog'));
    els.tabKatalogSop.addEventListener('click', () => switchTab('katalog-sop'));

    els.searchInput.addEventListener('input', (e) => {
      state.searchQuery = e.target.value.trim().toLowerCase();
      els.clearSearchBtn.style.display = state.searchQuery ? 'block' : 'none';
      renderGallery();
    });

    els.clearSearchBtn.addEventListener('click', () => {
      els.searchInput.value = '';
      state.searchQuery = '';
      els.clearSearchBtn.style.display = 'none';
      els.searchInput.focus();
      renderGallery();
    });

    document.addEventListener('keydown', (e) => {
      const isTyping = ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName);
      if (e.key === '/' && !isTyping && !state.currentZoomItem && !state.sync.isOpen) {
        e.preventDefault();
        els.searchInput.focus();
      } else if (e.key === 'Escape') {
        if (state.currentZoomItem) {
          closeZoomModal();
        } else if (state.sync.isOpen) {
          closeSyncModal();
        } else if (state.searchQuery) {
          els.clearSearchBtn.click();
        }
      }
    });

    window.addEventListener('scroll', () => {
      const scrollY = window.scrollY;
      els.siteHeader.classList.toggle('scrolled', scrollY > 50);
      els.backToTopBtn.classList.toggle('visible', scrollY > 350);
    }, { passive: true });

    els.backToTopBtn.addEventListener('click', () => {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  }

  function showToast(message) {
    const toast = document.createElement('div');
    toast.className = 'retro-toast';

    toast.innerHTML = `
      <div class="toast-icon">✓</div>
      <div class="toast-content">${escapeHtml(message)}</div>
      <button class="toast-close-btn" title="Tutup">✕</button>
    `;

    toast.querySelector('.toast-close-btn').addEventListener('click', () => {
      removeToast(toast);
    });

    els.toastContainer.appendChild(toast);

    setTimeout(() => {
      removeToast(toast);
    }, 3400);
  }

  function removeToast(toast) {
    if (!toast || toast.classList.contains('toast-hiding')) return;
    toast.classList.add('toast-hiding');
    setTimeout(() => {
      if (toast.parentNode) {
        toast.parentNode.removeChild(toast);
      }
    }, 250);
  }

  function escapeHtml(str) {
    if (!str) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  async function init() {
    bindGlobalEvents();
    bindZoomModalEvents();
    bindSyncEvents();

    const hash = window.location.hash.replace('#', '');
    if (hash === 'katalog-sop') {
      state.activeTab = 'katalog-sop';
      els.tabPsikolog.classList.remove('active');
      els.tabKatalogSop.classList.add('active');
      els.searchInput.placeholder = 'Cari Katalog SOP atau kategori...';
    }

    await loadGalleryData();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
