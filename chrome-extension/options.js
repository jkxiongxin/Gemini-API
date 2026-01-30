/**
 * Gemini Cookie Pusher - 配置页面逻辑
 * 管理服务器、账户、推送设置、页面刷新等配置
 */

// 默认配置
const DEFAULT_CONFIG = {
    enabled: true,
    pushInterval: 60,
    // 页面刷新配置
    refreshEnabled: true,
    refreshInterval: 300,
    servers: [
        {
            id: 'default',
            name: '本地服务',
            url: 'http://127.0.0.1:8003/v1/cookies',
            enabled: true
        }
    ],
    accounts: [
        {
            id: 'default',
            name: '默认账户',
            enabled: true,
            lastPush: null
        }
    ],
    retry: {
        maxRetries: 3,
        retryDelay: 5
    }
};

// 当前配置
let currentConfig = { ...DEFAULT_CONFIG };

/**
 * 初始化页面
 */
document.addEventListener('DOMContentLoaded', async () => {
    await loadConfig();
    renderUI();
    bindEventListeners();
});

/**
 * 绑定所有事件监听器
 */
function bindEventListeners() {
    // 服务器相关按钮
    document.getElementById('showServerFormBtn').addEventListener('click', toggleServerForm);
    document.getElementById('cancelServerBtn').addEventListener('click', toggleServerForm);
    document.getElementById('addServerBtn').addEventListener('click', addServer);
    
    // 账户相关按钮
    document.getElementById('showAccountFormBtn').addEventListener('click', toggleAccountForm);
    document.getElementById('cancelAccountBtn').addEventListener('click', toggleAccountForm);
    document.getElementById('addAccountBtn').addEventListener('click', addAccount);
    
    // 保存和重置按钮
    document.getElementById('saveConfigBtn').addEventListener('click', saveConfig);
    document.getElementById('resetConfigBtn').addEventListener('click', resetConfig);
    
    // 刷新页面按钮
    document.getElementById('refreshNowBtn').addEventListener('click', refreshNow);
    
    // 使用事件委托处理动态生成的按钮
    document.getElementById('serverList').addEventListener('click', handleServerListClick);
    document.getElementById('accountList').addEventListener('click', handleAccountListClick);
}

/**
 * 立即刷新所有Gemini页面
 */
async function refreshNow() {
    const btn = document.getElementById('refreshNowBtn');
    const info = document.getElementById('lastRefreshInfo');
    
    btn.disabled = true;
    btn.textContent = '🔄 刷新中...';
    
    try {
        const response = await chrome.runtime.sendMessage({ type: 'REFRESH_NOW' });
        if (response && response.success) {
            info.textContent = `已刷新 ${response.count} 个页面`;
            info.style.color = '#1e8e3e';
            showToast(`已刷新 ${response.count} 个Gemini页面`, 'success');
        } else {
            info.textContent = '刷新失败';
            info.style.color = '#d93025';
            showToast('刷新失败', 'error');
        }
    } catch (error) {
        console.error('刷新失败:', error);
        info.textContent = '刷新失败';
        info.style.color = '#d93025';
        showToast('刷新失败: ' + error.message, 'error');
    } finally {
        btn.disabled = false;
        btn.textContent = '🔄 立即刷新所有Gemini页面';
    }
}

/**
 * 处理服务器列表的点击事件（事件委托）
 */
function handleServerListClick(e) {
    const target = e.target;
    if (target.classList.contains('edit-server-btn')) {
        const id = target.dataset.id;
        editServer(id);
    } else if (target.classList.contains('delete-server-btn')) {
        const id = target.dataset.id;
        deleteServer(id);
    } else if (target.type === 'checkbox' && target.classList.contains('server-toggle')) {
        const id = target.dataset.id;
        toggleServer(id, target.checked);
    }
}

/**
 * 处理账户列表的点击事件（事件委托）
 */
function handleAccountListClick(e) {
    const target = e.target;
    if (target.classList.contains('edit-account-btn')) {
        const id = target.dataset.id;
        editAccount(id);
    } else if (target.classList.contains('delete-account-btn')) {
        const id = target.dataset.id;
        deleteAccount(id);
    } else if (target.type === 'checkbox' && target.classList.contains('account-toggle')) {
        const id = target.dataset.id;
        toggleAccount(id, target.checked);
    }
}

/**
 * 从Chrome Storage加载配置
 */
async function loadConfig() {
    try {
        const result = await chrome.storage.sync.get('config');
        if (result.config) {
            currentConfig = { ...DEFAULT_CONFIG, ...result.config };
            // 确保嵌套对象也被正确合并
            currentConfig.retry = { ...DEFAULT_CONFIG.retry, ...result.config.retry };
        }
    } catch (error) {
        console.error('加载配置失败:', error);
        showToast('加载配置失败', 'error');
    }
}

/**
 * 保存配置到Chrome Storage
 */
