/**
 * Gemini Cookie Pusher - 后台服务 (Service Worker)
 * 核心功能：Cookie获取、定时推送、失败重试、多账户支持、页面刷新
 */

// ============ 常量定义 ============

const ALARM_NAME = 'cookie-push-alarm';
const REFRESH_ALARM_NAME = 'page-refresh-alarm';
const GEMINI_DOMAIN = 'gemini.google.com';
const GEMINI_URL_PATTERN = 'https://gemini.google.com/*';
const REQUIRED_COOKIES = ['__Secure-1PSID', '__Secure-1PSIDTS', 'NID'];

// 默认配置
const DEFAULT_CONFIG = {
    enabled: true,
    pushInterval: 60,
    // 页面刷新配置
    refreshEnabled: true,
    refreshInterval: 300, // 默认5分钟刷新一次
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

// ============ 初始化 ============

// Service Worker 安装事件
chrome.runtime.onInstalled.addListener(async (details) => {
    console.log('[Cookie Pusher] 扩展已安装/更新:', details.reason);
    
    // 初始化配置
    const result = await chrome.storage.sync.get('config');
    if (!result.config) {
        await chrome.storage.sync.set({ config: DEFAULT_CONFIG });
        console.log('[Cookie Pusher] 已初始化默认配置');
    }
    
    // 启动定时任务
    await setupAlarm();
    await setupRefreshAlarm();
});

// Service Worker 启动事件
chrome.runtime.onStartup.addListener(async () => {
    console.log('[Cookie Pusher] 浏览器启动');
    await setupAlarm();
    await setupRefreshAlarm();
});

// ============ 消息处理 ============

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    console.log('[Cookie Pusher] 收到消息:', message.type);
    
    switch (message.type) {
        case 'CONFIG_UPDATED':
            handleConfigUpdated(message.config).then(() => sendResponse({ success: true }));
            return true; // 异步响应
            
        case 'PUSH_NOW':
            handlePushNow(message.cookies).then(sendResponse);
            return true; // 异步响应
        
        case 'REFRESH_NOW':
            refreshGeminiTabs().then(count => sendResponse({ success: true, count }));
            return true; // 异步响应
            
        case 'GET_STATUS':
            getStatus().then(sendResponse);
            return true;
            
        default:
            sendResponse({ error: 'Unknown message type' });
    }
});

// ============ 定时任务 ============

/**
 * 设置定时推送闹钟
 */
async function setupAlarm() {
    const config = await getConfig();
    
    // 清除现有闹钟
    await chrome.alarms.clear(ALARM_NAME);
    
    if (!config.enabled) {
        console.log('[Cookie Pusher] 推送已禁用，不创建定时任务');
        return;
    }
    
    // 创建新闹钟（间隔以分钟为单位，最小1分钟）
    const periodInMinutes = Math.max(config.pushInterval / 60, 1);
    
    await chrome.alarms.create(ALARM_NAME, {
        delayInMinutes: 0.1, // 10秒后首次执行
        periodInMinutes: periodInMinutes
    });
    
    console.log(`[Cookie Pusher] 定时任务已创建，间隔: ${periodInMinutes}分钟`);
}

/**
 * 设置定时页面刷新闹钟
 */
async function setupRefreshAlarm() {
    const config = await getConfig();
    
    // 清除现有闹钟
    await chrome.alarms.clear(REFRESH_ALARM_NAME);
    
    if (!config.refreshEnabled) {
        console.log('[Cookie Pusher] 页面刷新已禁用');
        return;
    }
    
    // 创建刷新闹钟（间隔以分钟为单位，最小1分钟）
    const periodInMinutes = Math.max((config.refreshInterval || 300) / 60, 1);
    
    await chrome.alarms.create(REFRESH_ALARM_NAME, {
        delayInMinutes: periodInMinutes, // 首次延迟执行
        periodInMinutes: periodInMinutes
    });
    
    console.log(`[Cookie Pusher] 页面刷新任务已创建，间隔: ${periodInMinutes}分钟`);
}

/**
 * 刷新所有打开的Gemini页面
 */
async function refreshGeminiTabs() {
    try {
        // 查找所有匹配的标签页
        const tabs = await chrome.tabs.query({ url: GEMINI_URL_PATTERN });
        
        if (tabs.length === 0) {
            console.log('[Cookie Pusher] 未找到打开的Gemini页面');
            return 0;
        }
        
        console.log(`[Cookie Pusher] 找到 ${tabs.length} 个Gemini页面，开始刷新...`);
        
        // 刷新所有匹配的标签页
        for (const tab of tabs) {
            try {
                await chrome.tabs.reload(tab.id);
                console.log(`[Cookie Pusher] 已刷新标签页: ${tab.id} - ${tab.title}`);
            } catch (e) {
                console.warn(`[Cookie Pusher] 刷新标签页 ${tab.id} 失败:`, e.message);
            }
        }
        
        // 更新最后刷新时间
        await chrome.storage.sync.set({ 
            lastRefreshTime: Date.now(),
            lastRefreshCount: tabs.length 
        });
        
        return tabs.length;
    } catch (error) {
        console.error('[Cookie Pusher] 刷新页面失败:', error);
        return 0;
    }
}

