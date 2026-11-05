/**
 * DIREKTORI GALERI PSIKOLOG
 * Fitur:
 * 1. Otomatis membaca nama psikolog dari nama file gambar secara murni via JavaScript.
 * 2. Menampilkan nama psikolog dan tombol "Detail" di bawah setiap kartu gambar.
 * 3. Fitur Modal Lightbox Interaktif dengan Zoom In (+), Zoom Out (-), Pan/Geser, dan Reset.
 * 4. 1-Klik pada gambar otomatis mengcopy foto ke clipboard (PNG biner).
 * 5. Pencarian instan berdasarkan nama psikolog.
 */

(function () {
  'use strict';

  // State Management
  const state = {
    images: [],
    searchQuery: '',
    currentZoomItem: null,
    // Zoom & Pan state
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

  // DOM Elements Cache
  const els = {
    galleryGrid: document.getElementById('galleryGrid'),
    searchInput: document.getElementById('searchInput'),
    clearSearchBtn: document.getElementById('clearSearchBtn'),
    toastContainer: document.getElementById('toastContainer'),
    backToTopBtn: document.getElementById('backToTopBtn'),
    siteHeader: document.querySelector('.site-header'),

    // Zoom Lightbox Elements
    zoomModal: document.getElementById('zoomModal'),
    zoomImageName: document.getElementById('zoomImageName'),
    zoomLevelText: document.getElementById('zoomLevelText'),
    zoomViewport: document.getElementById('zoomViewport'),
    zoomStage: document.getElementById('zoomStage'),
    zoomImage: document.getElementById('zoomImage'),
    btnZoomIn: document.getElementById('btnZoomIn'),
    btnZoomOut: document.getElementById('btnZoomOut'),
    btnZoomReset: document.getElementById('btnZoomReset'),
    btnModalCopy: document.getElementById('btnModalCopy'),
    btnZoomClose: document.getElementById('btnZoomClose'),
    zoomPanHint: document.getElementById('zoomPanHint')
  };

  /**
   * Murni ekstraksi nama psikolog dari nama file gambar via JavaScript
   * Contoh:
   * "Alfia Noor Laily Fauziah, M.Psi., Psikolog.png" -> "Alfia Noor Laily Fauziah, M.Psi., Psikolog"
   * "Alfia Noor Laily Fauziah, M.Psi., Psikolog (2).png" -> "Alfia Noor Laily Fauziah, M.Psi., Psikolog (2)"
   */
  function parsePsychologistNameFromFilename(filename) {
    if (!filename) return 'Psikolog';
    // Hapus path direktori jika ada
    let clean = filename.split('/').pop().split('\\').pop();
    // Hapus ekstensi (.png, .jpg, dll)
    clean = clean.replace(/\.[^/.]+$/, '');
    // Decode URI jika ada karakter URL
    try {
      clean = decodeURIComponent(clean);
    } catch (_) {}
    return clean.trim();
  }

  // Konversi base64 dataURI ke binary PNG Blob secara sinkron & cepat
  function dataUriToBlob(dataUri) {
    const parts = dataUri.split(',');
    const mime = (parts[0].match(/:(.*?);/) || [])[1] || 'image/png';
    const binaryStr = atob(parts[1]);
    const len = binaryStr.length;
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) {
      bytes[i] = binaryStr.charCodeAt(i);
    }
    return new Blob([bytes], { type: mime });
  }

  // Konversi elemen <img> ke PNG Blob via canvas
  function imageElementToBlob(imgElement) {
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

  // Mengambil Blob gambar untuk clipboard
  async function getImageBlob(item, cardElement) {
    if (item.dataUri && item.dataUri.startsWith('data:image/')) {
      return dataUriToBlob(item.dataUri);
    }

    const imgEl = cardElement ? cardElement.querySelector('.card-img') : null;
    if (imgEl && imgEl.complete && imgEl.naturalWidth > 0) {
      try {
        return await imageElementToBlob(imgEl);
      } catch (_) {}
    }

    const res = await fetch(item.image);
    return await res.blob();
  }

  // Urutan natural cerdas: meletakkan foto utama sebelum varian " (2)"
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

  // Inisialisasi Aplikasi
  async function init() {
    bindGlobalEvents();
    bindZoomModalEvents();

    // 1. Coba fetch API dinamis jika berjalan melalui server lokal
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
    } catch (_) {
      // Offline / dibuka via file:///
    }

    // 2. Fallback otomatis ke data.js (bekerja langsung saat offline / file:///)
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

  // Event Listener Utama
  function bindGlobalEvents() {
    // Pencarian instan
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

    // Shortcut Keyboard: "/" untuk fokus pencarian, "Esc" untuk reset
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

    // Scroll header & tombol back-to-top
    window.addEventListener('scroll', () => {
      const scrollY = window.scrollY;
      if (scrollY > 50) {
        els.siteHeader.classList.add('scrolled');
      } else {
        els.siteHeader.classList.remove('scrolled');
      }

      if (scrollY > 350) {
        els.backToTopBtn.classList.add('visible');
      } else {
        els.backToTopBtn.classList.remove('visible');
      }
    }, { passive: true });

    els.backToTopBtn.addEventListener('click', () => {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  }

  // Filter psikolog berdasarkan nama (hasil ekstrak nama file)
  function getFilteredImages() {
    if (!state.searchQuery) {
      return state.images;
    }
    const q = state.searchQuery;
    return state.images.filter(item => {
      const nameMatch = item.name.toLowerCase().includes(q);
      const fileMatch = item.filename.toLowerCase().includes(q);
      return nameMatch || fileMatch;
    });
  }

  // Render Galeri Kartu
  function renderGallery() {
    const items = getFilteredImages();

    if (items.length === 0) {
      els.galleryGrid.innerHTML = `
        <div class="empty-state">
          <div class="empty-state-icon">🔍</div>
          <h3 class="empty-state-title">Psikolog Tidak Ditemukan</h3>
          <p class="empty-state-text">
            Tidak ada foto yang cocok dengan nama "<strong>${escapeHtml(state.searchQuery)}</strong>".
          </p>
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

    // Render kartu: Gambar + Nama Psikolog + Tombol Detail
    els.galleryGrid.innerHTML = items.map((item, index) => {
      const imageSrc = item.dataUri || item.image;
      return `
        <article class="psychologist-card" data-index="${index}" id="card-${item.id}">
          <!-- Klik pada area foto untuk langsung salin ke clipboard -->
          <div class="card-image-wrap" title="Klik foto untuk salin ke clipboard">
            <img src="${imageSrc}" alt="${escapeHtml(item.name)}" class="card-img" loading="lazy">
            
            <div class="copy-hover-badge">
              <span>📋</span>
              <span>Klik Salin Foto</span>
            </div>
            
            <div class="copied-overlay-pulse">
              <span class="pulse-check">✓</span>
              <span>FOTO TERSALIN!</span>
            </div>
          </div>

          <!-- Bagian Bawah: Nama Psikolog & Tombol Detail / Zoom -->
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

  // Event Klik pada Kartu
  function attachCardEvents(currentItems) {
    // 1. Klik pada gambar -> Otomatis Salin Foto ke Clipboard
    document.querySelectorAll('.card-image-wrap').forEach(wrap => {
      wrap.addEventListener('click', () => {
        const card = wrap.closest('.psychologist-card');
        const index = parseInt(card.dataset.index, 10);
        const item = currentItems[index];
        if (item) {
          executeCopyImageToClipboard(item, card);
        }
      });
    });

    // 2. Klik pada tombol "Detail" -> Buka Zoom Lightbox
    document.querySelectorAll('.btn-detail-trigger').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const index = parseInt(btn.dataset.index, 10);
        const item = currentItems[index];
        if (item) {
          openZoomModal(item);
        }
      });
    });

    // 3. Klik pada tombol "Salin" kecil di samping Detail
    document.querySelectorAll('.btn-copy-quick').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const index = parseInt(btn.dataset.index, 10);
        const card = btn.closest('.psychologist-card');
        const item = currentItems[index];
        if (item) {
          executeCopyImageToClipboard(item, card);
        }
      });
    });
  }

  // Logika Salin Foto ke Clipboard
  async function executeCopyImageToClipboard(item, cardElement) {
    const pulseOverlay = cardElement ? cardElement.querySelector('.copied-overlay-pulse') : null;

    try {
      try { window.focus(); } catch (_) {}

      const blob = await getImageBlob(item, cardElement);
      let isCopied = false;

      if (navigator.clipboard && typeof window.ClipboardItem !== 'undefined') {
        try {
          const clipboardItem = new ClipboardItem({
            'image/png': blob
          });
          await navigator.clipboard.write([clipboardItem]);
          isCopied = true;
        } catch (err1) {
          try {
            const clipboardItem = new ClipboardItem({
              'image/png': Promise.resolve(blob)
            });
            await navigator.clipboard.write([clipboardItem]);
            isCopied = true;
          } catch (err2) {
            console.warn('Clipboard write fallback:', err2);
          }
        }
      }

      if (isCopied) {
        if (pulseOverlay) {
          pulseOverlay.classList.add('active');
          setTimeout(() => {
            pulseOverlay.classList.remove('active');
          }, 850);
        }

        if (cardElement) {
          cardElement.classList.add('just-copied');
          setTimeout(() => {
            cardElement.classList.remove('just-copied');
          }, 850);
        }

        showToast({
          title: '✓ FOTO BERHASIL DISALIN!',
          body: `Foto <strong>${escapeHtml(item.name)}</strong> telah disalin ke clipboard.<br>Gunakan <code>Ctrl+V</code> untuk paste ke WhatsApp, Dokumen, atau Canva!`,
          type: 'success'
        });
      } else {
        handleDownloadFallback(item);
      }
    } catch (err) {
      console.error('Copy failed:', err);
      handleDownloadFallback(item);
    }
  }

  function handleDownloadFallback(item) {
    const link = document.createElement('a');
    link.href = item.dataUri || item.image;
    link.download = item.filename || `${item.name}.png`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);

    showToast({
      title: '📁 FOTO DIUNDUH',
      body: `Foto <strong>${escapeHtml(item.name)}</strong> otomatis diunduh ke folder perangkat Anda.`,
      type: 'info'
    });
  }

  // ============================================================
  // INTERACTIVE ZOOM LIGHTBOX MODAL LOGIC
  // ============================================================
  function openZoomModal(item) {
    state.currentZoomItem = item;
    els.zoomImageName.textContent = item.name;
    els.zoomImage.src = item.dataUri || item.image;

    // Reset posisi dan skala zoom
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

    // Tampilkan bantuan pan jika zoom > 100%
    if (state.zoom.scale > 1) {
      els.zoomStage.style.cursor = state.zoom.isDragging ? 'grabbing' : 'grab';
      if (els.zoomPanHint) els.zoomPanHint.style.opacity = '1';
    } else {
      els.zoomStage.style.cursor = 'default';
      if (els.zoomPanHint) els.zoomPanHint.style.opacity = '0.5';
    }
  }

  function bindZoomModalEvents() {
    // Tombol Zoom In (+)
    els.btnZoomIn.addEventListener('click', (e) => {
      e.stopPropagation();
      setZoom(state.zoom.scale + state.zoom.step);
    });

    // Tombol Zoom Out (-)
    els.btnZoomOut.addEventListener('click', (e) => {
      e.stopPropagation();
      setZoom(state.zoom.scale - state.zoom.step);
    });

    // Tombol Reset (100%)
    els.btnZoomReset.addEventListener('click', (e) => {
      e.stopPropagation();
      resetZoomState();
    });

    // Tombol Salin dari Modal
    els.btnModalCopy.addEventListener('click', async (e) => {
      e.stopPropagation();
      if (!state.currentZoomItem) return;
      const cardEl = document.getElementById(`card-${state.currentZoomItem.id}`);
      await executeCopyImageToClipboard(state.currentZoomItem, cardEl);

      els.btnModalCopy.classList.add('copied-state');
      els.btnModalCopy.innerHTML = `<span>✓</span><span>Tersalin!</span>`;
      setTimeout(() => {
        els.btnModalCopy.classList.remove('copied-state');
        els.btnModalCopy.innerHTML = `<span>📋</span><span>Salin Foto</span>`;
      }, 2000);
    });

    // Tombol Tutup & Klik di luar modal
    els.btnZoomClose.addEventListener('click', closeZoomModal);
    els.zoomModal.addEventListener('click', (e) => {
      if (e.target === els.zoomModal || e.target === els.zoomViewport) {
        closeZoomModal();
      }
    });

    // Zoom via Scroll Mouse Wheel di Viewport
    els.zoomViewport.addEventListener('wheel', (e) => {
      e.preventDefault();
      const delta = e.deltaY < 0 ? state.zoom.step : -state.zoom.step;
      setZoom(state.zoom.scale + delta);
    }, { passive: false });

    // Drag / Pan gambar saat di-zoom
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

    // Double-click untuk toggle zoom (100% <-> 175%)
    els.zoomStage.addEventListener('dblclick', (e) => {
      e.preventDefault();
      if (state.zoom.scale === 1) {
        setZoom(1.75);
      } else {
        resetZoomState();
      }
    });

    // Touch support untuk Pan & Zoom di layar sentuh
    let initialPinchDistance = null;
    let initialPinchScale = 1;

    els.zoomViewport.addEventListener('touchstart', (e) => {
      if (e.touches.length === 1 && state.zoom.scale > 1) {
        state.zoom.isDragging = true;
        state.zoom.startX = e.touches[0].clientX - state.zoom.x;
        state.zoom.startY = e.touches[0].clientY - state.zoom.y;
      } else if (e.touches.length === 2) {
        state.zoom.isDragging = false;
        const dist = Math.hypot(
          e.touches[0].clientX - e.touches[1].clientX,
          e.touches[0].clientY - e.touches[1].clientY
        );
        initialPinchDistance = dist;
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

    // Keyboard Shortcuts di dalam modal zoom: '+' untuk zoom in, '-' zoom out, '0' reset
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

  // Toast Notification System
  function showToast({ title, body, type = 'success' }) {
    const toast = document.createElement('div');
    toast.className = 'retro-toast';
    const icon = type === 'success' ? '✓' : 'ℹ';

    toast.innerHTML = `
      <div class="toast-icon">${icon}</div>
      <div class="toast-content">
        <div class="toast-title">${title}</div>
        <div class="toast-body">${body}</div>
      </div>
      <button class="toast-close-btn" title="Tutup">✕</button>
    `;

    toast.querySelector('.toast-close-btn').addEventListener('click', () => {
      removeToast(toast);
    });

    els.toastContainer.appendChild(toast);

    setTimeout(() => {
      removeToast(toast);
    }, 3800);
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