async function saveConfig() {
    try {
        // 收集表单数据
        currentConfig.enabled = document.getElementById('enablePush').checked;
        currentConfig.pushInterval = parseInt(document.getElementById('pushInterval').value) || 60;
        currentConfig.refreshEnabled = document.getElementById('enableRefresh').checked;
        currentConfig.refreshInterval = parseInt(document.getElementById('refreshInterval').value) || 300;
        currentConfig.retry.maxRetries = parseInt(document.getElementById('maxRetries').value) || 3;
        currentConfig.retry.retryDelay = parseInt(document.getElementById('retryDelay').value) || 5;

        // 验证配置
        if (currentConfig.pushInterval < 10) {
            showToast('推送间隔不能小于10秒', 'error');
            return;
        }
        
        if (currentConfig.refreshInterval < 60) {
            showToast('刷新间隔不能小于60秒', 'error');
            return;
        }

        // 保存到Storage
        await chrome.storage.sync.set({ config: currentConfig });

        // 通知background.js更新配置
        try {
            await chrome.runtime.sendMessage({ type: 'CONFIG_UPDATED', config: currentConfig });
        } catch (e) {
            // background可能未运行，忽略错误
        }

        showToast('设置已保存', 'success');
    } catch (error) {
        console.error('保存配置失败:', error);
        showToast('保存失败: ' + error.message, 'error');
    }
}

/**
 * 重置为默认配置
 */
async function resetConfig() {
    if (!confirm('确定要重置所有设置吗？')) {
        return;
    }
    currentConfig = JSON.parse(JSON.stringify(DEFAULT_CONFIG));
    await chrome.storage.sync.set({ config: currentConfig });
    renderUI();
    showToast('已重置为默认设置', 'success');
}

/**
 * 渲染UI
 */
function renderUI() {
    // 基础设置
    document.getElementById('enablePush').checked = currentConfig.enabled;
    document.getElementById('pushInterval').value = currentConfig.pushInterval;
    
    // 页面刷新设置
    document.getElementById('enableRefresh').checked = currentConfig.refreshEnabled !== false;
    document.getElementById('refreshInterval').value = currentConfig.refreshInterval || 300;
    
    // 重试设置
    document.getElementById('maxRetries').value = currentConfig.retry.maxRetries;
    document.getElementById('retryDelay').value = currentConfig.retry.retryDelay;

    // 渲染服务器列表
    renderServerList();

    // 渲染账户列表
    renderAccountList();
    
    // 加载刷新状态
    loadRefreshStatus();
}

/**
 * 加载刷新状态信息
 */
async function loadRefreshStatus() {
    try {
        const result = await chrome.storage.sync.get(['lastRefreshTime', 'lastRefreshCount']);
        const info = document.getElementById('lastRefreshInfo');
        
        if (result.lastRefreshTime) {
            const time = formatTime(result.lastRefreshTime);
            info.textContent = `上次刷新: ${time} (${result.lastRefreshCount || 0} 个页面)`;
            info.style.color = '#666';
        }
    } catch (e) {
        // 忽略错误
    }
}

/**
 * 渲染服务器列表
 */
function renderServerList() {
    const container = document.getElementById('serverList');
    
    if (!currentConfig.servers || currentConfig.servers.length === 0) {
        container.innerHTML = '<div class="empty-state">暂无服务器，请添加</div>';
        return;
    }

    container.innerHTML = currentConfig.servers.map((server, index) => `
        <div class="list-item">
            <label class="switch" style="flex-shrink: 0;">
                <input type="checkbox" class="server-toggle" data-id="${server.id}" ${server.enabled ? 'checked' : ''}>
                <span class="slider"></span>
            </label>
            <div class="item-info">
                <div class="item-name">${escapeHtml(server.name)}</div>
                <div class="item-url">${escapeHtml(server.url)}</div>
            </div>
            <div class="item-actions">
                <button class="btn btn-secondary btn-sm edit-server-btn" data-id="${server.id}">编辑</button>
                <button class="btn btn-danger btn-sm delete-server-btn" data-id="${server.id}">删除</button>
            </div>
        </div>
    `).join('');
}

/**
 * 渲染账户列表
 */
function renderAccountList() {
    const container = document.getElementById('accountList');
    
    if (!currentConfig.accounts || currentConfig.accounts.length === 0) {
        container.innerHTML = '<div class="empty-state">暂无账户，请添加或等待自动创建</div>';
        return;
    }

    container.innerHTML = currentConfig.accounts.map((account, index) => `
        <div class="list-item">
            <label class="switch" style="flex-shrink: 0;">
                <input type="checkbox" class="account-toggle" data-id="${account.id}" ${account.enabled ? 'checked' : ''}>
                <span class="slider"></span>
            </label>
            <div class="item-info">
                <div class="item-name">
                    ${escapeHtml(account.name)}
                    <span class="status-badge ${account.enabled ? 'status-enabled' : 'status-disabled'}">
                        ${account.enabled ? '启用' : '禁用'}
                    </span>
                </div>
                <div class="item-url">
                    ID: ${escapeHtml(account.id)}
                    ${account.lastPush ? ` | 上次推送: ${formatTime(account.lastPush)}` : ''}
                </div>
            </div>
            <div class="item-actions">
                <button class="btn btn-secondary btn-sm edit-account-btn" data-id="${account.id}">编辑</button>
                <button class="btn btn-danger btn-sm delete-account-btn" data-id="${account.id}">删除</button>
            </div>
        </div>
    `).join('');
}