// 闹钟触发事件
chrome.alarms.onAlarm.addListener(async (alarm) => {
    if (alarm.name === ALARM_NAME) {
        console.log('[Cookie Pusher] 定时推送任务触发');
        await executePush();
    } else if (alarm.name === REFRESH_ALARM_NAME) {
        console.log('[Cookie Pusher] 定时刷新任务触发');
        await refreshGeminiTabs();
    }
});

// ============ Cookie获取 ============

/**
 * 获取Gemini域名的所有Cookie
 * 注意：__Secure-1PSID 等关键Cookie设置在 .google.com 域名下
 */
async function getGeminiCookies() {
    try {
        // 从多个域名获取Cookie
        const [geminiCookies, googleCookies] = await Promise.all([
            chrome.cookies.getAll({ domain: GEMINI_DOMAIN }),
            chrome.cookies.getAll({ domain: '.google.com' })
        ]);
        
        // 合并Cookie，优先使用gemini域名的
        const cookieMap = {};
        
        // 先添加google.com的Cookie
        googleCookies.forEach(cookie => {
            cookieMap[cookie.name] = cookie.value;
        });
        
        // 再添加gemini.google.com的Cookie（会覆盖同名Cookie）
        geminiCookies.forEach(cookie => {
            cookieMap[cookie.name] = cookie.value;
        });
        
        const totalCookies = Object.keys(cookieMap).length;
        console.log(`[Cookie Pusher] 获取到 ${totalCookies} 个Cookie (gemini: ${geminiCookies.length}, google: ${googleCookies.length})`);
        
        if (totalCookies === 0) {
            console.log('[Cookie Pusher] 未找到任何Cookie');
            return null;
        }
        
        // 检查是否有必需的Cookie
        if (!cookieMap['__Secure-1PSID']) {
            console.log('[Cookie Pusher] 缺少必需的 __Secure-1PSID Cookie');
            return null;
        }
        
        return cookieMap;
    } catch (error) {
        console.error('[Cookie Pusher] 获取Cookie失败:', error);
        return null;
    }
}

// ============ Cookie推送 ============

/**
 * 执行Cookie推送（定时任务调用）
 */
async function executePush() {
    const config = await getConfig();
    
    if (!config.enabled) {
        console.log('[Cookie Pusher] 推送已禁用');
        return;
    }
    
    // 获取Cookie
    const cookies = await getGeminiCookies();
    if (!cookies) {
        console.log('[Cookie Pusher] 无可用Cookie，跳过推送');
        await updatePushState({ lastPushResult: 'error', error: 'No cookies' });
        return;
    }
    
    // 获取启用的服务器
    const enabledServers = config.servers.filter(s => s.enabled);
    if (enabledServers.length === 0) {
        console.log('[Cookie Pusher] 无启用的服务器，跳过推送');
        return;
    }
    
    // 获取启用的账户
    const enabledAccounts = config.accounts.filter(a => a.enabled);
    if (enabledAccounts.length === 0) {
        console.log('[Cookie Pusher] 无启用的账户，使用默认账户');
        enabledAccounts.push({ id: 'default', name: '默认账户' });
    }
    
    // 为每个账户推送到每个服务器
    const results = {};
    let allSuccess = true;
    
    for (const account of enabledAccounts) {
        for (const server of enabledServers) {
            const payload = buildPayload(account, cookies);
            const result = await pushWithRetry(server.url, payload, config.retry);
            
            results[server.id] = result.success ? 'success' : 'error';
            if (!result.success) {
                allSuccess = false;
                console.error(`[Cookie Pusher] 推送到 ${server.name} 失败:`, result.error);
            } else {
                console.log(`[Cookie Pusher] 推送到 ${server.name} 成功`);
            }
        }
        
        // 更新账户的最后推送时间
        account.lastPush = Date.now();
    }
    
    // 保存更新后的账户信息
    config.accounts = config.accounts.map(a => {
        const updated = enabledAccounts.find(ea => ea.id === a.id);
        return updated || a;
    });
    await chrome.storage.sync.set({ config });
    
    // 更新推送状态
    await updatePushState({
        lastPushTime: Date.now(),
        lastPushResult: allSuccess ? 'success' : 'error',
        serverResults: results
    });
}

