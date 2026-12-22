(function () {
    'use strict';

    var screen, posts = [], profile = {}, storageSession = null, activePost = null, replyTimer = null;
    var writeChain = Promise.resolve();
    var loaded = false;
    var postSticker = null, commentSticker = null, stickerTarget = null, pickerStickers = [], feedFilter = 'all';

    function escapeText(value) {
        return String(value == null ? '' : value).replace(/[&<>"']/g, function (char) {
            return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char];
        });
    }
    function id() { return Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10); }
    function time(value) {
        var date = new Date(value);
        return Number.isNaN(date.getTime()) ? '' : date.toLocaleString('zh-CN', { year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
    }
    function currentSession() { return typeof SESSION_ID !== 'undefined' ? SESSION_ID : null; }
    function key(session, name) { return APP_PREFIX + session + '_' + name; }
    function notify(message, kind) { if (typeof showNotification === 'function') showNotification(message, kind || 'info'); }
    function myName() { return (typeof settings !== 'undefined' && settings.myName) || '我'; }
    function partnerName() { return (typeof settings !== 'undefined' && settings.partnerName) || '对方'; }
    function avatar(isMe) {
        var node = document.querySelector(isMe ? '#my-avatar img' : '#partner-avatar img');
        return node && node.src ? '<img src="' + escapeText(node.src) + '" alt="">' : '<span aria-hidden="true">' + escapeText((isMe ? myName() : partnerName()).charAt(0)) + '</span>';
    }
    function persist(name, data) {
        var session = storageSession;
        var snapshot = JSON.parse(JSON.stringify(data));
        var operation = writeChain.catch(function () {}).then(function () { return localforage.setItem(key(session, name), snapshot); });
        writeChain = operation.catch(function (error) { console.error('[notebook] 保存失败', error); notify('记事本保存失败，请检查存储空间', 'error'); });
        return operation;
    }
    function replyPool() {
        var disabled = new Set();
        try { disabled = new Set(JSON.parse(localStorage.getItem('disabledReplyItems') || '[]')); } catch (error) {}
        var disabledGroups = new Set();
        (window.customReplyGroups || []).forEach(function (group) {
            if (group.disabled && Array.isArray(group.items)) group.items.forEach(function (item) { disabledGroups.add(item); });
        });
        return (typeof customReplies !== 'undefined' && Array.isArray(customReplies) ? customReplies : [])
            .filter(function (item) { return typeof item === 'string' && item.trim() && !disabled.has(item) && !disabledGroups.has(item); });
    }
    function stickers(isPartner) {
        var partner = typeof stickerLibrary !== 'undefined' && Array.isArray(stickerLibrary) ? stickerLibrary : [];
        var mine = typeof myStickerLibrary !== 'undefined' && Array.isArray(myStickerLibrary) ? myStickerLibrary : [];
        var disabled = new Set();
        try { disabled = new Set(JSON.parse(localStorage.getItem('disabledStickerItems') || '[]')); } catch (error) {}
        return (isPartner ? partner : mine.concat(partner)).filter(function (src) {
            return typeof src === 'string' && /^(data:image\/|https?:\/\/|blob:)/i.test(src) && (!isPartner || !disabled.has(src));
        });
    }
    function stickerHtml(src) {
        return typeof src === 'string' && /^(data:image\/|https?:\/\/|blob:)/i.test(src)
            ? '<img class="nb-sticker" src="' + escapeText(src) + '" alt="表情包">' : '';
    }
    function syncPartnerPosts() {
        if (!loaded || currentSession() !== storageSession || typeof moodData === 'undefined') return;
        var changed = false;
        Object.keys(moodData || {}).forEach(function (date) {
            var day = moodData[date];
            if (!day || (!day.partner && !day.partnerNote)) return;
            var mood = typeof getAllMoodOptions === 'function' ? getAllMoodOptions().find(function (item) { return item.key === day.partner; }) : null;
            var existing = posts.find(function (post) { return post.sourceMoodDate === date; });
            if (existing && (existing.moodFormatted || !mood)) return;
            var content = existing ? existing.text : (day.partnerNote || '');
            if (mood) {
                if (String(content).trim() === (mood.kaomoji + ' ' + mood.label).trim()) content = '';
                var parts = String(content || '').split(/[\u3000\n]+/).map(function (part) { return part.trim(); }).filter(Boolean);
                parts.splice(Math.floor(Math.random() * (parts.length + 1)), 0, mood.label);
                content = parts.join('，');
            }
            if (!content) return;
            if (existing) {
                existing.text = content;
                existing.moodFormatted = true;
                changed = true;
                return;
            }
            var created = new Date(date + 'T12:00:00').getTime();
            if (!Number.isFinite(created)) return;
            posts.push({ id: id(), sender: 'partner', sourceMoodDate: date, text: content, moodFormatted: !!mood, createdAt: created, comments: [] });
            changed = true;
        });
        if (changed) persist('notebookPosts', posts).then(render).catch(function () {});
    }
    function openStickerPicker(target) {
        stickerTarget = target;
        pickerStickers = stickers(false);
        var picker = screen.querySelector('#nb-sticker-picker');
        var grid = picker.querySelector('.nb-sticker-grid');
        grid.innerHTML = pickerStickers.length ? pickerStickers.map(function (src, index) {
            return '<button type="button" data-action="choose-sticker" data-index="' + index + '" aria-label="选择表情包 ' + (index + 1) + '"><img src="' + escapeText(src) + '" alt=""></button>';
        }).join('') : '<div class="nb-empty">表情库是空的，请先在聊天中添加表情包</div>';
        picker.hidden = false;
    }
    function updateStickerPreview() {
        ['post', 'comment'].forEach(function (target) {
            var src = target === 'post' ? postSticker : commentSticker;
            screen.querySelector('#nb-' + target + '-sticker-preview').innerHTML = src
                ? '<img src="' + escapeText(src) + '" alt="已选择的表情包"><button type="button" data-action="remove-sticker" data-target="' + target + '">移除</button>' : '';
        });
    }
    function scheduleReplies(post) {
        if (!replyPool().length && !stickers(true).length) return false;
        post.pendingReplyAt = Date.now() + 60000;
        armReplyTimer();
        return true;
    }
    function armReplyTimer() {
        clearTimeout(replyTimer);
        if (!loaded || currentSession() !== storageSession) return;
        var due = posts.filter(function (post) { return Number.isFinite(post.pendingReplyAt); }).map(function (post) { return post.pendingReplyAt; });
        if (!due.length) return;
        var session = storageSession;
        replyTimer = setTimeout(function () {
            if (currentSession() !== session || storageSession !== session) return;
            var pool = replyPool(), stickerPool = stickers(true), changed = false;
            posts.forEach(function (post) {
                if (!post.pendingReplyAt || post.pendingReplyAt > Date.now()) return;
                if (!pool.length && !stickerPool.length) return;
                delete post.pendingReplyAt;
                if (Math.random() < 0.2) { changed = true; return; }
                var count = Math.min(pool.length, 1 + Math.floor(Math.random() * 3));
                var remaining = pool.slice();
                for (var index = 0; index < count; index++) {
                    var selected = Math.floor(Math.random() * remaining.length);
                    var comment = { id: id(), sender: 'partner', text: remaining.splice(selected, 1)[0], createdAt: Date.now() };
                    var chance = typeof settings !== 'undefined' && Number.isFinite(Number(settings.stickerSendChance)) ? Math.max(0, Math.min(1, Number(settings.stickerSendChance))) : 0.2;
                    if (stickerPool.length && Math.random() < chance) comment.image = stickerPool[Math.floor(Math.random() * stickerPool.length)];
                    post.comments.push(comment);
                }
                if (!count && stickerPool.length) post.comments.push({ id: id(), sender: 'partner', text: '', image: stickerPool[Math.floor(Math.random() * stickerPool.length)], createdAt: Date.now() });
                changed = true;
            });
            if (changed) persist('notebookPosts', posts).then(function () { render(); }).catch(function () {});
            if (pool.length || stickerPool.length) armReplyTimer();
        }, Math.max(0, Math.min.apply(null, due) - Date.now()));
    }
    function icon(name) {
        var paths = {
            comment: '<path d="M21 11.5a8.5 8.5 0 0 1-8.5 8.5H8l-4 2v-4.4A8.5 8.5 0 1 1 21 11.5Z"/>',
            repost: '<path d="M4 8V4l-3 3 3 3V8h13a3 3 0 0 1 3 3v1M20 16v4l3-3-3-3v2H7a3 3 0 0 1-3-3v-1"/>',
            heart: '<path d="M20.8 4.8a5.5 5.5 0 0 0-7.8 0l-1 1-1-1a5.5 5.5 0 0 0-7.8 7.8L12 21l8.8-8.4a5.5 5.5 0 0 0 0-7.8Z"/>',
            bookmark: '<path d="M5 21V4a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v17l-7-4-7 4Z"/>',
            share: '<path d="M12 16V3m-5 5 5-5 5 5M4 14v5a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-5"/>'
            ,home: '<path d="m3 11 9-8 9 8v9a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1z"/>'
            ,search: '<circle cx="10.5" cy="10.5" r="7.5"/><path d="m16 16 5 5"/>'
            ,image: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="9" r="1.5"/><path d="m4 18 5-5 3 3 3-4 5 6"/>'
            ,bell: '<path d="M5 17h14l-2-3V9a5 5 0 0 0-10 0v5zM10 20a2 2 0 0 0 4 0"/>'
            ,list: '<rect x="3" y="3" width="18" height="18" rx="3"/><path d="M7 8h10M7 12h10"/>'
        };
        return '<svg class="nb-icon" width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (paths[name] || '') + '</svg>';
    }
    function postHtml(post, detail) {
        var isMe = post.sender !== 'partner';
        var handle = isMe ? escapeText(profile.handle || '@me') : '<button type="button" class="nb-action nb-handle-button" data-action="edit-partner-handle">' + escapeText(profile.partnerHandle || '@ta') + '</button>';
        var name = escapeText(isMe ? (profile.name || myName()) : partnerName());
        var date = escapeText(post.sourceMoodDate || time(post.createdAt));
        if (detail) {
            return '<article class="nb-detail-post"><div class="nb-detail-author"><div class="nb-avatar">' + avatar(isMe) + '</div><div class="nb-detail-identity"><div class="nb-post-name">' + name + '</div><div class="nb-post-meta">' + handle + '</div></div><span class="nb-x-logo" aria-label="X 风格">𝕏.com</span></div>' +
                (post.text ? '<div class="nb-detail-text">' + escapeText(post.text) + '</div>' : '') + stickerHtml(post.image) +
                '<div class="nb-detail-date">' + date + '</div><div class="nb-detail-actions">' +
                '<button class="nb-icon-action" data-action="focus-comment" aria-label="评论">' + icon('comment') + '<span>' + post.comments.length + '</span></button>' +
                '<button class="nb-icon-action' + (post.reposted ? ' selected' : '') + '" data-action="toggle-repost" aria-label="标记转发" aria-pressed="' + !!post.reposted + '">' + icon('repost') + '</button>' +
                '<button class="nb-icon-action' + (post.liked ? ' liked' : '') + '" data-action="toggle-like" aria-label="喜欢" aria-pressed="' + !!post.liked + '">' + icon('heart') + '</button>' +
                '<button class="nb-icon-action' + (post.bookmarked ? ' selected' : '') + '" data-action="toggle-bookmark" aria-label="收藏" aria-pressed="' + !!post.bookmarked + '">' + icon('bookmark') + '</button>' +
                '<button class="nb-icon-action" data-action="share-post" aria-label="分享">' + icon('share') + '</button></div></article>';
        }
        return '<article class="nb-post"><div class="nb-avatar">' + avatar(isMe) + '</div><div class="nb-post-body">' +
            '<div class="nb-post-head"><span class="nb-post-name">' + name + '</span>' + (isMe ? '<span class="nb-post-meta">' + handle + '</span>' : handle) + '<span class="nb-post-meta"> · ' + date + '</span></div>' +
            (post.text ? '<div class="nb-post-text">' + escapeText(post.text) + '</div>' : '') + stickerHtml(post.image) + '<div class="nb-post-actions">' +
            '<button class="nb-action nb-feed-comment" data-action="open-post" data-id="' + escapeText(post.id) + '">' + icon('comment') + ' ' + post.comments.length + '</button>' +
            (isMe ? '<button class="nb-action" data-action="delete-post" data-id="' + escapeText(post.id) + '">删除</button>' : '') + '</div></div></article>';
    }
    function render() {
        if (!screen || !loaded) return;
        screen.querySelector('.nb-name').textContent = profile.name || myName();
        screen.querySelector('.nb-handle').textContent = profile.handle || '@me';
        screen.querySelector('.nb-bio').textContent = profile.bio || '记录生活里的点点滴滴';
        screen.querySelector('.nb-location-text').textContent = profile.location || '追星号热恋中';
        screen.querySelector('.nb-joined-text').textContent = profile.joined || '2025年2月 加入';
        screen.querySelector('.nb-work-text').textContent = profile.work || '工作经历';
        screen.querySelector('.nb-profile-avatar').innerHTML = avatar(true);
        screen.querySelector('.nb-banner').style.backgroundImage = profile.cover ? 'url("' + String(profile.cover).replace(/["\\\n\r]/g, '') + '")' : '';
        var filteredPosts = posts.filter(function (post) {
            if (feedFilter === 'comments') return post.comments.length > 0;
            if (feedFilter === 'reposts') return !!post.reposted;
            if (feedFilter === 'media') return !!post.image;
            return true;
        });
        screen.querySelectorAll('[data-filter]').forEach(function (button) { button.classList.toggle('active', button.dataset.filter === feedFilter); });
        screen.querySelector('.nb-feed').innerHTML = filteredPosts.length ? filteredPosts.slice().sort(function (a, b) { return b.createdAt - a.createdAt; }).map(function (post) { return postHtml(post, false); }).join('') : '<div class="nb-empty">' + (feedFilter === 'all' ? '还没有帖子<br>点右下角的 + 写下第一条记录' : '这里还没有内容') + '</div>';
        var post = posts.find(function (item) { return item.id === activePost; });
        if (!post) { screen.querySelector('#nb-detail').hidden = true; activePost = null; return; }
        var comments = post.comments.map(function (comment) {
            var isMe = comment.sender === 'user';
            return '<article class="nb-comment"><div class="nb-avatar">' + avatar(isMe) + '</div><div class="nb-post-body"><div class="nb-post-head"><span class="nb-post-name">' + escapeText(isMe ? (profile.name || myName()) : partnerName()) + '</span><span class="nb-post-meta">' + escapeText(isMe ? (profile.handle || '@me') : (profile.partnerHandle || '@ta')) + ' · ' + escapeText(time(comment.createdAt)) + '</span></div>' + (comment.text ? '<div class="nb-comment-text">' + escapeText(comment.text) + '</div>' : '') + stickerHtml(comment.image) + '</div></article>';
        }).join('');
        screen.querySelector('#nb-detail-content').innerHTML = postHtml(post, true) + '<div class="nb-reply-hint"><svg class="nb-icon" width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 7-2.6M12 14v3"/></svg><span>你可以回复此帖子。</span></div>' + (comments || '<div class="nb-empty">还没有评论</div>');
    }
    function open() {
        var session = currentSession();
        if (!session || typeof localforage === 'undefined') { notify('数据尚未加载完成，请稍后再试', 'error'); return; }
        clearTimeout(replyTimer);
        loaded = false;
        screen.classList.add('open');
        screen.querySelector('.nb-feed').innerHTML = '<div class="nb-empty">正在读取记事本…</div>';
        writeChain.catch(function () {}).then(function () {
            return Promise.all([localforage.getItem(key(session, 'notebookPosts')), localforage.getItem(key(session, 'notebookProfile'))]);
        }).then(function (values) {
            if (currentSession() !== session) return;
            if (values[0] != null && !Array.isArray(values[0])) throw new Error('记事本数据格式异常');
            posts = (values[0] || []).map(function (post) { return Object.assign({}, post, { comments: Array.isArray(post.comments) ? post.comments : [] }); });
            profile = values[1] && typeof values[1] === 'object' ? values[1] : {};
            storageSession = session; activePost = null; loaded = true;
            syncPartnerPosts(); render(); armReplyTimer();
        }).catch(function (error) { console.error('[notebook] 读取失败', error); screen.querySelector('.nb-feed').textContent = '读取失败，请关闭后重试；原记录没有被覆盖。'; });
    }
    function init() {
        screen = document.createElement('section');
        screen.id = 'notebook-screen';
        screen.setAttribute('aria-label', '记事本');
        screen.innerHTML = '<div class="nb-scroll"><div class="nb-banner"><button type="button" class="nb-back" data-action="close" aria-label="返回">‹</button><button type="button" class="nb-cover-edit" data-action="open-chat-search" aria-label="搜索聊天">' + icon('search') + '</button><input id="nb-cover-file" type="file" accept="image/*" hidden></div>' +
            '<div class="nb-profile"><div class="nb-profile-top"><div class="nb-avatar nb-profile-avatar"></div><button class="nb-profile-edit" data-action="cover">更换封面</button></div><div class="nb-name"></div><div class="nb-handle"></div><button type="button" class="nb-bio" data-action="edit-bio" aria-label="修改简介"></button><div class="nb-profile-meta"><button type="button" class="nb-meta-item" data-action="edit-location" aria-label="修改地点"><svg width="17" height="17" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 10c0 5-8 11-8 11S4 15 4 10a8 8 0 1 1 16 0Z"/><circle cx="12" cy="10" r="2.7"/></svg><span class="nb-location-text"></span></button><button type="button" class="nb-meta-item" data-action="edit-joined" aria-label="修改加入日期"><svg width="17" height="17" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4M17 3v4M3 9h18"/></svg><span class="nb-joined-text"></span><span aria-hidden="true">›</span></button><button type="button" class="nb-meta-item nb-work" data-action="edit-work" aria-label="修改工作经历"><span aria-hidden="true">＋</span><span class="nb-work-text"></span></button></div><button class="nb-profile-edit nb-profile-edit-wide" data-action="edit-profile">编辑个人资料</button></div><div class="nb-tabs"><button class="nb-tab" data-action="filter" data-filter="all">' + icon('list') + ' 帖子</button><button class="nb-tab" data-action="filter" data-filter="comments" aria-label="有评论的帖子">' + icon('comment') + '</button><button class="nb-tab" data-action="filter" data-filter="reposts" aria-label="已标记转发">' + icon('repost') + '</button><button class="nb-tab" data-action="filter" data-filter="media" aria-label="带图片的帖子">' + icon('image') + '</button></div><div class="nb-feed"></div></div>' +
            '<nav class="nb-bottom-nav" aria-label="记事本导航"><button data-action="nav-home" aria-label="帖子主页">' + icon('home') + '</button><button data-action="open-chat-search" aria-label="搜索聊天">' + icon('search') + '</button><button data-action="filter" data-filter="reposts" aria-label="已标记转发">' + icon('repost') + '</button><button data-action="filter" data-filter="comments" aria-label="查看评论">' + icon('bell') + '</button><button data-action="nav-home" aria-label="个人主页">' + icon('comment') + '</button></nav>' +
            '<button type="button" class="nb-compose-fab" data-action="compose" aria-label="发布帖子">＋</button>' +
            '<div class="nb-sheet" id="nb-compose" hidden><div class="nb-sheet-header"><button type="button" data-action="close-sheet" aria-label="返回">‹</button><span>发布帖子</span></div><form class="nb-form" id="nb-post-form"><textarea name="text" maxlength="5000" placeholder="有什么想记录的？"></textarea><div id="nb-post-sticker-preview" class="nb-sticker-preview"></div><button type="button" class="nb-sticker-button" data-action="pick-post-sticker" aria-label="选择表情包">☺ 表情包</button><button class="nb-primary" type="submit">发布</button></form></div>' +
            '<div class="nb-sheet" id="nb-detail" hidden><div class="nb-sheet-header nb-detail-header"><button type="button" data-action="close-detail" aria-label="返回">‹</button><span>帖子</span><span aria-hidden="true">•••</span></div><div class="nb-sheet-content" id="nb-detail-content"></div><div id="nb-comment-sticker-preview" class="nb-sticker-preview"></div><form class="nb-comment-form" id="nb-comment-form"><input name="text" maxlength="2000" placeholder="添加回复"><button type="button" class="nb-sticker-button" data-action="pick-comment-sticker" aria-label="选择表情包">☺</button><button class="nb-primary" type="submit">回复</button></form></div>' +
            '<div class="nb-sheet" id="nb-profile-editor" hidden><div class="nb-sheet-header"><button type="button" data-action="close-sheet" aria-label="返回">‹</button><span>编辑个人资料</span></div><form class="nb-form" id="nb-profile-form"><label>昵称<input name="name" maxlength="40"></label><label>用户名<input name="handle" maxlength="40" placeholder="@me"></label><label>简介<textarea name="bio" maxlength="500"></textarea></label><button class="nb-primary" type="submit">保存</button></form></div>' +
            '<div class="nb-sticker-picker" id="nb-sticker-picker" hidden><div class="nb-sheet-header"><button type="button" data-action="close-sticker-picker" aria-label="返回">‹</button><span>选择表情包</span></div><div class="nb-sticker-grid"></div></div>';
        document.body.appendChild(screen);
        var entry = document.createElement('button'); entry.id = 'notebook-function'; entry.hidden = true; entry.addEventListener('click', open); document.body.appendChild(entry);
        screen.addEventListener('click', function (event) {
            var button = event.target.closest('[data-action]'); if (!button) return;
            var action = button.dataset.action;
            if (action === 'close') { screen.classList.remove('open'); screen.querySelectorAll('.nb-sheet').forEach(function (sheet) { sheet.hidden = true; }); screen.querySelector('#nb-sticker-picker').hidden = true; postSticker = null; commentSticker = null; updateStickerPreview(); return; }
            if (action === 'close-sheet') { button.closest('.nb-sheet').hidden = true; return; }
            if (action === 'close-detail') { activePost = null; commentSticker = null; updateStickerPreview(); screen.querySelector('#nb-detail').hidden = true; return; }
            if (action === 'close-sticker-picker') { screen.querySelector('#nb-sticker-picker').hidden = true; return; }
            if (!loaded || currentSession() !== storageSession) return;
            if (action === 'open-chat-search') { if (typeof window.openChatSearch === 'function') window.openChatSearch(); return; }
            if (action === 'filter' || action === 'nav-home') { feedFilter = action === 'nav-home' ? 'all' : button.dataset.filter; render(); if (action === 'nav-home') screen.querySelector('.nb-scroll').scrollTop = 0; return; }
            if (action === 'focus-comment') { screen.querySelector('#nb-comment-form input').focus(); return; }
            if (action === 'toggle-like' || action === 'toggle-bookmark' || action === 'toggle-repost') {
                var currentPost = posts.find(function (item) { return item.id === activePost; });
                if (!currentPost) return;
                var property = action === 'toggle-like' ? 'liked' : action === 'toggle-bookmark' ? 'bookmarked' : 'reposted';
                currentPost[property] = !currentPost[property];
                persist('notebookPosts', posts).then(render).catch(function () {});
                return;
            }
            if (action === 'share-post') {
                var sharePost = posts.find(function (item) { return item.id === activePost; });
                if (!sharePost) return;
                if (navigator.share) navigator.share({ text: sharePost.text || '表情帖子' }).catch(function () {});
                else if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(sharePost.text || '').then(function () { notify('帖子文字已复制'); }).catch(function () { notify('无法复制，请手动选择文字', 'error'); });
                else notify('当前浏览器不支持分享，请手动选择文字');
                return;
            }
            if (action === 'edit-bio' || action === 'edit-location' || action === 'edit-joined' || action === 'edit-work') {
                var field = action === 'edit-bio' ? 'bio' : action === 'edit-location' ? 'location' : action === 'edit-joined' ? 'joined' : 'work';
                var fallback = field === 'bio' ? '' : field === 'location' ? '追星号热恋中' : field === 'joined' ? '2025年2月 加入' : '';
                var label = field === 'bio' ? '修改简介' : field === 'location' ? '修改地点' : field === 'joined' ? '修改加入日期' : '修改工作经历';
                var value = prompt(label, profile[field] || fallback);
                if (value === null) return;
                profile[field] = value.trim();
                persist('notebookProfile', profile).then(render).catch(function () {});
                return;
            }
            if (action === 'edit-partner-handle') {
                var handle = prompt('修改对方用户名', profile.partnerHandle || '@ta');
                if (handle === null) return;
                handle = handle.trim();
                if (!handle) { notify('用户名不能为空', 'error'); return; }
                profile.partnerHandle = handle.charAt(0) === '@' ? handle : '@' + handle;
                persist('notebookProfile', profile).then(render).catch(function () {});
                return;
            }
            if (action === 'pick-post-sticker' || action === 'pick-comment-sticker') { openStickerPicker(action === 'pick-post-sticker' ? 'post' : 'comment'); return; }
            if (action === 'choose-sticker') {
                var picked = pickerStickers[Number(button.dataset.index)];
                if (stickerTarget === 'post') postSticker = picked; else commentSticker = picked;
                updateStickerPreview(); screen.querySelector('#nb-sticker-picker').hidden = true; return;
            }
            if (action === 'remove-sticker') {
                if (button.dataset.target === 'post') postSticker = null; else commentSticker = null;
                updateStickerPreview(); return;
            }
            if (action === 'compose') { screen.querySelector('#nb-compose').hidden = false; return; }
            if (action === 'open-post') { activePost = button.dataset.id; render(); screen.querySelector('#nb-detail').hidden = false; return; }
            if (action === 'edit-profile') {
                var form = screen.querySelector('#nb-profile-form'); form.elements.name.value = profile.name || myName(); form.elements.handle.value = profile.handle || '@me'; form.elements.bio.value = profile.bio || '';
                screen.querySelector('#nb-profile-editor').hidden = false; return;
            }
            if (action === 'cover') { screen.querySelector('#nb-cover-file').click(); return; }
            if (action === 'delete-post' && confirm('确定删除这条帖子及其评论吗？')) {
                posts = posts.filter(function (post) { return post.id !== button.dataset.id; });
                persist('notebookPosts', posts).then(function () { render(); armReplyTimer(); }).catch(function () {});
            }
        });
        screen.querySelector('#nb-post-form').addEventListener('submit', function (event) {
            event.preventDefault(); if (!loaded || currentSession() !== storageSession) return;
            var form = event.currentTarget, text = form.elements.text.value.trim(); if (!text && !postSticker) return;
            var post = { id: id(), text: text, image: postSticker, createdAt: Date.now(), comments: [] };
            posts.push(post); var scheduled = scheduleReplies(post);
            persist('notebookPosts', posts).then(function () { form.reset(); postSticker = null; updateStickerPreview(); screen.querySelector('#nb-compose').hidden = true; render(); if (!scheduled) notify('帖子已发布；回复库为空或已停用，暂时无法生成评论'); }).catch(function () {});
        });
        screen.querySelector('#nb-comment-form').addEventListener('submit', function (event) {
            event.preventDefault(); if (!loaded || currentSession() !== storageSession) return;
            var form = event.currentTarget, text = form.elements.text.value.trim();
            var post = posts.find(function (item) { return item.id === activePost; }); if (!post || (!text && !commentSticker)) return;
            post.comments.push({ id: id(), sender: 'user', text: text, image: commentSticker, createdAt: Date.now() });
            var scheduled = post.pendingReplyAt || scheduleReplies(post);
            persist('notebookPosts', posts).then(function () { form.reset(); commentSticker = null; updateStickerPreview(); render(); if (!scheduled) notify('回复已保存；回复库为空或已停用'); }).catch(function () {});
        });
        screen.querySelector('#nb-profile-form').addEventListener('submit', function (event) {
            event.preventDefault(); if (!loaded || currentSession() !== storageSession) return;
            var form = event.currentTarget;
            profile.name = form.elements.name.value.trim(); profile.handle = form.elements.handle.value.trim(); profile.bio = form.elements.bio.value.trim();
            persist('notebookProfile', profile).then(function () { screen.querySelector('#nb-profile-editor').hidden = true; render(); }).catch(function () {});
        });
        screen.querySelector('#nb-cover-file').addEventListener('change', function (event) {
            var file = event.target.files[0]; event.target.value = ''; if (!file || !loaded || currentSession() !== storageSession) return;
            if (!file.type.startsWith('image/') || file.size > 5 * 1024 * 1024) { notify('请选择 5MB 以内的图片', 'error'); return; }
            var session = storageSession, reader = new FileReader();
            reader.onload = function () { if (storageSession !== session || currentSession() !== session) return; profile.cover = reader.result; persist('notebookProfile', profile).then(render).catch(function () {}); };
            reader.onerror = function () { notify('封面读取失败，请重试', 'error'); };
            reader.readAsDataURL(file);
        });
        window.addEventListener('mood-data-updated', syncPartnerPosts);
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