/**
 * 切换服务器添加表单显示
 */
function toggleServerForm() {
    const form = document.getElementById('serverAddForm');
    form.classList.toggle('show');
    if (form.classList.contains('show')) {
        document.getElementById('newServerName').value = '';
        document.getElementById('newServerUrl').value = '';
        document.getElementById('newServerName').focus();
    }
}

/**
 * 添加服务器
 */
function addServer() {
    const name = document.getElementById('newServerName').value.trim();
    const url = document.getElementById('newServerUrl').value.trim();

    if (!name || !url) {
        showToast('请填写服务器名称和地址', 'error');
        return;
    }

    // 验证URL格式
    try {
        new URL(url);
    } catch (e) {
        showToast('请输入有效的URL地址', 'error');
        return;
    }

    const server = {
        id: 'server_' + Date.now(),
        name: name,
        url: url,
        enabled: true
    };

    currentConfig.servers.push(server);
    renderServerList();
    toggleServerForm();
    showToast('服务器已添加，请点击保存按钮保存设置', 'success');
}

/**
 * 切换服务器启用状态
 */
function toggleServer(id, enabled) {
    const server = currentConfig.servers.find(s => s.id === id);
    if (server) {
        server.enabled = enabled;
    }
}

/**
 * 编辑服务器
 */
function editServer(id) {
    const server = currentConfig.servers.find(s => s.id === id);
    if (!server) return;

    const newName = prompt('服务器名称:', server.name);
    if (newName === null) return;
    
    const newUrl = prompt('服务器地址:', server.url);
    if (newUrl === null) return;

    if (newName.trim()) server.name = newName.trim();
    if (newUrl.trim()) {
        try {
            new URL(newUrl.trim());
            server.url = newUrl.trim();
        } catch (e) {
            showToast('无效的URL地址', 'error');
            return;
        }
    }

    renderServerList();
    showToast('已修改，请点击保存按钮保存设置', 'success');
}

/**
 * 删除服务器
 */
function deleteServer(id) {
    if (!confirm('确定要删除此服务器吗？')) return;
    
    currentConfig.servers = currentConfig.servers.filter(s => s.id !== id);
    renderServerList();
    showToast('已删除，请点击保存按钮保存设置', 'success');
}

/**
 * 切换账户添加表单显示
 */
function toggleAccountForm() {
    const form = document.getElementById('accountAddForm');
    form.classList.toggle('show');
    if (form.classList.contains('show')) {
        document.getElementById('newAccountId').value = '';
        document.getElementById('newAccountName').value = '';
        document.getElementById('newAccountId').focus();
    }
}

/**
 * 添加账户
 */
function addAccount() {
    const id = document.getElementById('newAccountId').value.trim();
    const name = document.getElementById('newAccountName').value.trim();

    if (!id || !name) {
        showToast('请填写账户ID和名称', 'error');
        return;
    }

    // 检查ID是否重复
    if (currentConfig.accounts.some(a => a.id === id)) {
        showToast('账户ID已存在', 'error');
        return;
    }

    const account = {
        id: id,
        name: name,
        enabled: true,
        lastPush: null
    };

    currentConfig.accounts.push(account);
    renderAccountList();
    toggleAccountForm();
    showToast('账户已添加，请点击保存按钮保存设置', 'success');
}

/**
 * 切换账户启用状态
 */
function toggleAccount(id, enabled) {
    const account = currentConfig.accounts.find(a => a.id === id);
    if (account) {
        account.enabled = enabled;
    }
}

/**
 * 编辑账户
 */
function editAccount(id) {
    const account = currentConfig.accounts.find(a => a.id === id);
    if (!account) return;

    const newName = prompt('账户名称:', account.name);
    if (newName === null) return;

    if (newName.trim()) {
        account.name = newName.trim();
        renderAccountList();
        showToast('已修改，请点击保存按钮保存设置', 'success');
    }
}

/**
 * 删除账户
 */
function deleteAccount(id) {
    if (currentConfig.accounts.length <= 1) {
        showToast('至少需要保留一个账户', 'error');
        return;
    }
    
    if (!confirm('确定要删除此账户吗？')) return;
    
    currentConfig.accounts = currentConfig.accounts.filter(a => a.id !== id);
    renderAccountList();
    showToast('已删除，请点击保存按钮保存设置', 'success');
}

/**
 * 显示Toast提示
 */
function showToast(message, type = 'info') {
    const toast = document.getElementById('toast');
    toast.textContent = message;
    toast.className = `toast show ${type}`;
    
    setTimeout(() => {
        toast.classList.remove('show');
    }, 3000);
}

/**
 * HTML转义
 */
function escapeHtml(text) {
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
}

/**
 * 格式化时间戳
 */
function formatTime(timestamp) {
    if (!timestamp) return '-';
    const date = new Date(timestamp);
    return date.toLocaleString('zh-CN');
}