/**
 * 手动触发推送
 */
async function handlePushNow(cookies) {
    try {
        const config = await getConfig();
        
        // 如果没有传入Cookie，重新获取
        if (!cookies) {
            cookies = await getGeminiCookies();
        }
        
        if (!cookies || !cookies['__Secure-1PSID']) {
            return { success: false, error: '无可用Cookie' };
        }
        
        const enabledServers = config.servers.filter(s => s.enabled);
        if (enabledServers.length === 0) {
            return { success: false, error: '无启用的服务器' };
        }
        
        const results = {};
        let allSuccess = true;
        const errors = [];
        
        // 使用第一个启用的账户
        const account = config.accounts.find(a => a.enabled) || { id: 'default', name: '默认账户' };
        const payload = buildPayload(account, cookies);
        
        for (const server of enabledServers) {
            const result = await pushWithRetry(server.url, payload, config.retry);
            results[server.id] = result.success ? 'success' : 'error';
            
            if (!result.success) {
                allSuccess = false;
                errors.push(`${server.name}: ${result.error}`);
            }
        }
        
        // 更新推送状态
        await updatePushState({
            lastPushTime: Date.now(),
            lastPushResult: allSuccess ? 'success' : 'error',
            serverResults: results
        });
        
        if (allSuccess) {
            return { success: true };
        } else {
            return { success: false, error: errors.join('; ') };
        }
    } catch (error) {
        console.error('[Cookie Pusher] 手动推送失败:', error);
        return { success: false, error: error.message };
    }
}

/**
 * 构建推送数据
 */
function buildPayload(account, cookies) {
    // 仅提取必需的Cookie
    const filteredCookies = {};
    REQUIRED_COOKIES.forEach(name => {
        if (cookies[name]) {
            filteredCookies[name] = cookies[name];
        }
    });
    
    return {
        account_id: account.id,
        account_name: account.name,
        domain: GEMINI_DOMAIN,
        timestamp: Date.now(),
        cookies: filteredCookies
    };
}

/**
 * 带重试的推送
 */
async function pushWithRetry(url, payload, retryConfig) {
    const { maxRetries, retryDelay } = retryConfig;
    let lastError = '';
    
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
        try {
            console.log(`[Cookie Pusher] 推送尝试 ${attempt + 1}/${maxRetries + 1} 到 ${url}`);
            
            const response = await fetch(url, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify(payload)
            });
            
            if (response.ok) {
                const data = await response.json();
                return { success: true, data };
            }
            
            // 4xx错误不重试
            if (response.status >= 400 && response.status < 500) {
                const errorText = await response.text();
                return { success: false, error: `HTTP ${response.status}: ${errorText}` };
            }
            
            lastError = `HTTP ${response.status}`;
        } catch (error) {
            lastError = error.message;
            console.warn(`[Cookie Pusher] 推送失败 (尝试 ${attempt + 1}):`, error.message);
        }
        
        // 等待后重试（指数退避）
        if (attempt < maxRetries) {
            const delay = retryDelay * Math.pow(2, attempt) * 1000;
            console.log(`[Cookie Pusher] ${delay / 1000}秒后重试...`);
            await sleep(delay);
        }
    }
    
    return { success: false, error: lastError };
}

// ============ 配置处理 ============

/**
 * 获取配置
 */
async function getConfig() {
    const result = await chrome.storage.sync.get('config');
    return result.config || DEFAULT_CONFIG;
}

/**
 * 处理配置更新
 */
async function handleConfigUpdated(config) {
    console.log('[Cookie Pusher] 配置已更新');
    await setupAlarm();
    await setupRefreshAlarm();
}

// ============ 状态管理 ============

/**
 * 更新推送状态
 */
async function updatePushState(state) {
    const result = await chrome.storage.sync.get('pushState');
    const currentState = result.pushState || {};
    const newState = { ...currentState, ...state };
    await chrome.storage.sync.set({ pushState: newState });
}

/**
 * 获取当前状态
 */
async function getStatus() {
    const config = await getConfig();
    const result = await chrome.storage.sync.get(['pushState', 'lastRefreshTime', 'lastRefreshCount']);
    return {
        config,
        pushState: result.pushState || {},
        lastRefreshTime: result.lastRefreshTime,
        lastRefreshCount: result.lastRefreshCount
    };
}

// ============ 工具函数 ============

/**
 * 延迟
 */
function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

// ============ 启动时初始化 ============

// 确保启动时设置闹钟
setupAlarm().catch(console.error);
setupRefreshAlarm().catch(console.error);

console.log('[Cookie Pusher] Service Worker 已加载');
