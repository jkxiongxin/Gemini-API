/**
 * Gemini Cookie Pusher - 弹窗页面逻辑
 * 显示状态、手动触发推送、快捷设置
 */

// DOM元素
let statusDot, statusText, enableSwitch, pushInterval, lastPush, pushStatus;
let serverList, cookiePreview, pushNowBtn, refreshBtn, settingsBtn, toast;

// 当前状态
let currentConfig = null;
let currentCookies = null;
let isPushing = false;

/**
 * 初始化
 */
document.addEventListener('DOMContentLoaded', async () => {
    // 获取DOM元素
    statusDot = document.getElementById('statusDot');
    statusText = document.getElementById('statusText');
    enableSwitch = document.getElementById('enableSwitch');
    pushInterval = document.getElementById('pushInterval');
    lastPush = document.getElementById('lastPush');
    pushStatus = document.getElementById('pushStatus');
    serverList = document.getElementById('serverList');
    cookiePreview = document.getElementById('cookiePreview');
    pushNowBtn = document.getElementById('pushNowBtn');
    refreshBtn = document.getElementById('refreshBtn');
    settingsBtn = document.getElementById('settingsBtn');
    toast = document.getElementById('toast');

    // 绑定事件
    enableSwitch.addEventListener('change', onEnableSwitchChange);
    pushNowBtn.addEventListener('click', onPushNow);
    refreshBtn.addEventListener('click', onRefresh);
    settingsBtn.addEventListener('click', onOpenSettings);

    // 加载数据
    await loadData();
});

/**
 * 加载配置和状态
 */
async function loadData() {
    try {
        // 加载配置
        const result = await chrome.storage.sync.get(['config', 'pushState']);
        currentConfig = result.config || getDefaultConfig();
        const pushState = result.pushState || {};

        // 更新UI - 状态指示器
        updateStatusIndicator(currentConfig.enabled);

        // 更新UI - 开关
        enableSwitch.checked = currentConfig.enabled;

        // 更新UI - 推送间隔
        pushInterval.textContent = `${currentConfig.pushInterval}秒`;

        // 更新UI - 上次推送时间
        if (pushState.lastPushTime) {
            lastPush.textContent = formatTime(pushState.lastPushTime);
        } else {
            lastPush.textContent = '从未';
        }

        // 更新UI - 推送状态
        updatePushStatus(pushState.lastPushResult);

        // 更新UI - 服务器列表
        renderServerList(currentConfig.servers, pushState.serverResults || {});

        // 加载Cookie预览
        await loadCookiePreview();

    } catch (error) {
        console.error('加载数据失败:', error);
        showToast('加载失败', 'error');
    }
}

/**
 * 获取默认配置
 */
function getDefaultConfig() {
    return {
        enabled: true,
        pushInterval: 60,
        servers: [],
        accounts: [],
        retry: { maxRetries: 3, retryDelay: 5 }
    };
}

/**
 * 更新状态指示器
 */
function updateStatusIndicator(enabled) {
    if (enabled) {
        statusDot.className = 'status-dot enabled';
        statusText.textContent = '运行中';
    } else {
        statusDot.className = 'status-dot disabled';
        statusText.textContent = '已停止';
    }
}

/**
 * 更新推送状态显示
 */
function updatePushStatus(result) {
    if (!result) {
        pushStatus.textContent = '等待推送';
        pushStatus.className = 'info-value pending';
    } else if (result === 'success') {
        pushStatus.textContent = '成功';
        pushStatus.className = 'info-value success';
    } else {
        pushStatus.textContent = '失败';
        pushStatus.className = 'info-value error';
    }
}

/**
 * 渲染服务器列表
 */
function renderServerList(servers, results) {
    if (!servers || servers.length === 0) {
        serverList.innerHTML = `
            <div class="server-item">
                <span class="server-status pending"></span>
                <span class="server-name" style="color: #999;">未配置服务器</span>
            </div>
        `;
        return;
    }

    serverList.innerHTML = servers
        .filter(s => s.enabled)
        .map(server => {
            const result = results[server.id];
            let statusClass = 'pending';
            if (result === 'success') statusClass = 'ok';
            else if (result === 'error') statusClass = 'error';

            return `
                <div class="server-item">
                    <span class="server-status ${statusClass}"></span>
                    <span class="server-name" title="${escapeHtml(server.url)}">${escapeHtml(server.name)}</span>
                </div>
            `;
        }).join('');
}

/**
 * 加载Cookie预览
 */
