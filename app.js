(function () {
  'use strict';

  const state = {
    images: [],
    searchQuery: '',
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
    }
  };

  const els = {
    galleryGrid: document.getElementById('galleryGrid'),
    searchInput: document.getElementById('searchInput'),
    clearSearchBtn: document.getElementById('clearSearchBtn'),
    toastContainer: document.getElementById('toastContainer'),
    backToTopBtn: document.getElementById('backToTopBtn'),
    siteHeader: document.querySelector('.site-header'),

    zoomModal: document.getElementById('zoomModal'),
    zoomImageName: document.getElementById('zoomImageName'),
    zoomLevelText: document.getElementById('zoomLevelText'),
    zoomViewport: document.getElementById('zoomViewport'),
    zoomStage: document.getElementById('zoomStage'),
    zoomImage: document.getElementById('zoomImage'),
    btnZoomIn: document.getElementById('btnZoomIn'),
    btnZoomOut: document.getElementById('btnZoomOut'),
    btnZoomReset: document.getElementById('btnZoomReset'),
    btnZoomClose: document.getElementById('btnZoomClose')
  };

  function parsePsychologistNameFromFilename(filename) {
    if (!filename) return 'Psikolog';
    let clean = filename.split('/').pop().split('\\').pop();
    clean = clean.replace(/\.[^/.]+$/, '');
    try {
      clean = decodeURIComponent(clean);
    } catch (_) {}
    return clean.trim();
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

  function smartSortImages(items) {
    return items.sort((a, b) => {
      const nameA = a.name.toLowerCase();
      const nameB = b.name.toLowerCase();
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

  async function init() {
    bindGlobalEvents();
    bindZoomModalEvents();

    try {
      const res = await fetch('/api/images');
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data) && data.length > 0) {
          state.images = smartSortImages(data.map((item, idx) => {
            const rawFile = item.filename || item.image || '';
            const parsedName = parsePsychologistNameFromFilename(rawFile);
            return {
              id: idx + 1,
              filename: rawFile,
              name: parsedName,
              image: item.image || `image-stok/${rawFile}`,
              dataUri: item.dataUri || ''
            };
          }));
          renderGallery();
          return;
        }
      }
    } catch (_) {}

    if (typeof PSYCHOLOGISTS_DATA !== 'undefined' && Array.isArray(PSYCHOLOGISTS_DATA)) {
      state.images = smartSortImages(PSYCHOLOGISTS_DATA.map((item, idx) => {
        const rawFile = item.filename || item.image || '';
        const parsedName = parsePsychologistNameFromFilename(rawFile);
        return {
          id: idx + 1,
          filename: rawFile,
          name: parsedName,
          image: item.image || `image-stok/${rawFile}`,
          dataUri: item.dataUri || ''
        };
      }));
      renderGallery();
    } else {
      els.galleryGrid.innerHTML = `
        <div class="empty-state">
          <div class="empty-state-icon">⚠️</div>
          <h3 class="empty-state-title">Data Foto Belum Tersedia</h3>
          <p class="empty-state-text">Pastikan file <code>data.js</code> tersedia atau jalankan server lokal.</p>
        </div>
      `;
    }
  }

  function bindGlobalEvents() {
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
      if (e.key === '/' && document.activeElement !== els.searchInput && !state.currentZoomItem) {
        e.preventDefault();
        els.searchInput.focus();
      } else if (e.key === 'Escape') {
        if (state.currentZoomItem) {
          closeZoomModal();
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

  function getFilteredImages() {
    if (!state.searchQuery) return state.images;
    const q = state.searchQuery;
    return state.images.filter(item => {
      return item.name.toLowerCase().includes(q) || item.filename.toLowerCase().includes(q);
    });
  }

  function renderGallery() {
    const items = getFilteredImages();

    if (items.length === 0) {
      els.galleryGrid.innerHTML = `
        <div class="empty-state">
          <div class="empty-state-icon">🔍</div>
          <h3 class="empty-state-title">Psikolog Tidak Ditemukan</h3>
          <p class="empty-state-text">Tidak ada foto yang cocok dengan nama "<strong>${escapeHtml(state.searchQuery)}</strong>".</p>
          <button class="btn-retro" id="resetSearchBtn">⟲ Reset Pencarian</button>
        </div>
      `;
      const resetBtn = document.getElementById('resetSearchBtn');
      if (resetBtn) {
        resetBtn.addEventListener('click', () => {
          els.searchInput.value = '';
          state.searchQuery = '';
          els.clearSearchBtn.style.display = 'none';
          renderGallery();
          els.searchInput.focus();
        });
      }
      return;
    }

    els.galleryGrid.innerHTML = items.map((item, index) => {
      const imageSrc = item.dataUri || item.image;
      return `
        <article class="psychologist-card" data-index="${index}" id="card-${item.id}">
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
            <h3 class="card-name-title">${escapeHtml(item.name)}</h3>
            
            <div class="card-actions-row">
              <button class="btn-detail-trigger" data-index="${index}" title="Buka Detail & Zoom Foto">
                <span>🔍</span>
                <span>Detail</span>
              </button>
              <button class="btn-copy-quick" data-index="${index}" title="Salin Foto ke Clipboard">
                <span>📋</span>
                <span>Salin</span>
              </button>
            </div>
          </div>
        </article>
      `;
    }).join('');

    attachCardEvents(items);
  }

  function attachCardEvents(currentItems) {
    document.querySelectorAll('.card-image-wrap').forEach(wrap => {
      wrap.addEventListener('click', () => {
        const card = wrap.closest('.psychologist-card');
        const index = parseInt(card.dataset.index, 10);
        const item = currentItems[index];
        if (item) executeCopyImageToClipboard(item, card);
      });
    });

    document.querySelectorAll('.btn-detail-trigger').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const index = parseInt(btn.dataset.index, 10);
        const item = currentItems[index];
        if (item) openZoomModal(item);
      });
    });

    document.querySelectorAll('.btn-copy-quick').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const index = parseInt(btn.dataset.index, 10);
        const card = btn.closest('.psychologist-card');
        const item = currentItems[index];
        if (item) executeCopyImageToClipboard(item, card);
      });
    });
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

  function handleDownloadFallback(item) {
    const link = document.createElement('a');
    link.href = item.dataUri || item.image;
    link.download = item.filename || `${item.name}.webp`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);

    showToast('Foto Berhasil Diunduh!');
  }

  function openZoomModal(item) {
    state.currentZoomItem = item;
    els.zoomImageName.textContent = item.name;
    els.zoomImage.src = item.dataUri || item.image;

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

  function showToast(message) {
    const toast = document.createElement('div');
    toast.className = 'retro-toast';

    toast.innerHTML = `
      <div class="toast-icon">✓</div>
      <div class="toast-content">${message}</div>
      <button class="toast-close-btn" title="Tutup">✕</button>
    `;

    toast.querySelector('.toast-close-btn').addEventListener('click', () => {
      removeToast(toast);
    });

    els.toastContainer.appendChild(toast);

    setTimeout(() => {
      removeToast(toast);
    }, 3200);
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

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
