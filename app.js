(function () {
  'use strict';

  const GITHUB_CFG = {
    owner: 'dmstask-work',
    repo: 'gallery-psikolog',
    branch: 'main',
    workflowFile: 'sync-canva.yml',
    configPath: 'data/catalog-config.json',
    tokenStorageKey: 'gallery_psikolog_gh_pat'
  };

  const state = {
    activeTab: 'psikolog',
    selectedCategory: 'all',
    searchQuery: '',
    lastSyncedAt: null,
    categories: [],
    psychologists: [],
    katalogSop: [],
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
    admin: {
      isOpen: false,
      token: '',
      config: null,
      configSha: '',
      dirty: false,
      pollTimer: null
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

    btnOpenAdmin: document.getElementById('btnOpenAdmin'),
    adminModal: document.getElementById('adminModal'),
    btnAdminClose: document.getElementById('btnAdminClose'),
    adminLoginView: document.getElementById('adminLoginView'),
    adminDashboardView: document.getElementById('adminDashboardView'),
    adminTokenInput: document.getElementById('adminTokenInput'),
    btnAdminLogin: document.getElementById('btnAdminLogin'),
    adminLoginError: document.getElementById('adminLoginError'),
    btnAdminLogout: document.getElementById('btnAdminLogout'),

    adminLastSynced: document.getElementById('adminLastSynced'),
    adminCountPsikolog: document.getElementById('adminCountPsikolog'),
    adminCountSop: document.getElementById('adminCountSop'),
    btnTriggerSync: document.getElementById('btnTriggerSync'),
    btnTriggerManifestOnly: document.getElementById('btnTriggerManifestOnly'),
    syncStatusBox: document.getElementById('syncStatusBox'),

    adminCategoriesList: document.getElementById('adminCategoriesList'),
    newCategoryName: document.getElementById('newCategoryName'),
    btnAddCategory: document.getElementById('btnAddCategory'),

    adminSourcesList: document.getElementById('adminSourcesList'),
    newSourceLabel: document.getElementById('newSourceLabel'),
    newSourceCategory: document.getElementById('newSourceCategory'),
    newSourceUrl: document.getElementById('newSourceUrl'),
    newSourceGallery: document.getElementById('newSourceGallery'),
    btnAddSource: document.getElementById('btnAddSource'),
    btnSaveConfig: document.getElementById('btnSaveConfig'),
    adminConfigDirtyHint: document.getElementById('adminConfigDirtyHint'),

    adminCaptionsList: document.getElementById('adminCaptionsList'),
    btnSaveCaptions: document.getElementById('btnSaveCaptions')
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

  function smartSortImages(items) {
    return items.sort((a, b) => {
      const nameA = (a.name || '').toLowerCase();
      const nameB = (b.name || '').toLowerCase();
      const baseA = nameA.replace(/\s*\(\d+\)$/, '');
      const baseB = nameB.replace(/\s*\(\d+\)$/, '');

      if (baseA !== baseB) {
        return baseA.localeCompare(baseB);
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

  function encodeBase64Utf8(str) {
    const bytes = new TextEncoder().encode(str);
    let binary = '';
    bytes.forEach((b) => { binary += String.fromCharCode(b); });
    return btoa(binary);
  }

  function decodeBase64Utf8(b64) {
    const binary = atob(b64.replace(/\s/g, ''));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new TextDecoder().decode(bytes);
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

  async function loadGalleryData() {
    try {
      const res = await fetch(`data/manifest.json?t=${Date.now()}`, { cache: 'no-store' });
      if (res.ok) {
        const manifest = await res.json();
        state.lastSyncedAt = manifest.lastSyncedAt || null;
        state.categories = Array.isArray(manifest.categories) ? manifest.categories : [];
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
          sourceId: item.sourceId || '',
          pageNumber: item.pageNumber || idx + 1,
          categoryId: item.categoryId || '',
          categoryName: item.categoryName || 'Umum',
          filename: item.filename || item.image || '',
          name: item.name || parseNameFromFilename(item.filename || item.image),
          caption: (item.caption || '').trim(),
          image: item.image || ''
        }));
        updateTabCounts();
        renderCategoryFilterBar();
        renderGallery();
        return;
      }
    } catch (_) {}

    // Fallback ke /api/images untuk kompatibilitas server lokal lama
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
              image: item.image || `image-stok/${item.filename}`,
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
    if (els.adminLastSynced) {
      els.adminLastSynced.textContent = formatDateTimeId(state.lastSyncedAt);
      els.adminCountPsikolog.textContent = String(state.psychologists.length);
      els.adminCountSop.textContent = String(state.katalogSop.length);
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
      : 'Cari Katalog SOP, kategori, atau caption...';

    try {
      window.history.replaceState(null, '', `#${tabName}`);
    } catch (_) {}

    renderGallery();
  }

  function renderCategoryFilterBar() {
    if (!els.categoryFilterBar) return;
    els.categoryFilterBar.style.display = 'none';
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

  function renderGallery() {
    const items = getFilteredItems();
    const isSop = state.activeTab === 'katalog-sop';

    if (items.length === 0) {
      if (isSop && state.katalogSop.length === 0) {
        els.galleryGrid.innerHTML = `
          <div class="empty-state">
            <div class="empty-state-icon">📋</div>
            <h3 class="empty-state-title">Katalog SOP Belum Di-sync dari Canva</h3>
            <p class="empty-state-text">Buka menu <strong>⚙️ Kelola</strong> di pojok kanan atas lalu klik <strong>🔄 Refresh / Sync dari Canva</strong> untuk menarik desain katalog Anda.</p>
            <button class="btn-retro" id="emptyOpenAdminBtn">⚙️ Buka Menu Kelola</button>
          </div>
        `;
        const openBtn = document.getElementById('emptyOpenAdminBtn');
        if (openBtn) openBtn.addEventListener('click', openAdminModal);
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

    els.galleryGrid.innerHTML = items
      .map((item, index) => {
        const imageSrc = item.dataUri || item.image;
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
            <div class="card-image-wrap" title="Klik foto untuk salin ke clipboard">
              <img src="${imageSrc}" alt="${escapeHtml(item.name)}" class="card-img" loading="lazy" decoding="async">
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
      })
      .join('');

    attachCardEvents(items);
  }

  function attachCardEvents(currentItems) {
    document.querySelectorAll('.card-image-wrap').forEach((wrap) => {
      wrap.addEventListener('click', () => {
        const card = wrap.closest('.psychologist-card');
        const index = parseInt(card.dataset.index, 10);
        const item = currentItems[index];
        if (item) executeCopyImageToClipboard(item, card);
      });
    });

    document.querySelectorAll('.btn-detail-trigger').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const index = parseInt(btn.dataset.index, 10);
        const item = currentItems[index];
        if (item) openZoomModal(item);
      });
    });

    document.querySelectorAll('.btn-copy-quick:not(.btn-download-png)').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const index = parseInt(btn.dataset.index, 10);
        const card = btn.closest('.psychologist-card');
        const item = currentItems[index];
        if (item) executeCopyImageToClipboard(item, card);
      });
    });

    document.querySelectorAll('.btn-download-png').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const index = parseInt(btn.dataset.index, 10);
        const card = btn.closest('.psychologist-card');
        const item = currentItems[index];
        if (item) downloadImageAsPng(item, card);
      });
    });

    document.querySelectorAll('.btn-copy-caption').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const index = parseInt(btn.dataset.index, 10);
        const item = currentItems[index];
        if (item && item.caption) copyTextToClipboard(item.caption);
      });
    });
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
      ? `KATALOG SOP • ${(item.categoryName || 'UMUM').toUpperCase()}`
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

  /* ===== Admin / Menu Update Modal (GitHub API) ===== */
  async function ghRequest(path, options = {}) {
    const token = state.admin.token;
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

  function openAdminModal() {
    state.admin.isOpen = true;
    els.adminModal.classList.add('open');
    document.body.style.overflow = 'hidden';

    const savedToken = localStorage.getItem(GITHUB_CFG.tokenStorageKey) || '';
    if (savedToken) {
      state.admin.token = savedToken;
      loadAdminDashboard();
    } else {
      showAdminLogin();
    }
  }

  function closeAdminModal() {
    state.admin.isOpen = false;
    els.adminModal.classList.remove('open');
    document.body.style.overflow = '';
    if (state.admin.pollTimer) {
      clearInterval(state.admin.pollTimer);
      state.admin.pollTimer = null;
    }
  }

  function showAdminLogin(errorMsg = '') {
    els.adminLoginView.style.display = 'block';
    els.adminDashboardView.style.display = 'none';
    if (errorMsg) {
      els.adminLoginError.textContent = errorMsg;
      els.adminLoginError.style.display = 'block';
    } else {
      els.adminLoginError.style.display = 'none';
    }
  }

  async function loadAdminDashboard() {
    try {
      await ghRequest(`/repos/${GITHUB_CFG.owner}/${GITHUB_CFG.repo}`);
      await fetchRemoteCatalogConfig();
      els.adminLoginView.style.display = 'none';
      els.adminDashboardView.style.display = 'block';
      updateTabCounts();
      renderAdminConfigUI();
      renderAdminCaptionsUI();
    } catch (err) {
      localStorage.removeItem(GITHUB_CFG.tokenStorageKey);
      state.admin.token = '';
      showAdminLogin(`Gagal terhubung ke GitHub: ${err.message}`);
    }
  }

  async function fetchRemoteCatalogConfig() {
    const fileData = await ghRequest(
      `/repos/${GITHUB_CFG.owner}/${GITHUB_CFG.repo}/contents/${GITHUB_CFG.configPath}?ref=${GITHUB_CFG.branch}&t=${Date.now()}`
    );
    state.admin.configSha = fileData.sha;
    state.admin.config = JSON.parse(decodeBase64Utf8(fileData.content));
    if (!Array.isArray(state.admin.config.categories)) state.admin.config.categories = [];
    if (!Array.isArray(state.admin.config.canvaSources)) state.admin.config.canvaSources = [];
    if (!state.admin.config.itemOverrides) state.admin.config.itemOverrides = {};
    setConfigDirty(false);
  }

  function setConfigDirty(dirty) {
    state.admin.dirty = dirty;
    els.adminConfigDirtyHint.style.display = dirty ? 'inline' : 'none';
  }

  function renderAdminConfigUI() {
    const cfg = state.admin.config;
    if (!cfg) return;

    // Categories chips
    els.adminCategoriesList.innerHTML = cfg.categories.length === 0
      ? '<span class="source-item-sub">Belum ada kategori.</span>'
      : cfg.categories
          .map(
            (cat, idx) => `
              <span class="manage-chip">
                <span>${escapeHtml(cat.name)}</span>
                <button type="button" data-del-cat="${idx}" title="Hapus kategori">✕</button>
              </span>
            `
          )
          .join('');

    els.adminCategoriesList.querySelectorAll('[data-del-cat]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = parseInt(btn.dataset.delCat, 10);
        cfg.categories.splice(idx, 1);
        setConfigDirty(true);
        renderAdminConfigUI();
      });
    });

    // Category select dropdown for new Canva source
    els.newSourceCategory.innerHTML = cfg.categories
      .map((cat) => `<option value="${escapeHtml(cat.id)}">${escapeHtml(cat.name)}</option>`)
      .join('');

    // Canva Sources list
    const catMap = Object.fromEntries(cfg.categories.map((c) => [c.id, c.name]));
    els.adminSourcesList.innerHTML = cfg.canvaSources.length === 0
      ? '<div class="source-item-sub">Belum ada desain Canva terdaftar. Tambahkan lewat form di bawah.</div>'
      : cfg.canvaSources
          .map(
            (src, idx) => `
              <div class="source-item-row">
                <div class="source-item-meta">
                  <span class="source-item-title">${escapeHtml(src.label || src.id)}</span>
                  <span class="source-item-sub">
                    ${src.gallery === 'psikolog' ? 'Psikolog' : 'Katalog SOP'} •
                    Kategori: ${escapeHtml(catMap[src.categoryId] || src.categoryId || '-')} •
                    Link/ID: ${escapeHtml(src.canvaUrl || src.canvaDesignId || '-')}
                  </span>
                </div>
                <div class="source-item-actions">
                  <button type="button" class="btn-retro btn-sm" data-toggle-src="${idx}">
                    ${src.enabled !== false ? '✅ Aktif' : '⏸️ Nonaktif'}
                  </button>
                  <button type="button" class="btn-retro btn-sm" data-del-src="${idx}" title="Hapus">🗑️</button>
                </div>
              </div>
            `
          )
          .join('');

    els.adminSourcesList.querySelectorAll('[data-toggle-src]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = parseInt(btn.dataset.toggleSrc, 10);
        cfg.canvaSources[idx].enabled = cfg.canvaSources[idx].enabled === false;
        setConfigDirty(true);
        renderAdminConfigUI();
      });
    });

    els.adminSourcesList.querySelectorAll('[data-del-src]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = parseInt(btn.dataset.delSrc, 10);
        cfg.canvaSources.splice(idx, 1);
        setConfigDirty(true);
        renderAdminConfigUI();
      });
    });
  }

  function renderAdminCaptionsUI() {
    const cfg = state.admin.config;
    if (!cfg) return;

    if (state.katalogSop.length === 0) {
      els.adminCaptionsList.innerHTML = `
        <div class="source-item-sub">
          Belum ada kartu Katalog SOP yang ter-sync. Jalankan <strong>🔄 Refresh / Sync dari Canva</strong> di tab Sync terlebih dahulu.
        </div>
      `;
      return;
    }

    const overrides = cfg.itemOverrides || {};
    els.adminCaptionsList.innerHTML = state.katalogSop
      .map((item) => {
        const ov = overrides[item.id] || {};
        const nameVal = ov.name !== undefined ? ov.name : item.name;
        const capVal = ov.caption !== undefined ? ov.caption : item.caption;
        return `
          <div class="caption-edit-card" data-item-id="${escapeHtml(item.id)}">
            <img src="${item.image}" alt="${escapeHtml(item.name)}" class="caption-edit-thumb" loading="lazy">
            <div class="caption-edit-fields">
              <div class="form-group">
                <label class="form-label">${escapeHtml(item.categoryName)} • ID: ${escapeHtml(item.id)}</label>
                <input type="text" class="form-input js-ov-name" value="${escapeHtml(nameVal)}" placeholder="Nama tampilan SOP">
              </div>
              <div class="form-group" style="margin-bottom:0;">
                <textarea class="form-input js-ov-caption" placeholder="Caption opsional (kosongkan jika tidak perlu)...">${escapeHtml(capVal)}</textarea>
              </div>
            </div>
          </div>
        `;
      })
      .join('');
  }

  async function saveRemoteCatalogConfig(commitMessage) {
    const contentB64 = encodeBase64Utf8(JSON.stringify(state.admin.config, null, 2) + '\n');
    const res = await ghRequest(
      `/repos/${GITHUB_CFG.owner}/${GITHUB_CFG.repo}/contents/${GITHUB_CFG.configPath}`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: commitMessage,
          content: contentB64,
          sha: state.admin.configSha,
          branch: GITHUB_CFG.branch
        })
      }
    );
    state.admin.configSha = res.content.sha;
    setConfigDirty(false);
  }

  async function triggerSyncWorkflow(mode) {
    els.btnTriggerSync.disabled = true;
    els.btnTriggerManifestOnly.disabled = true;
    showSyncStatus('Memicu proses sinkronisasi di GitHub Actions...', '');

    try {
      const triggeredAt = Date.now();
      await ghRequest(
        `/repos/${GITHUB_CFG.owner}/${GITHUB_CFG.repo}/actions/workflows/${GITHUB_CFG.workflowFile}/dispatches`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ref: GITHUB_CFG.branch,
            inputs: { mode }
          })
        }
      );

      showSyncStatus(
        'Proses sync telah dimulai di GitHub Actions! Memantau status secara otomatis...',
        ''
      );
      startPollingWorkflowRun(triggeredAt);
    } catch (err) {
      showSyncStatus(`Gagal memicu sync: ${err.message}`, 'error');
      els.btnTriggerSync.disabled = false;
      els.btnTriggerManifestOnly.disabled = false;
    }
  }

  function startPollingWorkflowRun(triggeredAt) {
    if (state.admin.pollTimer) clearInterval(state.admin.pollTimer);

    const poll = async () => {
      try {
        const data = await ghRequest(
          `/repos/${GITHUB_CFG.owner}/${GITHUB_CFG.repo}/actions/workflows/${GITHUB_CFG.workflowFile}/runs?per_page=3`
        );
        const runs = data.workflow_runs || [];
        const latest = runs.find((r) => new Date(r.created_at).getTime() >= triggeredAt - 15000) || runs[0];
        if (!latest) return;

        const runLink = `<a href="${escapeHtml(latest.html_url)}" target="_blank" rel="noopener">Lihat Log Actions ↗</a>`;

        if (latest.status === 'completed') {
          clearInterval(state.admin.pollTimer);
          state.admin.pollTimer = null;
          els.btnTriggerSync.disabled = false;
          els.btnTriggerManifestOnly.disabled = false;

          if (latest.conclusion === 'success') {
            showSyncStatus(
              `✅ Sync Canva selesai! Render.com sedang auto-deploy (~30–60 detik). Refresh halaman sebentar lagi untuk melihat hasil terbaru. (${runLink})`,
              'success'
            );
            showToast('Sync Canva Berhasil!');
          } else {
            showSyncStatus(
              `❌ Sync selesai dengan status: ${escapeHtml(latest.conclusion)}. (${runLink})`,
              'error'
            );
          }
        } else {
          const statusLabel = latest.status === 'queued' ? 'Dalam antrian...' : 'Sedang memproses export dari Canva...';
          showSyncStatus(`⏳ ${statusLabel} (${runLink})`, '');
        }
      } catch (_) {}
    };

    setTimeout(poll, 4000);
    state.admin.pollTimer = setInterval(poll, 6000);
  }

  function showSyncStatus(html, variant) {
    els.syncStatusBox.innerHTML = html;
    els.syncStatusBox.className = `sync-status-box ${variant || ''}`.trim();
    els.syncStatusBox.style.display = 'block';
  }

  function bindAdminEvents() {
    els.btnOpenAdmin.addEventListener('click', openAdminModal);
    els.btnAdminClose.addEventListener('click', closeAdminModal);
    els.adminModal.addEventListener('click', (e) => {
      if (e.target === els.adminModal) closeAdminModal();
    });

    els.btnAdminLogin.addEventListener('click', async () => {
      const token = els.adminTokenInput.value.trim();
      if (!token) {
        showAdminLogin('Masukkan GitHub PAT terlebih dahulu.');
        return;
      }
      els.btnAdminLogin.disabled = true;
      els.btnAdminLogin.textContent = 'Memeriksa token...';
      state.admin.token = token;
      localStorage.setItem(GITHUB_CFG.tokenStorageKey, token);
      await loadAdminDashboard();
      els.btnAdminLogin.disabled = false;
      els.btnAdminLogin.textContent = '🔓 Masuk Menu Kelola';
    });

    els.adminTokenInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') els.btnAdminLogin.click();
    });

    els.btnAdminLogout.addEventListener('click', () => {
      localStorage.removeItem(GITHUB_CFG.tokenStorageKey);
      state.admin.token = '';
      state.admin.config = null;
      els.adminTokenInput.value = '';
      showAdminLogin();
      showToast('Berhasil keluar dari Menu Kelola');
    });

    document.querySelectorAll('.admin-subtab').forEach((btn) => {
      btn.addEventListener('click', () => {
        const target = btn.dataset.subtab;
        document.querySelectorAll('.admin-subtab').forEach((b) => b.classList.toggle('active', b === btn));
        document.getElementById('subtabSync').classList.toggle('active', target === 'sync');
        document.getElementById('subtabSources').classList.toggle('active', target === 'sources');
        document.getElementById('subtabCaptions').classList.toggle('active', target === 'captions');
      });
    });

    els.btnTriggerSync.addEventListener('click', () => triggerSyncWorkflow('sync'));
    els.btnTriggerManifestOnly.addEventListener('click', () => triggerSyncWorkflow('manifest_only'));

    els.btnAddCategory.addEventListener('click', () => {
      const name = els.newCategoryName.value.trim();
      if (!name || !state.admin.config) return;
      const id = slugify(name);
      if (state.admin.config.categories.some((c) => c.id === id)) {
        showToast('Kategori sudah ada!');
        return;
      }
      state.admin.config.categories.push({ id, name });
      els.newCategoryName.value = '';
      setConfigDirty(true);
      renderAdminConfigUI();
    });

    els.btnAddSource.addEventListener('click', () => {
      const label = els.newSourceLabel.value.trim();
      const rawUrl = els.newSourceUrl.value.trim();
      const categoryId = els.newSourceCategory.value || '';
      const gallery = els.newSourceGallery.value || 'katalog-sop';

      if (!label || !rawUrl) {
        showToast('Isi Nama Desain dan Link/ID Canva terlebih dahulu.');
        return;
      }

      const id = slugify(label);
      const match = rawUrl.match(/\/design\/([A-Za-z0-9_-]+)/);
      const canvaDesignId = match ? match[1] : (!rawUrl.startsWith('http') ? rawUrl : '');

      state.admin.config.canvaSources.push({
        id,
        gallery,
        categoryId,
        canvaDesignId,
        canvaUrl: rawUrl,
        label,
        enabled: true
      });

      els.newSourceLabel.value = '';
      els.newSourceUrl.value = '';
      setConfigDirty(true);
      renderAdminConfigUI();
    });

    els.btnSaveConfig.addEventListener('click', async () => {
      els.btnSaveConfig.disabled = true;
      els.btnSaveConfig.textContent = 'Menyimpan...';
      try {
        await saveRemoteCatalogConfig('chore(config): update kategori & sumber Canva via Menu Kelola');
        showToast('Konfigurasi tersimpan! Klik Sync Canva untuk menarik desain baru.');
      } catch (err) {
        showToast(`Gagal simpan: ${err.message}`);
      } finally {
        els.btnSaveConfig.disabled = false;
        els.btnSaveConfig.textContent = '💾 Simpan Perubahan ke GitHub';
      }
    });

    els.btnSaveCaptions.addEventListener('click', async () => {
      if (!state.admin.config) return;
      els.btnSaveCaptions.disabled = true;
      els.btnSaveCaptions.textContent = 'Menyimpan...';

      const overrides = { ...(state.admin.config.itemOverrides || {}) };
      els.adminCaptionsList.querySelectorAll('.caption-edit-card').forEach((card) => {
        const itemId = card.dataset.itemId;
        const nameVal = card.querySelector('.js-ov-name').value.trim();
        const capVal = card.querySelector('.js-ov-caption').value.trim();
        if (nameVal || capVal) {
          overrides[itemId] = { name: nameVal, caption: capVal };
        } else {
          delete overrides[itemId];
        }
      });
      state.admin.config.itemOverrides = overrides;

      try {
        await saveRemoteCatalogConfig('chore(config): update nama & caption Katalog SOP');
        await triggerSyncWorkflow('manifest_only');
        showToast('Nama & Caption tersimpan! Manifest sedang diperbarui.');
      } catch (err) {
        showToast(`Gagal simpan: ${err.message}`);
      } finally {
        els.btnSaveCaptions.disabled = false;
        els.btnSaveCaptions.textContent = '💾 Simpan Nama & Caption ke GitHub';
      }
    });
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
      if (e.key === '/' && !isTyping && !state.currentZoomItem && !state.admin.isOpen) {
        e.preventDefault();
        els.searchInput.focus();
      } else if (e.key === 'Escape') {
        if (state.currentZoomItem) {
          closeZoomModal();
        } else if (state.admin.isOpen) {
          closeAdminModal();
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
    bindAdminEvents();

    const hash = window.location.hash.replace('#', '');
    if (hash === 'katalog-sop') {
      state.activeTab = 'katalog-sop';
      els.tabPsikolog.classList.remove('active');
      els.tabKatalogSop.classList.add('active');
      els.searchInput.placeholder = 'Cari Katalog SOP, kategori, atau caption...';
    }

    await loadGalleryData();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
