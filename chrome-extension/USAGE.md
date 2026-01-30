# Gemini Cookie Pusher Chrome Extension

用于获取 `gemini.google.com` 网站的Cookie并推送到指定服务器的Chrome扩展。

## 功能特性

- ✅ **自动获取Cookie**：自动读取gemini.google.com的Cookie
- ✅ **定时推送**：支持配置推送间隔，自动定时推送
- ✅ **多服务器支持**：可配置多个目标服务器
- ✅ **多账户支持**：支持管理多个Google账户
- ✅ **推送开关**：一键开启/关闭推送功能
- ✅ **失败重试**：网络抖动时自动重试（指数退避策略）
- ✅ **状态监控**：实时显示推送状态和历史

## 安装方法

### 1. 加载扩展

1. 打开Chrome浏览器，访问 `chrome://extensions/`
2. 开启右上角的「开发者模式」
3. 点击「加载已解压的扩展程序」
4. 选择 `chrome-extension` 文件夹

### 2. 配置扩展

1. 点击扩展图标，进入设置页面
2. 添加目标服务器URL（默认：`http://127.0.0.1:8003/v1/cookies`）
3. 配置推送间隔（建议60-300秒）
4. 启用推送功能

### 3. 使用

1. 访问 `https://gemini.google.com` 并登录
2. 扩展会自动获取Cookie并按配置的间隔推送
3. 点击扩展图标可查看状态或手动触发推送

## 文件结构

```
chrome-extension/
├── manifest.json       # 扩展配置（Manifest V3）
├── popup.html          # 弹窗界面
├── popup.js            # 弹窗逻辑
├── options.html        # 配置页面
├── options.js          # 配置逻辑
├── background.js       # 后台服务（Service Worker）
├── icons/              # 图标资源
│   ├── icon16.png
│   ├── icon48.png
│   └── icon128.png
└── README.md           # 本文档
```

## 推送数据格式

扩展推送的JSON数据格式：

```json
{
  "account_id": "default",
  "account_name": "默认账户",
  "domain": "gemini.google.com",
  "timestamp": 1706601600000,
  "cookies": {
    "__Secure-1PSID": "xxx...",
    "__Secure-1PSIDTS": "xxx...",
    "NID": "xxx..."
  }
}
```

## 服务端API

扩展推送到服务端的API端点：

| 方法 | 路径 | 描述 |
|------|------|------|
| POST | `/v1/cookies` | 接收Cookie推送 |
| GET | `/v1/cookies/accounts` | 获取所有账户列表 |
| GET | `/v1/cookies/{account_id}` | 获取指定账户Cookie（脱敏） |
| DELETE | `/v1/cookies/{account_id}` | 删除账户 |
| POST | `/v1/cookies/{account_id}/refresh` | 刷新账户Client |

## 配置说明

### 基础设置

| 设置项 | 默认值 | 说明 |
|--------|--------|------|
| 启用推送 | 开启 | 控制是否执行定时推送 |
| 推送间隔 | 60秒 | 每次推送的间隔时间 |

### 重试设置

| 设置项 | 默认值 | 说明 |
|--------|--------|------|
| 最大重试次数 | 3次 | 推送失败后的重试次数 |
| 重试间隔 | 5秒 | 初始重试间隔（指数退避） |

## 权限说明

| 权限 | 用途 |
|------|------|
| cookies | 读取gemini.google.com的Cookie |
| storage | 存储配置和状态 |
| alarms | 实现定时推送 |

## 安全说明

1. **本地通信**：默认只推送到localhost，不经过公网
2. **Cookie安全**：仅读取gemini.google.com域名的Cookie
3. **权限最小化**：仅请求必要的Chrome权限

## 故障排查

### Cookie获取失败

1. 确保已访问 `gemini.google.com` 并登录
2. 检查是否有隐身模式或其他扩展阻止Cookie

### 推送失败

1. 确保服务端已启动并监听正确端口
2. 检查服务器URL配置是否正确
3. 查看Chrome扩展的Service Worker日志

### 查看日志

1. 访问 `chrome://extensions/`
2. 找到本扩展，点击「Service Worker」链接
3. 在打开的DevTools中查看Console日志

## 更新日志

### v1.0.0

- 初始版本
- 支持Cookie获取和推送
- 支持多服务器配置
- 支持多账户管理
- 支持失败重试
