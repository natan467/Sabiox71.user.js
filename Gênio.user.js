// ==UserScript==
// @name         SabioX7 Mobile (Via)
// @namespace    https://viayoo.com/
// @version      1.3.0
// @description  Injeção da foto no lugar da câmera para Veriff
// @author       SabioX7
// @match        https://magic.veriff.me/*
// @match        https://eu.veriff.com/*
// @match        https://*.veriff.com/*
// @run-at       document-end
// @grant        none
// ==/UserScript==

(function () {
    'use strict';

    const blockedUrls = [
        'https://magic.veriff.me/api/v2/events',
        'https://static.veriff.com/r/end-user-web/4.151.0/static/scripts/device-id.js',
        'https://magic.veriff.me/api/v2/verifications/*',
        'https://magic.veriff.me/api/v2/sessions'
    ];

    const classReplacements = [
        { old: 's5wu48f', new: 'SCRIPT' },
        { old: 'transform', new: 'block' }
    ];

    const resolution = { width: 720, height: 1280 };
    const frameRate = 30;

    let currentMediaUrl = null;
    let currentImageObj = null;
    let zoomLevel = 1;
    let noiseIntensity = 12;
    let offsetX = 0;
    let offsetY = 0;
    let animationId = 0;
    let activeStream = null;
    let replacementTimer = null;
    let originalGetUserMedia = null;
    let mediaOverrideInstalled = false;
    const originalVideoStreams = new Map();

    function isBlocked(value) {
        const url = typeof value === 'string'
            ? value
            : value && value.url
                ? value.url
                : String(value || '');

        return blockedUrls.some(blocked =>
            url.startsWith(blocked.replace('*', ''))
        );
    }

    function installMediaOverride() {
        if (
            mediaOverrideInstalled ||
            !navigator.mediaDevices ||
            typeof navigator.mediaDevices.getUserMedia !== 'function'
        ) return;

        originalGetUserMedia = navigator.mediaDevices.getUserMedia.bind(
            navigator.mediaDevices
        );

        navigator.mediaDevices.getUserMedia = function (constraints) {
            const wantsVideo = !constraints || constraints.video;

            if (currentImageObj && activeStream && wantsVideo) {
                return Promise.resolve(activeStream);
            }

            return originalGetUserMedia(constraints);
        };

        mediaOverrideInstalled = true;
    }

    function initInterceptors() {
        const originalCreateElement = document.createElement.bind(document);
        const originalSetAttribute = Element.prototype.setAttribute;
        const nativeSrc = Object.getOwnPropertyDescriptor(
            HTMLScriptElement.prototype,
            'src'
        );

        document.createElement = function (tagName) {
            const element = originalCreateElement(tagName);

            if (
                String(tagName).toLowerCase() === 'script' &&
                nativeSrc
            ) {
                Object.defineProperty(element, 'src', {
                    configurable: true,
                    get() {
                        return nativeSrc.get.call(this);
                    },
                    set(url) {
                        if (!isBlocked(url)) {
                            nativeSrc.set.call(this, url);
                        }
                    }
                });
            }

            return element;
        };

        Element.prototype.setAttribute = function (name, value) {
            if (
                name === 'src' &&
                this.tagName === 'SCRIPT' &&
                isBlocked(value)
            ) return;

            return originalSetAttribute.apply(this, arguments);
        };

        window.eval = function () { return null; };
        window.Function = function () { return function () {}; };

        const originalFetch = window.fetch;
        if (originalFetch) {
            window.fetch = function (...args) {
                if (isBlocked(args[0])) {
                    return new Promise(() => {});
                }

                return originalFetch.apply(this, args);
            };
        }

        new MutationObserver(mutations => {
            mutations.forEach(mutation => {
                mutation.addedNodes.forEach(node => {
                    if (
                        node.tagName === 'SCRIPT' &&
                        isBlocked(node.src)
                    ) node.remove();
                });
            });
        }).observe(document.documentElement, {
            childList: true,
            subtree: true
        });
    }

    initInterceptors();
    installMediaOverride();

    function replaceClasses(node) {
        if (!node || node.nodeType !== 1) return;

        classReplacements.forEach(({ old, new: replacement }) => {
            if (old.split(' ').some(name => node.classList.contains(name))) {
                node.classList.remove(...old.split(' '));
                node.classList.add(...replacement.split(' '));
            }
        });
    }

    new MutationObserver(mutations => {
        mutations.forEach(mutation => {
            mutation.addedNodes.forEach(node => {
                replaceClasses(node);

                if (node.querySelectorAll) {
                    classReplacements.forEach(({ old }) => {
                        node.querySelectorAll(
                            '.' + old.replace(/\s/g, '.')
                        ).forEach(replaceClasses);
                    });
                }
            });
        });
    }).observe(document.body || document.documentElement, {
        childList: true,
        subtree: true
    });

    function getVideoElements() {
        const videos = new Set();

        function collect(root) {
            if (!root || !root.querySelectorAll) return;

            root.querySelectorAll('video').forEach(video => {
                videos.add(video);
            });

            root.querySelectorAll('*').forEach(element => {
                if (element.shadowRoot) collect(element.shadowRoot);
            });
        }

        collect(document);
        return Array.from(videos);
    }

    function replaceVideo(video, stream) {
        if (!video || !stream) return;

        if (!originalVideoStreams.has(video)) {
            originalVideoStreams.set(video, video.srcObject || null);
        }

        try {
            video.srcObject = stream;
            video.muted = true;
            video.setAttribute('playsinline', '');
            video.setAttribute('webkit-playsinline', '');

            const playResult = video.play();
            if (playResult && playResult.catch) {
                playResult.catch(() => {});
            }
        } catch (e) {}
    }

    function enforceCameraReplacement() {
        installMediaOverride();
        if (!currentImageObj || !activeStream) return;

        getVideoElements().forEach(video => {
            replaceVideo(video, activeStream);
        });
    }

    function stopPreview() {
        if (animationId) {
            cancelAnimationFrame(animationId);
            animationId = 0;
        }

        if (replacementTimer) {
            clearInterval(replacementTimer);
            replacementTimer = null;
        }

        if (activeStream) {
            activeStream.getTracks().forEach(track => track.stop());
            activeStream = null;
        }

        originalVideoStreams.forEach((stream, video) => {
            try {
                video.srcObject = stream;
                if (stream) {
                    const playResult = video.play();
                    if (playResult && playResult.catch) {
                        playResult.catch(() => {});
                    }
                }
            } catch (e) {}
        });

        originalVideoStreams.clear();
    }

    function decorateTrack(track) {
        if (!track) return;

        const settings = {
            width: resolution.width,
            height: resolution.height,
            frameRate,
            facingMode: 'user',
            aspectRatio: resolution.width / resolution.height,
            deviceId: 'default',
            groupId: 'default'
        };

        try {
            track.getSettings = () => settings;
            track.getConstraints = () => ({
                width: { ideal: resolution.width },
                height: { ideal: resolution.height },
                frameRate: { ideal: frameRate },
                facingMode: 'user'
            });
            track.getCapabilities = () => ({
                width: { min: resolution.width, max: resolution.width },
                height: { min: resolution.height, max: resolution.height },
                frameRate: { min: frameRate, max: frameRate },
                facingMode: ['user'],
                aspectRatio: {
                    min: resolution.width / resolution.height,
                    max: resolution.width / resolution.height
                }
            });
            track.applyConstraints = async () => {};
        } catch (e) {}
    }

    function startPreview() {
        if (!currentImageObj) return;

        if (animationId) {
            cancelAnimationFrame(animationId);
            animationId = 0;
        }

        if (activeStream) {
            activeStream.getTracks().forEach(track => track.stop());
            activeStream = null;
        }

        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d', { alpha: false });
        if (!ctx || !canvas.captureStream) return;

        const w = resolution.width;
        const h = resolution.height;
        canvas.width = w;
        canvas.height = h;
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';

        const imageWidth = currentImageObj.naturalWidth || currentImageObj.width;
        const imageHeight = currentImageObj.naturalHeight || currentImageObj.height;
        const imageRatio = imageWidth / imageHeight;
        const canvasRatio = w / h;
        if (!imageRatio || !isFinite(imageRatio)) return;

        let drawW;
        let drawH;
        let drawX;
        let drawY;

        if (canvasRatio < imageRatio) {
            drawH = h;
            drawW = drawH * imageRatio;
            drawX = (w - drawW) / 2;
            drawY = 0;
        } else {
            drawW = w;
            drawH = drawW / imageRatio;
            drawX = 0;
            drawY = (h - drawH) / 2;
        }

        const stream = canvas.captureStream(frameRate);
        activeStream = stream;
        decorateTrack(stream.getVideoTracks()[0]);

        const loop = () => {
            if (!currentImageObj || activeStream !== stream) return;

            ctx.clearRect(0, 0, w, h);

            let jX = 0;
            let jY = 0;
            if (liveMoveToggle.checked) {
                jX = (Math.random() - 0.5) * 0.15;
                jY = (Math.random() - 0.5) * 0.15;
            }

            ctx.save();
            ctx.translate(w / 2, h / 2);
            ctx.scale(zoomLevel, zoomLevel);
            ctx.translate(-w / 2, -h / 2);
            ctx.drawImage(
                currentImageObj,
                drawX + jX + offsetX,
                drawY + jY + offsetY,
                drawW,
                drawH
            );
            ctx.restore();

            if (noiseIntensity > 0) {
                try {
                    const imageData = ctx.getImageData(0, 0, w, h);
                    const pixels = imageData.data;

                    for (let i = 0; i < pixels.length; i += 4) {
                        const noise = (Math.random() - 0.5) * noiseIntensity;
                        pixels[i] += noise;
                        pixels[i + 1] += noise;
                        pixels[i + 2] += noise;
                    }

                    ctx.putImageData(imageData, 0, 0);
                } catch (e) {}
            }

            animationId = requestAnimationFrame(loop);
        };

        loop();
        enforceCameraReplacement();

        if (!replacementTimer) {
            replacementTimer = setInterval(enforceCameraReplacement, 750);
        }
    }

    const F = document.createElement('div');
    F.style.cssText =
        'position:fixed!important;top:10px!important;right:10px!important;' +
        'width:180px!important;padding:8px!important;background:rgba(0,0,0,.85)!important;' +
        'border-radius:12px!important;color:#fff!important;z-index:9999!important;' +
        'font-size:12px!important;font-family:sans-serif!important;' +
        'box-shadow:0 4px 15px rgba(0,0,0,.5)!important;';
    (document.body || document.documentElement).appendChild(F);

    const minBtn = document.createElement('div');
    minBtn.textContent = 'SabioX7 [−]';
    minBtn.style.cssText =
        'text-align:center!important;font-weight:bold!important;' +
        'padding-bottom:5px!important;cursor:pointer!important;';
    F.appendChild(minBtn);

    const content = document.createElement('div');
    F.appendChild(content);

    let isMinimized = false;
    minBtn.onclick = () => {
        isMinimized = !isMinimized;
        content.style.display = isMinimized ? 'none' : 'block';
        minBtn.textContent = isMinimized ? '[+]' : 'SabioX7 [−]';
        F.style.setProperty(
            'width',
            isMinimized ? '50px' : '180px',
            'important'
        );
    };

    const btnPhoto = document.createElement('button');
    btnPhoto.textContent = 'Foto 📷';
    btnPhoto.style.cssText =
        'width:100%!important;margin-top:5px!important;padding:8px!important;' +
        'border-radius:6px!important;border:none!important;background:#4CAF50!important;' +
        'color:#fff!important;font-size:11px!important;cursor:pointer!important;';
    content.appendChild(btnPhoto);

    const btnDelete = document.createElement('button');
    btnDelete.textContent = 'Excluir';
    btnDelete.style.cssText =
        'width:100%!important;margin-top:5px!important;padding:5px!important;' +
        'display:none!important;border-radius:6px!important;border:none!important;' +
        'background:#f44336!important;color:#fff!important;font-size:10px!important;' +
        'cursor:pointer!important;';
    content.appendChild(btnDelete);

    const arrowGrid = document.createElement('div');
    arrowGrid.style.cssText =
        'display:grid!important;grid-template-columns:repeat(3,1fr)!important;' +
        'gap:3px!important;margin-top:8px!important;';
    content.appendChild(arrowGrid);

    function createArrow(text, callback) {
        const button = document.createElement('button');
        button.textContent = text;
        button.style.cssText =
            'padding:5px 0!important;background:#444!important;color:#fff!important;' +
            'border:1px solid #666!important;border-radius:4px!important;cursor:pointer!important;';
        button.onclick = callback;
        return button;
    }

    arrowGrid.appendChild(document.createElement('div'));
    arrowGrid.appendChild(createArrow('▲', () => { offsetY -= 5; }));
    arrowGrid.appendChild(document.createElement('div'));
    arrowGrid.appendChild(createArrow('◀️', () => { offsetX -= 5; }));
    arrowGrid.appendChild(createArrow('●', () => {
        offsetX = 0;
        offsetY = 0;
    }));
    arrowGrid.appendChild(createArrow('▶️', () => { offsetX += 5; }));
    arrowGrid.appendChild(document.createElement('div'));
    arrowGrid.appendChild(createArrow('▼', () => { offsetY += 5; }));

    const liveMoveDiv = document.createElement('div');
    liveMoveDiv.style.cssText =
        'margin-top:8px!important;display:flex!important;align-items:center!important;' +
        'justify-content:space-between!important;';

    const liveMoveLabel = document.createElement('span');
    liveMoveLabel.textContent = 'Mov. Viva';
    liveMoveLabel.style.fontSize = '10px';

    const liveMoveToggle = document.createElement('input');
    liveMoveToggle.type = 'checkbox';
    liveMoveToggle.checked = true;

    liveMoveDiv.appendChild(liveMoveLabel);
    liveMoveDiv.appendChild(liveMoveToggle);
    content.appendChild(liveMoveDiv);

    function createSlider(label, min, max, step, value, onInput) {
        const div = document.createElement('div');
        div.style.marginTop = '5px';

        const labelEl = document.createElement('label');
        labelEl.textContent = label + ': ' + value;
        labelEl.style.cssText = 'display:block!important;font-size:10px!important;';

        const slider = document.createElement('input');
        slider.type = 'range';
        slider.min = String(min);
        slider.max = String(max);
        slider.step = String(step);
        slider.value = String(value);
        slider.style.cssText = 'width:100%!important;cursor:pointer!important;';

        slider.oninput = () => {
            labelEl.textContent = label + ': ' + slider.value;
            if (onInput) onInput(Number(slider.value));
        };

        div.appendChild(labelEl);
        div.appendChild(slider);
        return { div, slider };
    }

    const zoomCtrl = createSlider(
        'Zoom', 1, 2, 0.05, 1,
        value => { zoomLevel = value; }
    );
    content.appendChild(zoomCtrl.div);

    const noiseCtrl = createSlider(
        'Ruído', 0, 40, 1, 12,
        value => { noiseIntensity = value; }
    );
    content.appendChild(noiseCtrl.div);

    btnPhoto.addEventListener('click', () => {
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = 'image/*';
        input.onchange = event => {
            const file = event.target.files && event.target.files[0];
            if (!file) return;

            if (currentMediaUrl) URL.revokeObjectURL(currentMediaUrl);
            currentMediaUrl = URL.createObjectURL(file);

            const image = new Image();
            image.onload = () => {
                currentImageObj = image;
                startPreview();
                btnPhoto.textContent = activeStream
                    ? 'Foto Pronta'
                    : 'Captura indisponível';
                btnDelete.style.setProperty('display', 'block', 'important');
            };
            image.onerror = () => {
                btnPhoto.textContent = 'Falha ao carregar';
            };
            image.src = currentMediaUrl;
        };
        input.click();
    });

    btnDelete.addEventListener('click', () => {
        stopPreview();

        if (currentMediaUrl) URL.revokeObjectURL(currentMediaUrl);
        currentMediaUrl = null;
        currentImageObj = null;
        btnPhoto.textContent = 'Foto 📷';
        btnDelete.style.setProperty('display', 'none', 'important');
    });

    new MutationObserver(enforceCameraReplacement).observe(
        document.documentElement,
        { childList: true, subtree: true }
    );
})();
