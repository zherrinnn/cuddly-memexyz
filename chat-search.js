(function () {
    'use strict';
    var overlay, input, results, summary;
    function make(tag, className, text) {
        var node = document.createElement(tag);
        if (className) node.className = className;
        if (text != null) node.textContent = text;
        return node;
    }
    function search() {
        var query = input.value.trim().toLocaleLowerCase();
        results.replaceChildren();
        if (!query) { summary.textContent = '输入关键词搜索当前会话'; return; }
        var all = typeof messages !== 'undefined' && Array.isArray(messages) ? messages : [];
        var matches = all.filter(function (message) {
            return message && message.type !== 'system' && typeof message.text === 'string' && message.text.toLocaleLowerCase().includes(query);
        }).slice().reverse();
        summary.textContent = matches.length ? '找到 ' + matches.length + ' 条消息' + (matches.length > 200 ? '，显示最近 200 条' : '') : '没有找到匹配的消息';
        matches.slice(0, 200).forEach(function (message) {
            var button = make('button', 'chat-find-result'); button.type = 'button';
            var sender = message.sender === 'user' ? ((settings && settings.myName) || '我') : ((settings && settings.partnerName) || '对方');
            var date = new Date(message.timestamp);
            var meta = make('span', 'chat-find-meta', sender + (Number.isFinite(date.getTime()) ? ' · ' + date.toLocaleString('zh-CN') : ''));
            var text = make('span', 'chat-find-text', message.text);
            button.append(meta, text);
            button.addEventListener('click', function () {
                var reference = document.createElement('span'); reference.dataset.replyId = String(message.id);
                overlay.hidden = true;
                var notebook = document.getElementById('notebook-screen');
                if (notebook) notebook.classList.remove('open');
                if (typeof window.scrollToQuotedMessage === 'function') window.scrollToQuotedMessage(reference);
            });
            results.appendChild(button);
        });
    }
    function initialize() {
        var style = document.createElement('style');
        style.textContent = '#chat-find-overlay[hidden]{display:none!important}#chat-find-overlay{position:fixed;inset:0;z-index:50000;background:var(--secondary-bg,#fff);color:var(--text-primary,#111);display:flex;flex-direction:column;padding:max(12px,env(safe-area-inset-top)) 16px max(12px,env(safe-area-inset-bottom));box-sizing:border-box;font-family:-apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif}#chat-find-overlay *{box-sizing:border-box}.chat-find-header{display:flex;gap:12px;align-items:center}.chat-find-close{border:0;background:transparent;color:inherit;font-size:28px;cursor:pointer}.chat-find-input{flex:1;min-width:0;border:1px solid var(--border-color,#ddd);border-radius:20px;background:var(--primary-bg,#f5f5f5);color:var(--text-primary,#111);padding:10px 14px;font:16px inherit}.chat-find-summary{font-size:13px;color:var(--text-secondary,#777);padding:15px 3px}.chat-find-results{flex:1;overflow-y:auto}.chat-find-result{display:flex;flex-direction:column;gap:6px;width:100%;padding:14px 4px;text-align:left;border:0;border-bottom:1px solid var(--border-color,#eee);background:transparent;color:inherit;cursor:pointer}.chat-find-meta{font-size:12px;color:var(--text-secondary,#777)}.chat-find-text{font-size:15px;line-height:1.5;word-break:break-word;white-space:pre-wrap}';
        document.head.appendChild(style);
        overlay = make('section'); overlay.id = 'chat-find-overlay'; overlay.hidden = true; overlay.setAttribute('role', 'dialog'); overlay.setAttribute('aria-label', '搜索聊天记录');
        var header = make('div', 'chat-find-header');
        var close = make('button', 'chat-find-close', '‹'); close.type = 'button'; close.setAttribute('aria-label', '关闭搜索'); close.addEventListener('click', function () { overlay.hidden = true; });
        input = make('input', 'chat-find-input'); input.type = 'search'; input.placeholder = '搜索聊天记录'; input.setAttribute('aria-label', '搜索聊天记录'); input.addEventListener('input', search);
        header.append(close, input); summary = make('div', 'chat-find-summary'); results = make('div', 'chat-find-results');
        overlay.append(header, summary, results); document.body.appendChild(overlay);
        window.openChatSearch = function () { overlay.hidden = false; search(); input.focus(); };
        var entry = make('button'); entry.id = 'chat-search-function'; entry.hidden = true; entry.addEventListener('click', window.openChatSearch); document.body.appendChild(entry);
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initialize); else initialize();
})();
