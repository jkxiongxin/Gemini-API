# Chrome Extension Cookie Pusher 设计文档

## 1. 概述

本文档描述了一个Chrome浏览器扩展插件的设计方案，用于获取 `gemini.google.com` 域名的Cookie并推送到配置的目标服务器。同时，服务端增加被动接收Cookie的功能，自动解析并缓存GeminiClient实例。

### 1.1 核心功能

- **Chrome扩展插件**：获取指定域名的Cookie，支持配置多个目标服务器，定时推送
- **服务端接收**：被动接收Cookie，自动解析所需字段，智能缓存Client实例
- **多账户支持**：支持管理多个Google账户的Cookie
- **推送开关**：支持一键开启/关闭Cookie推送功能
- **失败重试**：网络抖动时自动重试，确保Cookie推送成功

### 1.2 技术栈

| 组件 | 技术 |
|------|------|
| Chrome扩展 | Manifest V3, JavaScript, chrome.cookies API |
| 服务端 | FastAPI, Python 3.10+, Pydantic |
| 存储 | chrome.storage.sync (插件), JSON文件 (服务端) |

### 1.3 快速开始

#### 生成图标

Chrome扩展需要PNG格式的图标，可以使用提供的SVG文件生成：

```bash
# 使用 ImageMagick 转换（需要安装）
convert chrome-extension/icons/icon.svg -resize 16x16 chrome-extension/icons/icon16.png
convert chrome-extension/icons/icon.svg -resize 48x48 chrome-extension/icons/icon48.png
convert chrome-extension/icons/icon.svg -resize 128x128 chrome-extension/icons/icon128.png

# 或使用在线工具如 https://cloudconvert.com/svg-to-png
```

#### 加载扩展

1. 打开Chrome，访问 `chrome://extensions/`
2. 开启「开发者模式」
3. 点击「加载已解压的扩展程序」
4. 选择 `chrome-extension` 文件夹

#### 启动服务端

```bash
cd Gemini-API
python -m uvicorn src.gemini_webapi.openai_server:app --host 127.0.0.1 --port 8003
```

## 2. 系统架构

```
┌─────────────────────────────────────────────────────────────────┐
│                        Chrome Browser                           │
│  ┌─────────────────────────────────────────────────────────┐   │
│  │              Chrome Extension (Manifest V3)              │   │
│  │  ┌─────────────┐  ┌─────────────┐  ┌─────────────────┐  │   │
│  │  │  popup.js   │  │ options.js  │  │  background.js  │  │   │
│  │  │ (状态展示)   │  │ (配置管理)   │  │  (定时推送)     │  │   │
│  │  └─────────────┘  └─────────────┘  └────────┬────────┘  │   │
│  └─────────────────────────────────────────────│────────────┘   │
└─────────────────────────────────────────────────│────────────────┘
                                                  │ HTTP POST
                                                  ▼
┌─────────────────────────────────────────────────────────────────┐
│                     Python Server (FastAPI)                      │
│  ┌─────────────────────────────────────────────────────────┐   │
│  │                    openai_server.py                      │   │
│  │  ┌─────────────────┐  ┌─────────────────────────────┐   │   │
│  │  │ POST /v1/cookies│  │  Client Cache Manager       │   │   │
│  │  │ (接收Cookie)     │  │  (智能缓存GeminiClient)     │   │   │
│  │  └────────┬────────┘  └──────────────┬──────────────┘   │   │
│  │           │                          │                   │   │
│  │           ▼                          ▼                   │   │
│  │  ┌─────────────────────────────────────────────────┐    │   │
│  │  │            cache/cookies_cache.json             │    │   │
│  │  │            (Cookie持久化缓存)                    │    │   │
│  │  └─────────────────────────────────────────────────┘    │   │
│  └─────────────────────────────────────────────────────────┘   │
└─────────────────────────────────────────────────────────────────┘
```

## 3. Chrome扩展插件设计

### 3.1 文件结构

```
chrome-extension/
├── manifest.json       # 扩展配置文件 (Manifest V3)
├── popup.html          # 弹窗界面
├── popup.js            # 弹窗逻辑
├── options.html        # 配置页面
├── options.js          # 配置逻辑
├── background.js       # Service Worker (后台服务)
└── icons/              # 图标资源
    ├── icon16.png
    ├── icon48.png
    └── icon128.png
```

### 3.2 manifest.json 配置

