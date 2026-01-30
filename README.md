<p align="center">
    <img src="https://raw.githubusercontent.com/HanaokaYuzu/Gemini-API/master/assets/banner.png" width="55%" alt="Gemini Banner" align="center">
</p>
<p align="center">
    <a href="https://github.com/HanaokaYuzu/Gemini-API/blob/master/LICENSE">
        <img src="https://img.shields.io/github/license/HanaokaYuzu/Gemini-API" alt="License"></a>
    <a href="https://github.com/psf/black">
        <img src="https://img.shields.io/badge/code%20style-black-000000.svg" alt="Code style"></a>
</p>
<p align="center">
    <a href="https://star-history.com/#HanaokaYuzu/Gemini-API">
        <img src="https://img.shields.io/github/stars/HanaokaYuzu/Gemini-API?style=social" alt="GitHub stars"></a>
    <a href="https://github.com/HanaokaYuzu/Gemini-API/issues">
        <img src="https://img.shields.io/github/issues/HanaokaYuzu/Gemini-API?style=social&logo=github" alt="GitHub issues"></a>
</p>

# <img src="https://raw.githubusercontent.com/HanaokaYuzu/Gemini-API/master/assets/logo.svg" width="35px" alt="Gemini Icon" /> Gemini-WEB-API

基于逆向工程的 [Google Gemini](https://gemini.google.com) 网页版异步 Python 封装，提供兼容 OpenAI 格式的 API 服务。

## 功能特性

- **Cookie 持久化** - 后台自动刷新 Cookie，适合长时间运行的服务
- **图片生成** - 原生支持通过自然语言生成和编辑图片
- **去水印支持** - 内置 AI 生成图片的去水印功能
- **异步高效** - 基于 `asyncio` 实现高效的异步请求
- **OpenAI 兼容** - 提供兼容 OpenAI API 格式的服务端点

## 目录

- [功能特性](#功能特性)
- [目录](#目录)
- [环境要求](#环境要求)
- [安装依赖](#安装依赖)
- [获取 Cookie](#获取-cookie)
  - [步骤 1：安装浏览器扩展](#步骤-1安装浏览器扩展)
  - [步骤 2：配置扩展](#步骤-2配置扩展)
  - [步骤 3：登录 Gemini](#步骤-3登录-gemini)
- [启动服务](#启动服务)
- [使用方法](#使用方法)
  - [API 端点](#api-端点)
  - [调用示例](#调用示例)
  - [可用模型](#可用模型)
- [配置说明](#配置说明)
  - [config.json 示例](#configjson-示例)
  - [环境变量](#环境变量)
  - [Docker 部署](#docker-部署)
- [浏览器扩展](#浏览器扩展)
  - [主要功能](#主要功能)
- [鸣谢](#鸣谢)
- [参考资料](#参考资料)
- [Star 历史](#star-历史)

## 环境要求

- Python 3.10 或更高版本
- Chrome 浏览器（用于安装 Cookie 推送扩展）

## 安装依赖

克隆项目后，使用 pip 安装依赖：

```bash
# 克隆项目
git clone https://github.com/HanaokaYuzu/Gemini-API.git
cd Gemini-API

# 安装依赖
pip install -e .
```

或者直接安装所需包：

```bash
pip install httpx loguru aiofiles pillow fastapi uvicorn
```

## 获取 Cookie

本项目通过内置的 **Chrome 浏览器扩展** 自动获取和推送 Cookie，无需手动复制。

### 步骤 1：安装浏览器扩展

1. 打开 Chrome 浏览器，访问 `chrome://extensions/`
2. 开启右上角的「**开发者模式**」
3. 点击「**加载已解压的扩展程序**」
4. 选择项目中的 `chrome-extension` 文件夹

### 步骤 2：配置扩展

1. 点击浏览器工具栏中的扩展图标
2. 确认目标服务器 URL（默认：`http://127.0.0.1:8003/v1/cookies`）
3. 启用推送功能

### 步骤 3：登录 Gemini

1. 访问 <https://gemini.google.com> 并登录 Google 账户
2. 扩展会自动获取 Cookie 并定时推送到服务端

> [!TIP]
>
> 详细的扩展使用说明请参阅 [浏览器扩展使用指南](chrome-extension/USAGE.md)

## 启动服务

使用 uvicorn 启动 FastAPI 服务：

**Windows (cmd)：**

```cmd
uvicorn gemini_webapi.openai_server:app --host 0.0.0.0 --port 8003 --app-dir src
```

**Linux/macOS：**

```bash
uvicorn gemini_webapi.openai_server:app --host 0.0.0.0 --port 8003 --app-dir src
```

**开发模式（自动重载）：**

```bash
uvicorn gemini_webapi.openai_server:app --host 0.0.0.0 --port 8003 --app-dir src --reload
```

服务启动后，API 将在 `http://localhost:8003` 上可用。

## 使用方法

### API 端点

服务提供兼容 OpenAI 格式的 API 端点：

| 方法 | 路径 | 描述 |
|------|------|------|
| POST | `/v1/chat/completions` | 聊天补全（兼容 OpenAI 格式） |
| GET | `/v1/models` | 获取可用模型列表 |
| POST | `/v1/cookies` | 接收 Cookie 推送 |
| GET | `/v1/cookies/accounts` | 获取所有账户列表 |

### 调用示例

使用 curl 调用 API：

```bash
curl http://localhost:8003/v1/chat/completions \
  -H "Content-Type: application/json" \
  -d '{
    "model": "gemini-2.5-flash",
    "messages": [
      {"role": "user", "content": "你好，请介绍一下你自己"}
    ]
  }'
```

使用 Python 调用：

```python
import httpx

response = httpx.post(
    "http://localhost:8003/v1/chat/completions",
    json={
        "model": "gemini-2.5-flash",
        "messages": [
            {"role": "user", "content": "你好，请介绍一下你自己"}
        ]
    }
)
print(response.json())
```

### 可用模型

当前支持的模型（截至 2025 年 11 月）：

| 模型名称 | 说明 |
|----------|------|
| `unspecified` | 默认模型 |
| `gemini-3.0-pro` | Gemini 3.0 Pro |
| `gemini-2.5-pro` | Gemini 2.5 Pro |
| `gemini-2.5-flash` | Gemini 2.5 Flash |

## 配置说明

可以通过 `config.json` 或环境变量进行配置：

### config.json 示例

```json
{
  "proxy": null,
  "timeout": 30,
  "auto_refresh": true
}
```

### 环境变量

| 变量名 | 说明 |
|--------|------|
| `GEMINI_COOKIE_PATH` | Cookie 持久化存储路径 |
| `GEMINI_PROXY` | 代理服务器地址 |

### Docker 部署

```yaml
services:
  gemini-api:
    build: .
    ports:
      - "8003:8003"
    environment:
      GEMINI_COOKIE_PATH: /tmp/gemini_webapi
    volumes:
      - ./gemini_cookies:/tmp/gemini_webapi
```

## 浏览器扩展

本项目内置 Chrome 浏览器扩展，用于自动获取和推送 Gemini 网站的 Cookie。

### 主要功能

- ✅ 自动获取 Cookie - 自动读取 gemini.google.com 的 Cookie
- ✅ 定时推送 - 支持配置推送间隔，自动定时推送
- ✅ 多账户支持 - 支持管理多个 Google 账户
- ✅ 状态监控 - 实时显示推送状态和历史

👉 **详细使用说明**：[chrome-extension/USAGE.md](chrome-extension/USAGE.md)

## 鸣谢

特别感谢以下项目：

- [gdz-web/Gemini_Doubao_remove_watermark](https://github.com/gdz-web/Gemini_Doubao_remove_watermark) — 提供的去水印方案
- [HanaokaYuzu/Gemini-API](https://github.com/HanaokaYuzu/Gemini-API) — 提供的请求方案

## 参考资料

- [Google AI Studio](https://ai.google.dev/tutorials/ai-studio_quickstart)
- [acheong08/Bard](https://github.com/acheong08/Bard)

## Star 历史

<p align="center">
    <a href="https://star-history.com/#HanaokaYuzu/Gemini-API">
        <img src="https://api.star-history.com/svg?repos=HanaokaYuzu/Gemini-API&type=Date" width="75%" alt="Star History Chart"></a>
</p>
