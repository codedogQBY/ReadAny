---
draft: false
title: AssetFeed 配置指南
description: 将 AssetFeed 的向量模型用作远程向量接口，用于语义搜索。
---

[AssetFeed](https://assetfeed.com/models) 用同一个 API Key 提供文本向量、重排序和 OCR 模型。ReadAny 可以通过兼容 OpenAI 的 embeddings 接口使用它的向量模型 `assetfeed/assetfeed-embed-v1`，为书籍提供语义搜索。你也可以在浏览器中试用该模型：[AssetFeed 向量模型页面](https://assetfeed.com/models/embeddings)。

## 获取 API Key

1. 登录 [assetfeed.com](https://assetfeed.com)，打开 [API Keys](https://assetfeed.com/api-keys)
2. 创建 API Key 并复制

免费账户每月有 100 积分，详见[价格页面](https://assetfeed.com/pricing)。

:::warning
请妥善保管 API Key，不要泄露给他人。
:::

## 配置向量模型（语义搜索）

1. 进入 **设置 → 向量模型**，在「模型来源」中选择「远程 API」
2. 在「远程模型」部分点击「添加模型」
3. 填写表单：

| 字段 | 值 |
|---|---|
| **名称** | AssetFeed |
| **模型 ID** | `assetfeed/assetfeed-embed-v1` |
| **API 端点** | `https://api.assetfeed.com/api/v1/models/embeddings` |
| **API 密钥** | 你的 AssetFeed API Key |

4. 保存后点击「测试」，检查连接并检测向量维度
5. 打开开关，使用该模型

### 模型参数

- 接口：兼容 OpenAI 的 `POST /api/v1/models/embeddings`
- 向量维度：1024。ReadAny 不发送 `dimensions` 参数，因此使用默认维度
- 每次请求最多 64 条输入（ReadAny 每次发送 20 条）
- 查询文本超过 512 个 token、文档文本超过 1024 个 token 的部分会被截断

### 使用向量模型

配置完成后：

1. 在书库中找到要处理的书
2. 点击「向量化」，再点击「开始向量化」
3. 等待处理完成

向量数据会发送到 AssetFeed 服务器进行处理，处理完成后索引保存在本地。之后如果切换到其他向量模型，需要重新向量化书籍。

## 错误排查

### API Key 无效

**错误表现**：测试时提示「Unauthorized」或出现 401 错误

**解决方案**：
- 确认 API Key 已正确复制，没有多余空格
- 在 [API Keys](https://assetfeed.com/api-keys) 页面创建一个新的 Key

### 积分不足

**错误表现**：出现 402 错误

**解决方案**：
- 在 AssetFeed 账户中查看积分余额
- 在[价格页面](https://assetfeed.com/pricing)查看套餐

### 请求频率限制

**错误表现**：出现 429 错误

**解决方案**：
- 等待片刻后重试
