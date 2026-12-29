// Optional enhancement. The ordinary link always works without this script.
(() => {
    const repo = 'https://github.com/ChenXing-CyberVenus/Cloudig';
    const api = 'https://api.github.com/repos/ChenXing-CyberVenus/Cloudig/releases/latest';
    const fallback = repo + '/releases/latest';

    function installer(release) {
        const tag = release?.tag_name;
        if (typeof tag !== 'string' || !/^v\d+\.\d+\.\d+$/u.test(tag)
            || release.draft !== false || release.prerelease !== false
            || typeof release.published_at !== 'string' || !Number.isFinite(Date.parse(release.published_at))
            || release.html_url !== repo + '/releases/tag/' + tag
            || !Array.isArray(release.assets)) return fallback;
        const windows = release.assets.filter(a => /\.(?:exe|msi|msix|msixbundle)$/iu.test(a?.name));
        const prefix = 'Cloudig-' + tag.slice(1) + '-';
        const url = repo + '/releases/download/' + tag + '/';
        const valid = (asset) => asset.state === 'uploaded'
            && Number.isSafeInteger(asset.size) && asset.size > 0
            && asset.browser_download_url === url + asset.name;
        if (!windows.every(valid)) return fallback;
        const setup = windows.filter(a => a.name === prefix + 'Setup.exe');
        const full = windows.filter(a => a.name === prefix + 'Full.exe');
        if (windows.length === 2 && full.length === 1 && setup.length === 1)
            return full[0].browser_download_url;
        if (windows.length === 1 && (full.length || setup.length))
            return windows[0].browser_download_url;
        return fallback;
    }

    // Resolve only on demand. A normal top-level navigation works even after
    // transient user activation expires, without opening a blank popup.
    let pending = false;
    document.addEventListener('click', async event => {
        const link = event.target.closest('body > header a[data-site-download]');
        if (!link || link.href !== fallback || typeof AbortController === 'undefined'
            || event.defaultPrevented || event.button !== 0
            || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        if (pending) return;
        pending = true;
        link.setAttribute('aria-busy', 'true');
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 6000);
        let target = fallback;
        try {
            const response = await fetch(api, {
                credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer',
                redirect: 'error', signal: controller.signal
            });
            if (response.ok) target = installer(await response.json());
        } catch { /* Offline, blocked, timed out, rate-limited or invalid response. */ }
        finally {
            clearTimeout(timeout);
            pending = false;
            link.removeAttribute('aria-busy');
        }
        location.assign(target);
    });
})();