async function loadCookiePreview() {
    try {
        // 从多个域名获取Cookie（关键Cookie在.google.com下）
        const [geminiCookies, googleCookies] = await Promise.all([
            chrome.cookies.getAll({ domain: 'gemini.google.com' }),
            chrome.cookies.getAll({ domain: '.google.com' })
        ]);
        
        // 合并Cookie
        const cookieMap = {};
        googleCookies.forEach(c => {
            cookieMap[c.name] = c.value;
        });
        geminiCookies.forEach(c => {
            cookieMap[c.name] = c.value;
        });
        
        const totalCookies = Object.keys(cookieMap).length;
        
        if (totalCookies === 0) {
            cookiePreview.textContent = '未检测到Cookie，请先访问 gemini.google.com 并登录';
            cookiePreview.className = 'cookie-preview empty';
            currentCookies = null;
            return;
        }

        currentCookies = cookieMap;

        // 显示关键Cookie（脱敏）
        const keyNames = ['__Secure-1PSID', '__Secure-1PSIDTS', 'NID'];
        const preview = keyNames
            .filter(name => cookieMap[name])
            .map(name => {
                const value = cookieMap[name];
                const masked = value.length > 20 
                    ? value.substring(0, 10) + '...' + value.substring(value.length - 10)
                    : value;
                return `${name}: ${masked}`;
            })
            .join('\n');

        if (preview) {
            cookiePreview.textContent = preview;
            cookiePreview.className = 'cookie-preview';
        } else {
            cookiePreview.textContent = '未找到关键Cookie（__Secure-1PSID等），请确保已登录Google账号';
            cookiePreview.className = 'cookie-preview empty';
        }

    } catch (error) {
        console.error('加载Cookie失败:', error);
        cookiePreview.textContent = '加载Cookie失败: ' + error.message;
        cookiePreview.className = 'cookie-preview empty';
    }
}

/**
 * 开关切换事件
 */
async function onEnableSwitchChange(e) {
    const enabled = e.target.checked;
    
    try {
        // 更新配置
        currentConfig.enabled = enabled;
        await chrome.storage.sync.set({ config: currentConfig });

        // 更新状态指示器
        updateStatusIndicator(enabled);

        // 通知background
        try {
            await chrome.runtime.sendMessage({ type: 'CONFIG_UPDATED', config: currentConfig });
        } catch (err) {
            // background可能未运行
        }

        showToast(enabled ? '推送已启用' : '推送已停止', 'success');
    } catch (error) {
        console.error('切换开关失败:', error);
        showToast('操作失败', 'error');
        // 回滚开关状态
        enableSwitch.checked = !enabled;
    }
}

/**
 * 立即推送
 */
async function onPushNow() {
    if (isPushing) return;

    if (!currentCookies || !currentCookies['__Secure-1PSID']) {
        showToast('未检测到有效Cookie', 'error');
        return;
    }

    if (!currentConfig.servers || currentConfig.servers.filter(s => s.enabled).length === 0) {
        showToast('未配置目标服务器', 'error');
        return;
    }

    isPushing = true;
    pushNowBtn.disabled = true;
    pushNowBtn.innerHTML = '<span class="loading"></span> 推送中...';

    try {
        // 发送消息给background执行推送
        const response = await chrome.runtime.sendMessage({ 
            type: 'PUSH_NOW',
            cookies: currentCookies
        });

        if (response && response.success) {
            showToast('推送成功', 'success');
            // 刷新状态
            await loadData();
        } else {
            showToast('推送失败: ' + (response?.error || '未知错误'), 'error');
        }
    } catch (error) {
        console.error('推送失败:', error);
        showToast('推送失败: ' + error.message, 'error');
    } finally {
        isPushing = false;
        pushNowBtn.disabled = false;
        pushNowBtn.innerHTML = '🚀 立即推送';
    }
}

/**
 * 刷新Cookie
 */
async function onRefresh() {
    refreshBtn.disabled = true;
    refreshBtn.innerHTML = '<span class="loading"></span> 刷新中...';

    await loadCookiePreview();

    refreshBtn.disabled = false;
    refreshBtn.innerHTML = '🔄 刷新Cookie';
    showToast('Cookie已刷新', 'success');
}

/**
 * 打开设置页面
 */
function onOpenSettings() {
    chrome.runtime.openOptionsPage();
}

/**
 * 显示Toast
 */
function showToast(message, type = 'info') {
    toast.textContent = message;
    toast.className = `toast show ${type}`;
    
    setTimeout(() => {
        toast.classList.remove('show');
    }, 2500);
}

/**
 * 格式化时间
 */
function formatTime(timestamp) {
    if (!timestamp) return '-';
    const date = new Date(timestamp);
    const now = new Date();
    const diff = now - date;

    if (diff < 60000) {
        return '刚刚';
    } else if (diff < 3600000) {
        return Math.floor(diff / 60000) + '分钟前';
    } else if (diff < 86400000) {
        return Math.floor(diff / 3600000) + '小时前';
    } else {
        return date.toLocaleString('zh-CN');
    }
}

/**
 * HTML转义
 */
function escapeHtml(text) {
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
}