```json
{
  "manifest_version": 3,
  "name": "Gemini Cookie Pusher",
  "version": "1.0.0",
  "description": "获取Gemini网站Cookie并推送到指定服务器",
  "permissions": [
    "cookies",
    "storage",
    "alarms"
  ],
  "host_permissions": [
    "https://gemini.google.com/*",
    "https://*.google.com/*"
  ],
  "action": {
    "default_popup": "popup.html",
    "default_icon": {
      "16": "icons/icon16.png",
      "48": "icons/icon48.png",
      "128": "icons/icon128.png"
    }
  },
  "options_page": "options.html",
  "background": {
    "service_worker": "background.js"
  },
  "icons": {
    "16": "icons/icon16.png",
    "48": "icons/icon48.png",
    "128": "icons/icon128.png"
  }
}
```

### 3.3 配置数据结构

```typescript
interface ExtensionConfig {
  // 推送开关
  enabled: boolean;
  
  // 推送间隔（秒）
  pushInterval: number;
  
  // 目标服务器列表
  servers: ServerConfig[];
  
  // 账户列表
  accounts: AccountConfig[];
  
  // 重试配置
  retry: RetryConfig;
}

interface ServerConfig {
  id: string;          // 唯一标识
  name: string;        // 服务器名称
  url: string;         // 服务器URL
  enabled: boolean;    // 是否启用
}

interface AccountConfig {
  id: string;          // 唯一标识
  name: string;        // 账户名称/别名
  enabled: boolean;    // 是否启用
  lastPush?: number;   // 上次推送时间戳
}

interface RetryConfig {
  maxRetries: number;  // 最大重试次数，默认3
  retryDelay: number;  // 重试间隔（秒），默认5
}
```

### 3.4 推送数据格式

```typescript
interface CookiePushPayload {
  // 账户标识
  account_id: string;
  
  // 账户名称
  account_name: string;
  
  // 域名
  domain: string;
  
  // 时间戳
  timestamp: number;
  
  // Cookie键值对
  cookies: {
    "__Secure-1PSID": string;
    "__Secure-1PSIDTS"?: string;
    "NID"?: string;
    [key: string]: string | undefined;
  };
}
```

### 3.5 核心功能模块

#### 3.5.1 background.js - 后台服务

```javascript
// 核心功能：
// 1. Cookie获取：调用 chrome.cookies.getAll({ domain: "gemini.google.com" })
// 2. 定时推送：使用 chrome.alarms API 实现定时任务
// 3. 并行推送：Promise.allSettled 并行推送到所有目标服务器
// 4. 失败重试：指数退避重试策略
// 5. 推送开关：检查 enabled 配置决定是否执行推送
```

#### 3.5.2 options.js - 配置管理

```javascript
// 核心功能：
// 1. 服务器管理：增删改查目标服务器
// 2. 账户管理：增删改查账户配置
// 3. 间隔设置：配置推送时间间隔
// 4. 开关控制：启用/禁用推送功能
// 5. 重试配置：配置重试次数和间隔
```

#### 3.5.3 popup.js - 状态展示

```javascript
// 核心功能：
// 1. 状态显示：显示当前推送状态、上次推送时间
// 2. 手动触发：立即推送Cookie
// 3. 快捷开关：快速开启/关闭推送
// 4. 跳转配置：打开配置页面
```

## 4. 服务端设计

### 4.1 新增API端点

#### POST /v1/cookies

接收Chrome扩展推送的Cookie数据。

**请求体**：
```json
{
  "account_id": "default",
  "account_name": "主账户",
  "domain": "gemini.google.com",
  "timestamp": 1706601600,
  "cookies": {
    "__Secure-1PSID": "xxx",
    "__Secure-1PSIDTS": "xxx"
  }
}
```

**响应体**：
```json
{
  "code": 0,
  "message": "Cookie received successfully",
  "data": {
    "account_id": "default",
    "client_rebuilt": true
  }
}
```

#### GET /v1/cookies/accounts

获取所有已缓存的账户列表。

**响应体**：
```json
{
  "code": 0,
  "data": {
    "accounts": [
      {
        "account_id": "default",
        "account_name": "主账户",
        "last_update": 1706601600,
        "valid": true
      }
    ]
  }
}
```

### 4.2 Cookie缓存机制

缓存文件：`cache/cookies_cache.json`

