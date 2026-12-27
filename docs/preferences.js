// Runs before the first stylesheet. Only explicit button clicks save a preference.
(() => {
    const root = document.documentElement;
    const requested = new URLSearchParams(location.search);
    function choice(param, key, allowed) {
        const linked = requested.get(param);
        if (allowed.includes(linked)) return linked;
        try {
            const saved = localStorage.getItem(key);
            if (allowed.includes(saved)) return saved;
        } catch { /* Private browsing can disable storage. */ }
    }
    function browserLanguage() {
        try {
            const primary = navigator.languages?.[0] || navigator.language;
            if (/^zh(?:-|$)/i.test(primary)) return 'zh-CN';
        } catch { /* Language hints can be unavailable. */ }
        return 'en';
    }
    root.dataset.theme = choice('theme', 'cloudig-docs-theme', ['dawn', 'star-night']) ?? 'dawn';
    root.lang = choice('lang', 'cloudig-docs-language', ['zh-CN', 'en']) ?? browserLanguage();
    if (root.lang === 'en') document.title = 'Cloudig · Documentation';
})();