```json
{
  "accounts": {
    "default": {
      "account_id": "default",
      "account_name": "主账户",
      "domain": "gemini.google.com",
      "cookies": {
        "__Secure-1PSID": "xxx",
        "__Secure-1PSIDTS": "xxx"
      },
      "last_update": 1706601600,
      "cookie_hash": "sha256_hash_of_cookies"
    }
  }
}
```

### 4.3 Client智能缓存

```python
# 缓存逻辑：
# 1. 计算Cookie的hash值（仅 __Secure-1PSID）
# 2. 对比缓存的hash，如果相同则复用现有Client
# 3. 如果hash不同，关闭旧Client，创建新Client
# 4. 支持多账户，每个账户独立的Client实例

_clients: dict[str, GeminiClient] = {}  # account_id -> GeminiClient
_cookie_hashes: dict[str, str] = {}     # account_id -> cookie_hash
```

## 5. 重试机制设计

### 5.1 重试策略

- **最大重试次数**：默认3次
- **重试间隔**：指数退避，初始5秒，每次翻倍（5s, 10s, 20s）
- **重试条件**：网络错误、5xx服务器错误
- **不重试条件**：4xx客户端错误（如参数错误）

### 5.2 实现代码

```javascript
async function pushWithRetry(url, payload, config) {
  const { maxRetries, retryDelay } = config;
  let lastError;
  
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      
      if (response.ok) {
        return { success: true, data: await response.json() };
      }
      
      // 4xx错误不重试
      if (response.status >= 400 && response.status < 500) {
        return { success: false, error: `Client error: ${response.status}` };
      }
      
      lastError = `Server error: ${response.status}`;
    } catch (error) {
      lastError = error.message;
    }
    
    // 等待后重试
    if (attempt < maxRetries) {
      const delay = retryDelay * Math.pow(2, attempt) * 1000;
      await new Promise(resolve => setTimeout(resolve, delay));
    }
  }
  
  return { success: false, error: lastError };
}
```

## 6. 多账户支持

### 6.1 账户识别

由于Chrome可能有多个Google账户登录，插件需要能够区分不同账户的Cookie：

1. **通过Cookie值识别**：`__Secure-1PSID` 值唯一对应一个账户
2. **用户手动标记**：用户在配置页面为不同Cookie设置别名

### 6.2 服务端多Client管理

```python
# 多Client缓存
_clients: dict[str, GeminiClient] = {}
_client_locks: dict[str, asyncio.Lock] = {}

async def get_client_for_account(account_id: str) -> GeminiClient:
    """获取指定账户的Client实例"""
    if account_id not in _client_locks:
        _client_locks[account_id] = asyncio.Lock()
    
    async with _client_locks[account_id]:
        if account_id in _clients and _clients[account_id]._running:
            return _clients[account_id]
        
        # 从缓存加载Cookie并创建Client
        cookies = load_cookies_for_account(account_id)
        client = GeminiClient(
            secure_1psid=cookies.get("__Secure-1PSID"),
            secure_1psidts=cookies.get("__Secure-1PSIDTS"),
        )
        await client.init()
        _clients[account_id] = client
        return client
```

## 7. 使用流程

### 7.1 安装配置

1. 在Chrome中加载解压的扩展程序（`chrome://extensions/`）
2. 打开扩展配置页面，添加目标服务器URL
3. 配置推送间隔时间
4. 启用推送功能

### 7.2 日常使用

1. 登录 `gemini.google.com`
2. 扩展自动定时获取Cookie并推送
3. 服务端自动接收并创建/更新Client
4. API调用自动使用最新的Cookie

### 7.3 故障排查

1. 点击扩展图标查看推送状态
2. 查看Chrome开发者工具控制台日志
3. 检查服务端日志确认接收状态

## 8. 安全考虑

1. **本地通信**：默认只推送到 `127.0.0.1` 或 `localhost`
2. **HTTPS支持**：支持配置HTTPS服务器URL
3. **Cookie安全**：Cookie数据仅在本地网络传输，不经过公网
4. **权限最小化**：仅请求必要的Chrome权限

## 9. 后续扩展

1. **Cookie过期检测**：自动检测Cookie是否过期并提醒
2. **WebSocket支持**：替代轮询，实现实时推送
3. **多域名支持**：扩展支持其他Google服务的Cookie获取
4. **加密传输**：对Cookie数据进行加密后再传输
